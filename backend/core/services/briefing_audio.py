"""
Broadcast Audio Briefing pipeline: spoken normalization, segment synthesis,
sample-accurate chapter timestamps, -16 LUFS broadcast mastering, and
Cloudflare R2 CDN upload + retention pruning.

Key architectural property:
  Audio is synthesized ONCE per `BriefingSnapshot.cache_key` (not per visitor)
  and stored immutably on Cloudflare R2 ($0 egress). Ten visitors or 100,000
  visitors pay the exact same single generation cost, with instant HTTP 206
  byte-range seeking and exact chapter synchronization on `/briefing`.
"""
from __future__ import annotations

import contextlib
import io
import logging
import re
import shutil
import subprocess
import tempfile
import wave
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

import httpx
from django.conf import settings
from django.core.cache import cache

from core.services.tts import (
    TARGET_CHANNELS,
    TARGET_SAMPLE_RATE,
    TARGET_SAMPLE_WIDTH,
    TTSProvider,
    TTSUnavailable,
    get_tts_providers,
)

logger = logging.getLogger(__name__)

# Broadcast pacing gaps between stitched segments (seconds).
PAUSE_AFTER_INTRO_SEC = 0.42
PAUSE_BETWEEN_STORIES_SEC = 0.62
PAUSE_BEFORE_OUTRO_SEC = 0.48
TRAILING_PAD_SEC = 0.25

# Broadcast loudness target (EBU R128 / podcast standard).
MP3_BITRATE = "64k"

# --- Spoken-text normalization patterns -----------------------------------
_CITATION_RE = re.compile(r"\s*[\[\u3010\uff3b]\s*\d+(?:\s*,\s*\d+)*\s*[\]\u3011\uff3d]")
_MARKDOWN_RE = re.compile(r"[*_`#]+")
_URL_RE = re.compile(r"https?://\S+")
_CURRENCY_MAG_RE = re.compile(
    r"([\$£€])\s*(\d+(?:\.\d+)?)\s*(trillion|billion|million|thousand|tn|bn|mn|b|m|k)\b",
    re.I,
)
_CURRENCY_PLAIN_RE = re.compile(r"([\$£€])\s*(\d[\d,]*(?:\.\d+)?)")
_DURATION_SHORTHAND_RE = re.compile(r"\b(\d+)\s*h\b")
_PERCENT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*%")

_CURRENCY_NAMES = {"$": "dollars", "£": "pounds", "€": "euros"}
_MAGNITUDE_WORDS = {
    "k": "thousand",
    "thousand": "thousand",
    "m": "million",
    "mn": "million",
    "million": "million",
    "b": "billion",
    "bn": "billion",
    "billion": "billion",
    "tn": "trillion",
    "trillion": "trillion",
}

_ACRONYM_REPLACEMENTS = (
    (re.compile(r"\bU\.S\.A\.(?=\s|$|[,;:])"), "United States"),
    (re.compile(r"\bU\.S\.(?=\s|$|[,;:])"), "US"),
    (re.compile(r"\bU\.K\.(?=\s|$|[,;:])"), "UK"),
    (re.compile(r"\bU\.N\.(?=\s|$|[,;:])"), "UN"),
    (re.compile(r"\bE\.U\.(?=\s|$|[,;:])"), "EU"),
    (re.compile(r"\bvs\.\s*", re.I), "versus "),
    (re.compile(r"\bDr\.\s*"), "Doctor "),
    (re.compile(r"\bSen\.\s*"), "Senator "),
    (re.compile(r"\bRep\.\s*"), "Representative "),
    (re.compile(r"\bGov\.\s*"), "Governor "),
    (re.compile(r"\bSt\.\s*"), "Saint "),
)

_TRANSITIONS = (
    "First up, ",
    "Next, ",
    "In other confirmed reporting, ",
    "Turning now to our next story: ",
    "Meanwhile, ",
    "Also gaining wide coverage, ",
    "And finally, ",
)


def normalize_for_speech(text: str) -> str:
    """
    Transform print copy into clean, natural broadcast text for neural TTS.

    Removes citation brackets (`[1]`, `[2, 3]`), markdown tokens, and raw URLs;
    expands `$4.2B`, `%`, `12h`, and dotted geopolitical acronyms so neural
    models read smoothly without stumbling on punctuation.
    """
    if not text:
        return ""

    out = _URL_RE.sub("", text)
    out = _CITATION_RE.sub("", out)
    out = _MARKDOWN_RE.sub("", out)

    def _expand_currency_mag(match: re.Match) -> str:
        symbol, num, mag = match.groups()
        unit = _CURRENCY_NAMES.get(symbol, "dollars")
        word = _MAGNITUDE_WORDS.get(mag.lower(), mag.lower())
        return f"{num} {word} {unit}"

    out = _CURRENCY_MAG_RE.sub(_expand_currency_mag, out)

    def _expand_currency_plain(match: re.Match) -> str:
        symbol, num = match.groups()
        unit = _CURRENCY_NAMES.get(symbol, "dollars")
        return f"{num} {unit}"

    out = _CURRENCY_PLAIN_RE.sub(_expand_currency_plain, out)
    out = _PERCENT_RE.sub(r"\1 percent", out)
    out = _DURATION_SHORTHAND_RE.sub(r"\1 hours", out)

    for pattern, repl in _ACRONYM_REPLACEMENTS:
        out = pattern.sub(repl, out)

    # Normalize punctuation for natural breath pauses.
    out = out.replace("—", ", ").replace("–", " to ").replace(" · ", ", ")
    out = re.sub(r"\s+([,.;:!?])", r"\1", out)
    out = re.sub(r"\s+", " ", out).strip()
    return out


def build_spoken_segments(briefing: dict) -> list[dict[str, Any]]:
    """
    Build the ordered spoken broadcast script for a briefing payload.

    Uses the LLM-authored broadcast script (`spoken_intro`, item `spoken`,
    `spoken_outro`) whenever present, and synthesizes crisp conversational
    fallback narration otherwise — avoiding wooden `"Story 1. Headline. Line."`
    repetition.
    """
    items = briefing.get("items") or []
    if not items:
        return []

    generated_raw = briefing.get("generated_at") or ""
    date_phrase = ""
    if generated_raw:
        with contextlib.suppress(ValueError):
            dt = datetime.fromisoformat(generated_raw.replace("Z", "+00:00"))
            date_phrase = dt.strftime("%A, %B %-d")

    segments: list[dict[str, Any]] = []

    raw_intro = (briefing.get("spoken_intro") or "").strip()
    if raw_intro:
        intro_text = normalize_for_speech(raw_intro)
    else:
        overview_clean = normalize_for_speech(briefing.get("overview") or "")
        prefix = (
            f"From the Ultra News wire room for {date_phrase}. "
            if date_phrase
            else "From the Ultra News wire room. "
        )
        intro_text = f"{prefix}{overview_clean}".strip()

    segments.append({
        "n": 0,
        "kind": "intro",
        "slug": None,
        "label": "Overview",
        "title": "Overview",
        "text": intro_text,
    })

    for idx, item in enumerate(items):
        story_n = int(item.get("n") or (idx + 1))
        title = (item.get("title") or "").strip()
        spoken = (item.get("spoken") or "").strip()

        if spoken:
            body = normalize_for_speech(spoken)
        else:
            line = normalize_for_speech(item.get("line") or item.get("summary") or "")
            title_clean = normalize_for_speech(title)
            outlets = int(item.get("independent_count") or 0)
            corroboration = (
                f", confirmed by {outlets} independent outlets."
                if outlets >= 2
                else "."
            )
            # Avoid reading the same headline twice when the summary is already
            # a full sentence that covers the event.
            if line and len(line) >= 55 and line.lower()[:32] != title_clean.lower()[:32]:
                lead_in = _TRANSITIONS[idx] if idx < len(_TRANSITIONS) else "Next, "
                if idx == len(items) - 1 and len(items) > 2:
                    lead_in = _TRANSITIONS[-1]
                body = f"{lead_in}{line.rstrip('.!?')}{corroboration}"
            else:
                lead_in = _TRANSITIONS[idx] if idx < len(_TRANSITIONS) else "Next, "
                body = f"{lead_in}{title_clean.rstrip('.!?')}{corroboration}"

        segments.append({
            "n": story_n,
            "kind": "story",
            "slug": item.get("slug"),
            "label": f"{idx + 1:02d}",
            "title": title,
            "text": body,
        })

    raw_outro = (briefing.get("spoken_outro") or "").strip()
    outro_text = (
        normalize_for_speech(raw_outro)
        if raw_outro
        else (
            "That is the Ultra News briefing. Remember, outlet counts measure "
            "independent agreement, not certainty — check the original reporting on the wire."
        )
    )
    segments.append({
        "n": -1,
        "kind": "outro",
        "slug": None,
        "label": "Sign-off",
        "title": "Sign-off",
        "text": outro_text,
    })

    return segments


def _silence_pcm(seconds: float, sample_rate: int = TARGET_SAMPLE_RATE) -> bytes:
    frames = max(0, int(round(seconds * sample_rate)))
    return b"\x00" * (frames * TARGET_SAMPLE_WIDTH * TARGET_CHANNELS)


def _pcm_to_wav_bytes(pcm: bytes, sample_rate: int = TARGET_SAMPLE_RATE) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(TARGET_CHANNELS)
        w.setsampwidth(TARGET_SAMPLE_WIDTH)
        w.setframerate(sample_rate)
        w.writeframes(pcm)
    return buf.getvalue()


def _resample_pcm_with_ffmpeg(pcm: bytes, src_rate: int, dst_rate: int) -> bytes:
    if src_rate == dst_rate or not pcm:
        return pcm
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise TTSUnavailable(f"ffmpeg is required to resample {src_rate}Hz audio to {dst_rate}Hz")
    proc = subprocess.run(  # noqa: S603 - fixed argv passed to system ffmpeg binary
        [
            ffmpeg,
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "s16le",
            "-ar",
            str(src_rate),
            "-ac",
            "1",
            "-i",
            "pipe:0",
            "-f",
            "s16le",
            "-ar",
            str(dst_rate),
            "-ac",
            "1",
            "pipe:1",
        ],
        input=pcm,
        capture_output=True,
        check=True,
    )
    return proc.stdout


def master_wav_to_mp3(wav_bytes: bytes, *, bitrate: str = MP3_BITRATE) -> bytes:
    """
    Master raw mono WAV to broadcast-grade MP3 using ffmpeg:
      - 80 Hz high-pass filter (removes low-end rumble/DC offset)
      - EBU R128 loudness normalization to -16 LUFS (-1.5 dBTP true peak)
      - 64 kbps mono MP3 (crisp speech, ~500-750 KB per 2-min briefing,
        universal playback across Safari/iOS/Android/Podcast players).
    """
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise TTSUnavailable("ffmpeg binary is not installed; cannot encode broadcast MP3")

    with tempfile.TemporaryDirectory(prefix="ultranews-audio-") as tmpdir:
        in_path = Path(tmpdir) / "briefing.wav"
        out_path = Path(tmpdir) / "briefing.mp3"
        in_path.write_bytes(wav_bytes)

        cmd = [
            ffmpeg,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(in_path),
            "-af",
            "highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11",
            "-c:a",
            "libmp3lame",
            "-b:a",
            bitrate,
            "-ac",
            "1",
            "-ar",
            str(TARGET_SAMPLE_RATE),
            str(out_path),
        ]
        result = subprocess.run(cmd, capture_output=True, text=True)  # noqa: S603 - fixed argv
        if result.returncode != 0 or not out_path.exists():
            raise TTSUnavailable(f"ffmpeg mastering failed: {(result.stderr or '')[:220]}")
        return out_path.read_bytes()


@dataclass
class MasteredBriefingAudio:
    mp3_bytes: bytes
    duration_sec: float
    provider: str
    model: str
    voice: str
    chapters: list[dict[str, Any]]


def synthesize_briefing_segments(
    segments: list[dict[str, Any]],
    provider: TTSProvider,
) -> MasteredBriefingAudio:
    """
    Synthesize each briefing segment individually, stitch with broadcast
    silence pauses, track exact sample-accurate chapter offsets, and master
    into a single -16 LUFS broadcast MP3.
    """
    if not segments:
        raise TTSUnavailable("No spoken segments to synthesize")

    pcm_parts: list[bytes] = []
    chapters: list[dict[str, Any]] = []
    cursor_sec = 0.0
    used_provider = getattr(provider, "name", "unknown")
    used_model = ""
    used_voice = getattr(provider, "default_voice", "")

    for idx, seg in enumerate(segments):
        text = (seg.get("text") or "").strip()
        if not text:
            continue

        synth = provider.synthesize(text)
        pcm = _resample_pcm_with_ffmpeg(synth.pcm_bytes, synth.sample_rate, TARGET_SAMPLE_RATE)
        frames = len(pcm) // (TARGET_SAMPLE_WIDTH * TARGET_CHANNELS)
        seg_dur = frames / float(TARGET_SAMPLE_RATE)

        start_sec = round(cursor_sec, 2)
        end_sec = round(cursor_sec + seg_dur, 2)

        if seg.get("kind") in ("intro", "story"):
            chapter = {
                "n": seg["n"],
                "slug": seg.get("slug"),
                "label": seg.get("label") or "",
                "title": seg.get("title") or "",
                "start_sec": start_sec,
                "end_sec": end_sec,
            }
            if seg.get("section"):
                chapter["section"] = seg["section"]
            chapters.append(chapter)

        pcm_parts.append(pcm)
        cursor_sec += seg_dur
        used_provider = synth.provider
        used_model = synth.model
        used_voice = synth.voice

        # Insert intentional broadcast breathing room between segments.
        is_last = idx == len(segments) - 1
        if is_last:
            pause = TRAILING_PAD_SEC
        elif seg.get("kind") == "intro":
            pause = PAUSE_AFTER_INTRO_SEC
        elif idx + 1 < len(segments) and segments[idx + 1].get("kind") == "outro":
            pause = PAUSE_BEFORE_OUTRO_SEC
        else:
            pause = PAUSE_BETWEEN_STORIES_SEC

        pcm_parts.append(_silence_pcm(pause, TARGET_SAMPLE_RATE))
        cursor_sec += pause

    if not pcm_parts:
        raise TTSUnavailable("Synthesis produced zero audio samples")

    wav_bytes = _pcm_to_wav_bytes(b"".join(pcm_parts), TARGET_SAMPLE_RATE)
    mp3_bytes = master_wav_to_mp3(wav_bytes)

    return MasteredBriefingAudio(
        mp3_bytes=mp3_bytes,
        duration_sec=round(cursor_sec, 2),
        provider=used_provider,
        model=used_model,
        voice=used_voice,
        chapters=chapters,
    )


class R2WorkerAudioStorage:
    """
    HTTP client for our Cloudflare R2 audio CDN Worker (`workers/audio-cdn/`).

    Needs zero AWS SDK / boto3 dependencies — streams MP3 directly over HTTPS
    with Bearer auth and prunes old briefings to keep R2 usage near ~20 MB.
    """

    def __init__(self, base_url: str, upload_token: str):
        self.base_url = base_url.rstrip("/")
        self._token = upload_token

    @property
    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._token}"}

    def upload_mp3(self, object_key: str, mp3_bytes: bytes) -> str:
        safe_key = object_key.lstrip("/")
        url = f"{self.base_url}/{safe_key}"
        resp = httpx.put(
            url,
            headers={**self._headers, "Content-Type": "audio/mpeg"},
            content=mp3_bytes,
            timeout=60.0,
        )
        resp.raise_for_status()
        data = resp.json()
        return data.get("url") or url

    def prune_older_than(self, hours: int, *, keep_key: str = "") -> int:
        if hours <= 0:
            return 0
        resp = httpx.get(f"{self.base_url}/briefings", headers=self._headers, timeout=20.0)
        resp.raise_for_status()
        now = datetime.now(tz=timezone.utc)
        cutoff = now - timedelta(hours=hours)
        story_cutoff = now - timedelta(hours=max(hours, 168))
        deleted = 0
        for obj in resp.json().get("objects") or []:
            key = obj.get("key") or ""
            uploaded_raw = obj.get("uploaded")
            if not key or key == keep_key or not uploaded_raw:
                continue
            try:
                uploaded_dt = datetime.fromisoformat(uploaded_raw.replace("Z", "+00:00"))
            except ValueError:
                continue
            effective_cutoff = story_cutoff if key.startswith("briefings/story-") else cutoff
            if uploaded_dt < effective_cutoff:
                with contextlib.suppress(Exception):
                    d_resp = httpx.delete(
                        f"{self.base_url}/{key}",
                        headers=self._headers,
                        timeout=15.0,
                    )
                    if d_resp.status_code in (200, 204):
                        deleted += 1
        return deleted


def get_audio_storage() -> Optional[R2WorkerAudioStorage]:
    base_url = (getattr(settings, "AUDIO_STORAGE_URL", "") or "").strip()
    token = (getattr(settings, "AUDIO_UPLOAD_TOKEN", "") or "").strip()
    if not base_url or not token:
        return None
    return R2WorkerAudioStorage(base_url, token)


def _audio_object_key(cache_key: str) -> str:
    # Convert `briefing:v1:2026122814:a1b2c3d4e5f6` -> `briefings/2026122814-a1b2c3d4e5f6.mp3`
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", cache_key.replace("briefing:v1:", "")).strip("-")
    return f"briefings/{slug or 'latest'}.mp3"


def _story_audio_object_key(story_slug: str, content_hash: str) -> str:
    safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", story_slug or "story").strip("-")[:48] or "story"
    return f"briefings/story-{safe_slug}-{content_hash}.mp3"


def build_story_spoken_segments(story) -> list[dict[str, Any]]:
    """
    Build a broadcast-ready, conversational anchor script for a single Story page.

    Replaces robotic verbatim DOM reading with natural spoken transitions,
    pronunciation normalization (`$4.2B`, `%`, acronyms, stripped citations),
    and section-aligned chapters (`brief`, `facts`, `discrepancies`, `primary`,
    `questions`) so listeners can jump straight to any part of the dossier.
    """
    ai = story.ai_summary if isinstance(getattr(story, "ai_summary", None), dict) else {}
    lead_raw = (ai.get("consensus_lead") or getattr(story, "summary", "") or getattr(story, "title", "")).strip()
    if not lead_raw:
        return []

    ind = int(getattr(story, "independent_count", 1) or 1)
    orig = min(int(getattr(story, "original_reporting_count", ind) or ind), ind)
    reprints = max(ind - orig, 0)

    if orig >= 3:
        status_phrase = f"Corroborated across {orig} independent reporting origins."
    elif orig == 2:
        status_phrase = "Developing story, confirmed by 2 independent reporting origins."
    elif ind >= 2 and reprints > 0:
        status_phrase = (
            f"Carried by {ind} publishers, though {reprints} appear to be syndicated wire copies "
            f"from {orig} original report."
        )
    else:
        status_phrase = "Single-source report on the wire, not yet independently corroborated."

    title_clean = normalize_for_speech(getattr(story, "title", ""))
    lead_clean = normalize_for_speech(lead_raw)

    # Avoid reading the headline and lead back-to-back if they start identically.
    if lead_clean.lower()[:32] == title_clean.lower()[:32]:
        intro_body = f"Ultra News story brief. {status_phrase} {lead_clean}"
    else:
        intro_body = f"Ultra News story brief: {title_clean.rstrip('.!?')}. {status_phrase} {lead_clean}"

    segments: list[dict[str, Any]] = [
        {
            "n": 0,
            "kind": "intro",
            "slug": getattr(story, "slug", None),
            "section": "brief",
            "label": "Summary",
            "title": "Consensus Summary",
            "text": intro_body.strip(),
        }
    ]

    chapter_n = 1
    key_facts = [
        kf for kf in (ai.get("key_facts") or [])
        if isinstance(kf, dict) and kf.get("fact")
    ][:4]
    if key_facts:
        fact_sentences = []
        for kf in key_facts:
            fact_text = normalize_for_speech(str(kf["fact"])).rstrip(".!?")
            sources = kf.get("sources") or []
            if len(sources) >= 2:
                fact_sentences.append(f"{fact_text}, noted by {len(sources)} outlets.")
            else:
                fact_sentences.append(f"{fact_text}.")
        segments.append({
            "n": chapter_n,
            "kind": "story",
            "slug": getattr(story, "slug", None),
            "section": "facts",
            "label": "Facts",
            "title": "Key Confirmed Facts",
            "text": "Key facts in the reporting: " + " ".join(fact_sentences),
        })
        chapter_n += 1

    discrepancies = [
        normalize_for_speech(str(d)).rstrip(".!?") + "."
        for d in (ai.get("discrepancies") or [])
        if isinstance(d, str) and d.strip()
    ][:3]
    if discrepancies:
        segments.append({
            "n": chapter_n,
            "kind": "story",
            "slug": getattr(story, "slug", None),
            "section": "discrepancies",
            "label": "Disputed",
            "title": "Where Outlets Disagree",
            "text": "Where reporting diverges: " + " ".join(discrepancies),
        })
        chapter_n += 1

    primary_alignment = normalize_for_speech(str(ai.get("primary_alignment") or ""))
    if primary_alignment:
        segments.append({
            "n": chapter_n,
            "kind": "story",
            "slug": getattr(story, "slug", None),
            "section": "primary",
            "label": "Primary",
            "title": "Against Primary Sources",
            "text": f"Compared against primary documents: {primary_alignment}",
        })
        chapter_n += 1

    open_questions = [
        normalize_for_speech(str(q)).rstrip(".!?") + "?"
        for q in (ai.get("open_questions") or [])
        if isinstance(q, str) and q.strip()
    ][:3]
    if open_questions:
        segments.append({
            "n": chapter_n,
            "kind": "story",
            "slug": getattr(story, "slug", None),
            "section": "questions",
            "label": "Open",
            "title": "Still Unanswered",
            "text": "Still unanswered on the wire: " + " ".join(open_questions),
        })
        chapter_n += 1

    outro_text = (
        f"That completes the story brief across {orig} original report"
        f"{'s' if orig != 1 else ''}"
        + (f" and {reprints} syndicated wire cop{'ies' if reprints != 1 else 'y'}" if reprints else "")
        + ". Inspect the claim ledger and original outlet links below for full provenance."
    )
    segments.append({
        "n": -1,
        "kind": "outro",
        "slug": getattr(story, "slug", None),
        "section": "ledger",
        "label": "Sign-off",
        "title": "Sign-off",
        "text": outro_text,
    })
    return segments


def ensure_story_audio(
    story,
    *,
    force: bool = False,
    provider: Any = "default",
    storage: Any = "default",
) -> Optional[dict]:
    """
    On-demand, permanently cached broadcast audio for a single Story brief.

    Synthesizes ONCE per distinct spoken script hash, caches metadata inside
    `story.ai_summary['audio']`, and serves via Cloudflare R2 ($0 egress).
    Returns None cleanly when TTS/storage/ffmpeg is unavailable so the UI
    degrades transparently to the chapter-aware normalized Web Speech player.
    """
    import hashlib
    import json

    segments = build_story_spoken_segments(story)
    if not segments:
        return None

    script_hash = hashlib.blake2s(
        json.dumps([s["text"] for s in segments], ensure_ascii=False).encode("utf-8"),
        digest_size=6,
    ).hexdigest()

    ai = dict(story.ai_summary) if isinstance(getattr(story, "ai_summary", None), dict) else {}
    existing = ai.get("audio") if isinstance(ai.get("audio"), dict) else None
    if existing and existing.get("url") and existing.get("script_hash") == script_hash and not force:
        return existing

    if provider == "default":
        providers = get_tts_providers()
    elif isinstance(provider, (list, tuple)):
        providers = [p for p in provider if p is not None]
    elif provider is None:
        providers = []
    else:
        providers = [provider]

    store = get_audio_storage() if storage == "default" else storage
    if not providers or store is None:
        return None

    lock_key = f"story_audio_lock:{story.id}:{script_hash}"
    if not cache.add(lock_key, "1", timeout=90):
        # Another worker is already synthesising this exact brief.
        return existing if (existing and existing.get("url")) else None

    try:
        mastered: Optional[MasteredBriefingAudio] = None
        for candidate in providers:
            try:
                mastered = synthesize_briefing_segments(segments, candidate)
                break
            except TTSUnavailable as exc:
                logger.warning(
                    "Story TTS provider %s failed for '%s' (%s); trying next.",
                    getattr(candidate, "name", type(candidate).__name__),
                    story.slug,
                    str(exc)[:160],
                )
        if mastered is None:
            return None

        object_key = _story_audio_object_key(story.slug, script_hash)
        public_url = store.upload_mp3(object_key, mastered.mp3_bytes)

        audio_meta = {
            "url": public_url,
            "format": "audio/mpeg",
            "duration_sec": mastered.duration_sec,
            "size_bytes": len(mastered.mp3_bytes),
            "provider": mastered.provider,
            "model": mastered.model,
            "voice": mastered.voice,
            "script_hash": script_hash,
            "generated_at": datetime.now(tz=timezone.utc).isoformat(),
            "chapters": mastered.chapters,
        }

        ai["audio"] = audio_meta
        story.ai_summary = ai
        story.save(update_fields=["ai_summary"])

        with contextlib.suppress(Exception):
            from core.invalidation import invalidate_story

            invalidate_story(story.slug)

        return audio_meta
    except Exception as exc:  # noqa: BLE001
        logger.warning("Story audio generation failed for '%s': %s", story.slug, str(exc)[:200])
        return None
    finally:
        with contextlib.suppress(Exception):
            cache.delete(lock_key)


def ensure_briefing_audio(
    briefing: Optional[dict] = None,
    *,
    force: bool = False,
    provider: Any = "default",
    storage: Any = "default",
) -> Optional[dict]:
    """
    Ensure the latest `BriefingSnapshot` has synthesized broadcast audio on R2.

    Idempotent: if the briefing already carries a valid `audio.url` and `force`
    is False, returns that audio dict immediately with zero TTS calls.
    Never raises on missing configuration — returns None so keyless/local runs
    degrade transparently to Web Speech synthesis.
    """
    from core.models import BriefingSnapshot
    from core.services.briefing import CACHE_SECONDS, build_briefing

    if briefing is None:
        briefing = build_briefing()
    if not briefing or not briefing.get("items"):
        return None

    existing_audio = briefing.get("audio")
    if (
        existing_audio
        and existing_audio.get("url")
        and not existing_audio.get("is_previous_edition")
        and not force
    ):
        return existing_audio

    if provider == "default":
        providers = get_tts_providers()
    elif isinstance(provider, (list, tuple)):
        providers = [p for p in provider if p is not None]
    elif provider is None:
        providers = []
    else:
        providers = [provider]

    store = get_audio_storage() if storage == "default" else storage
    if not providers or store is None:
        logger.info(
            "Briefing audio skipped (tts=%s, storage=%s).",
            [getattr(p, "name", None) for p in providers],
            "configured" if store else "unconfigured",
        )
        return None

    segments = briefing.get("spoken_segments") or build_spoken_segments(briefing)
    if not segments:
        return None

    mastered: Optional[MasteredBriefingAudio] = None
    last_err: Optional[Exception] = None
    for candidate in providers:
        try:
            mastered = synthesize_briefing_segments(segments, candidate)
            break
        except TTSUnavailable as exc:
            last_err = exc
            logger.warning(
                "TTS provider %s failed for briefing (%s); trying next fallback.",
                getattr(candidate, "name", type(candidate).__name__),
                str(exc)[:160],
            )
    if mastered is None:
        raise last_err or TTSUnavailable("All configured TTS providers failed")

    # Identify the exact matching global snapshot for immutable object naming + DB persistence,
    # so concurrent regional (`briefing:v2:*`) requests never hijack global audio attachment.
    target_key = briefing.get("cache_key") or ""
    snapshot = (
        BriefingSnapshot.objects.filter(cache_key=target_key).first()
        if target_key
        else None
    )
    if snapshot is None:
        snapshot = (
            BriefingSnapshot.objects.filter(cache_key__startswith="briefing:v1:")
            .order_by("-created_at")
            .first()
        )
    cache_key = target_key or (snapshot.cache_key if snapshot else "latest")
    object_key = _audio_object_key(cache_key)

    public_url = store.upload_mp3(object_key, mastered.mp3_bytes)

    retention_hours = int(getattr(settings, "AUDIO_RETENTION_HOURS", 48) or 48)
    with contextlib.suppress(Exception):
        pruned = store.prune_older_than(retention_hours, keep_key=object_key)
        if pruned:
            logger.info("Pruned %d expired briefing audio objects from R2.", pruned)

    audio_meta = {
        "url": public_url,
        "format": "audio/mpeg",
        "duration_sec": mastered.duration_sec,
        "size_bytes": len(mastered.mp3_bytes),
        "provider": mastered.provider,
        "model": mastered.model,
        "voice": mastered.voice,
        "chapters": mastered.chapters,
    }
    briefing["audio"] = audio_meta

    # Persist into the matching BriefingSnapshot + L1 cache so the API serves
    # the audio URL immediately without waiting for the next hour's briefing.
    if snapshot is not None:
        payload = dict(snapshot.payload or {})
        payload["audio"] = audio_meta
        payload["spoken_segments"] = segments
        snapshot.payload = payload
        snapshot.save(update_fields=["payload"])
        with contextlib.suppress(Exception):
            cache.set(snapshot.cache_key, payload, timeout=CACHE_SECONDS)

    return audio_meta
