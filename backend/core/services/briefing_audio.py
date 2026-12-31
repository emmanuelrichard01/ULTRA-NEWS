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
import hashlib
import io
import json
import logging
import math
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import wave
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

import httpx
from django.conf import settings
from django.core.cache import cache

from core.services.tts import (
    DEFAULT_ANCHOR_STYLE,
    GEMINI_TTS_INTERACTIVE_TIMEOUT_MS,
    TARGET_CHANNELS,
    TARGET_SAMPLE_RATE,
    TARGET_SAMPLE_WIDTH,
    TTSProvider,
    TTSUnavailable,
    get_interactive_tts_providers,
    get_tts_providers,
)

logger = logging.getLogger(__name__)

# Broadcast pacing gaps between stitched segments (seconds).
PAUSE_AFTER_INTRO_SEC = 0.42
PAUSE_BETWEEN_STORIES_SEC = 0.62
PAUSE_BEFORE_OUTRO_SEC = 0.48
PAUSE_BETWEEN_CLIP_PARAGRAPHS_SEC = 0.35
TRAILING_PAD_SEC = 0.25

# Broadcast loudness target (EBU R128 / podcast standard).
MP3_BITRATE = "64k"

# On-demand Universal Studio TTS clip cache, budget, and delivery styles.
# Styles are passed exclusively via `provider.synthesize(..., style=...)` so
# Gemini 3.8 TTS places them in `speech_metadata.style` and never speaks them.
TTS_CLIP_CACHE_VERSION = "v1"
MAX_TTS_CLIP_CHARS = 3200
MAX_TTS_DAILY_CLIPS = int(os.environ.get("MAX_TTS_DAILY_CLIPS", "250"))
TTS_CLIP_R2_META_TTL = 86400
TTS_CLIP_EPHEMERAL_TTL = 1800
# Dedicated bounded fallback LRU when R2 is unconfigured/unreachable so raw MP3
# bytes never bloat Django's shared LocMemCache past Koyeb's 512 MB RAM budget.
MAX_EPHEMERAL_AUDIO_BYTES = 12 * 1024 * 1024
MAX_EPHEMERAL_AUDIO_ENTRIES = 10
_CLIP_ID_RE = re.compile(r"\A[a-f0-9]{16}\Z")

# Interactive clip latency tuning (Verify verdicts / Ask answers).
# Every segment is a separate provider request, and Gemini's free tier caps
# TTS at ~10 requests/day per model, so clips stay in as few segments as the
# provider allows (Workers AI Aura-2 takes up to ~1.9k chars per call). Long
# Ask answers that still split are synthesized concurrently, order-preserved.
CLIP_SEGMENT_TARGET_MIN = 700
CLIP_SEGMENT_TARGET_MAX = 1600
CLIP_SEGMENT_TARGET_AVG = 1200
CLIP_MAX_PARALLEL_SEGMENTS = 3
# A duplicate request (double-click, two tabs, React re-mount) waits for the
# in-flight synthesis instead of failing over to the robotic device voice.
TTS_CLIP_LOCK_WAIT_SEC = 25.0
TTS_CLIP_LOCK_POLL_SEC = 0.4

TTS_CONTEXT_STYLES: dict[str, str] = {
    "ask": (
        "calm, warm, articulate broadcast news analyst answering a reader's question "
        "directly; crisp diction, conversational pacing, natural emphasis"
    ),
    "verify": (
        "measured, authoritative fact-checking desk anchor delivering an evidence verdict "
        "clearly and neutrally; crisp diction, steady cadence"
    ),
    "brief": DEFAULT_ANCHOR_STYLE,
}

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
    *,
    style: Optional[str] = None,
    pause_between_segments: Optional[float] = None,
    max_parallel: int = 1,
) -> MasteredBriefingAudio:
    """
    Synthesize each briefing segment individually, stitch with broadcast
    silence pauses, track exact sample-accurate chapter offsets, and master
    into a single -16 LUFS broadcast MP3.

    `max_parallel > 1` synthesizes segments concurrently (network-bound
    providers such as Gemini) while preserving segment order, so interactive
    clips cost roughly the slowest segment instead of the sum of all of them.
    """
    if not segments:
        raise TTSUnavailable("No spoken segments to synthesize")

    def _synth_one(text: str):
        if style is not None:
            return provider.synthesize(text, style=style)
        return provider.synthesize(text)

    presynth: dict[int, Any] = {}
    texts_by_idx = {
        idx: (seg.get("text") or "").strip()
        for idx, seg in enumerate(segments)
        if (seg.get("text") or "").strip()
    }
    if max_parallel > 1 and len(texts_by_idx) > 1:
        from concurrent.futures import ThreadPoolExecutor

        workers = min(max_parallel, len(texts_by_idx))
        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="tts-seg") as pool:
            futures = {idx: pool.submit(_synth_one, text) for idx, text in texts_by_idx.items()}
            # `.result()` re-raises TTSUnavailable so provider failover still works.
            for idx in sorted(futures):
                presynth[idx] = futures[idx].result()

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

        synth = presynth[idx] if idx in presynth else _synth_one(text)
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
        elif pause_between_segments is not None:
            pause = pause_between_segments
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


_CODE_FENCE_RE = re.compile(r"```[\s\S]*?```")
_UNCLOSED_FENCE_RE = re.compile(r"```[^\n]*")
_MD_IMAGE_RE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
_MD_CITATION_LINK_RE = re.compile(r"\s*\[\s*\d+(?:\s*,\s*\d+)*\s*\]\([^)]*\)")
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]*\)")
_MD_HEADING_PREFIX_RE = re.compile(r"^\s{0,3}#{1,6}\s+")
_MD_LIST_PREFIX_RE = re.compile(r"^\s*(?:[-*•]|\d+[.)])\s+")
_MD_QUOTE_PREFIX_RE = re.compile(r"^\s*>\s*")
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+")


def _ensure_terminal_punctuation(text: str, default: str = ".") -> str:
    cleaned = text.strip()
    if not cleaned:
        return ""
    if cleaned[-1] in ".!?":
        return cleaned
    return f"{cleaned}{default}"


def _resolve_providers(provider: Any) -> list[TTSProvider]:
    if provider == "default":
        return get_tts_providers()
    if isinstance(provider, (list, tuple)):
        return [p for p in provider if p is not None]
    if provider is None:
        return []
    return [provider]


def _clean_markdown_paragraphs(text: str) -> list[str]:
    """
    Strip markdown syntax (code fences, images, links, headings, lists, quotes,
    bold/italic) and inline citations while preserving paragraph boundaries for
    natural spoken narration.
    """
    if not text:
        return []

    cleaned = _CODE_FENCE_RE.sub("\n", text)
    cleaned = _UNCLOSED_FENCE_RE.sub(" ", cleaned)
    cleaned = _MD_IMAGE_RE.sub("", cleaned)
    cleaned = _MD_CITATION_LINK_RE.sub("", cleaned)
    cleaned = _MD_LINK_RE.sub(r"\1", cleaned)
    cleaned = cleaned.replace("\r\n", "\n").replace("\r", "\n")

    paragraphs: list[str] = []
    for block in re.split(r"\n\s*\n+", cleaned):
        raw_lines = [ln for ln in block.split("\n") if ln.strip()]
        if not raw_lines:
            continue
        parts: list[str] = []
        for idx, line in enumerate(raw_lines):
            is_structured = bool(
                _MD_HEADING_PREFIX_RE.match(line)
                or _MD_LIST_PREFIX_RE.match(line)
                or _MD_QUOTE_PREFIX_RE.match(line)
            )
            stripped = _MD_HEADING_PREFIX_RE.sub("", line)
            stripped = _MD_QUOTE_PREFIX_RE.sub("", stripped)
            stripped = _MD_LIST_PREFIX_RE.sub("", stripped)
            spoken = normalize_for_speech(stripped)
            if not spoken:
                continue
            next_is_structured = idx + 1 < len(raw_lines) and bool(
                _MD_HEADING_PREFIX_RE.match(raw_lines[idx + 1])
                or _MD_LIST_PREFIX_RE.match(raw_lines[idx + 1])
            )
            if (is_structured or next_is_structured) and spoken[-1] not in ".!?:;":
                spoken = f"{spoken}."
            parts.append(spoken)
        if parts:
            para = _ensure_terminal_punctuation(" ".join(parts))
            if para:
                paragraphs.append(para)
    return paragraphs


def _split_long_unit(text: str, max_len: int) -> list[str]:
    """Split an overly long sentence cleanly at clause or word boundaries."""
    if len(text) <= max_len:
        return [text]
    units: list[str] = []
    remaining = text.strip()
    while len(remaining) > max_len:
        window = remaining[: max_len + 1]
        cut = max(window.rfind("; "), window.rfind(", "), window.rfind(": "))
        if cut < max_len // 2:
            cut = window.rfind(" ")
        if cut <= 0:
            cut = max_len
        elif remaining[cut] in ",;:":
            cut += 1
        piece = remaining[:cut].strip()
        if piece:
            units.append(piece)
        remaining = remaining[cut:].strip()
    if remaining:
        units.append(remaining)
    return units


def _cap_paragraphs_at_sentence(
    paragraphs: list[str],
    max_chars: int = MAX_TTS_CLIP_CHARS,
) -> list[str]:
    """Cap normalized paragraphs cleanly at a sentence boundary <= max_chars."""
    capped: list[str] = []
    total = 0

    for para in paragraphs:
        sep = 1 if capped else 0
        if total + sep + len(para) <= max_chars:
            capped.append(para)
            total += sep + len(para)
            continue

        sentences = [s.strip() for s in _SENTENCE_SPLIT_RE.split(para) if s.strip()]
        fitting: list[str] = []
        for sent in sentences:
            s_sep = 1 if (capped or fitting) else 0
            if total + s_sep + len(sent) <= max_chars:
                fitting.append(sent)
                total += s_sep + len(sent)
            else:
                break
        if fitting:
            capped.append(" ".join(fitting))
        elif not capped:
            budget = max(1, max_chars - 1)
            window = para[: budget + 1]
            cut = window.rfind(" ")
            snippet = (para[:cut] if cut > budget // 2 else para[:budget]).rstrip(" ,;:-")
            if snippet:
                capped.append(_ensure_terminal_punctuation(snippet))
        break

    return capped


def _chunk_clip_paragraphs(
    paragraphs: list[str],
    *,
    max_segments: int = 4,
    target_min: int = 600,
    target_max: int = 900,
    target_avg: int = 800,
) -> list[str]:
    """
    Group capped paragraphs into 1..max_segments natural spoken segments
    (~600-900 chars each by default) for crisp Gemini 3.8 TTS pacing with
    natural breath pauses.
    """
    if not paragraphs:
        return []

    total_chars = sum(len(p) for p in paragraphs) + max(0, len(paragraphs) - 1)
    if total_chars <= target_max:
        return [" ".join(paragraphs)]

    desired = min(max_segments, max(2, math.ceil(total_chars / float(max(1, target_avg)))))

    units: list[str] = []
    for para in paragraphs:
        if len(para) <= target_max:
            units.append(para)
        else:
            for sent in _SENTENCE_SPLIT_RE.split(para):
                sent = sent.strip()
                if not sent:
                    continue
                units.extend(_split_long_unit(sent, target_max))

    remaining_chars = sum(len(u) for u in units) + max(0, len(units) - 1)
    chunks: list[str] = []
    current: list[str] = []
    current_len = 0

    for unit in units:
        sep = 1 if current else 0
        slots_left = desired - len(chunks)
        ideal = math.ceil(remaining_chars / slots_left) if slots_left > 1 else target_max
        limit = max(target_min, min(target_max, ideal))

        if current and slots_left > 1 and current_len + sep + len(unit) > limit:
            chunks.append(" ".join(current))
            remaining_chars -= current_len + 1
            current = [unit]
            current_len = len(unit)
        else:
            current.append(unit)
            current_len += sep + len(unit)

    if current:
        chunks.append(" ".join(current))

    return chunks


def prepare_clip_segments(
    text: str,
    *,
    max_chars: int = MAX_TTS_CLIP_CHARS,
    max_segments: int = 4,
    target_min: int = 600,
    target_max: int = 900,
    target_avg: int = 800,
) -> list[str]:
    """Clean markdown, normalize speech tokens, cap at sentence boundary, and chunk into segments."""
    paragraphs = _clean_markdown_paragraphs(text)
    if not paragraphs:
        return []
    capped = _cap_paragraphs_at_sentence(paragraphs, max_chars=max_chars)
    return _chunk_clip_paragraphs(
        capped,
        max_segments=max_segments,
        target_min=target_min,
        target_max=target_max,
        target_avg=target_avg,
    )


_EPHEMERAL_AUDIO_LOCK = threading.Lock()
# Maps clip_id -> (expires_monotonic, mp3_bytes)
_EPHEMERAL_AUDIO_LRU: OrderedDict[str, tuple[float, bytes]] = OrderedDict()
_EPHEMERAL_AUDIO_TOTAL_BYTES = 0


def _prune_expired_ephemeral_unlocked(now_mono: float) -> None:
    global _EPHEMERAL_AUDIO_TOTAL_BYTES
    expired_keys = [
        cid for cid, (exp, _payload) in _EPHEMERAL_AUDIO_LRU.items() if exp <= now_mono
    ]
    for cid in expired_keys:
        _exp, old_bytes = _EPHEMERAL_AUDIO_LRU.pop(cid)
        _EPHEMERAL_AUDIO_TOTAL_BYTES = max(0, _EPHEMERAL_AUDIO_TOTAL_BYTES - len(old_bytes))


def _put_ephemeral_clip_bytes(
    clip_id: str,
    mp3_bytes: bytes,
    *,
    ttl: int = TTS_CLIP_EPHEMERAL_TTL,
) -> bool:
    """
    Store fallback MP3 bytes inside a dedicated bounded in-process LRU capped
    strictly at MAX_EPHEMERAL_AUDIO_ENTRIES (10) and MAX_EPHEMERAL_AUDIO_BYTES
    (12 MB), keeping heavy binary audio out of Django's shared LocMemCache.
    """
    global _EPHEMERAL_AUDIO_TOTAL_BYTES
    size = len(mp3_bytes)
    if size <= 0 or size > MAX_EPHEMERAL_AUDIO_BYTES:
        return False

    now_mono = time.monotonic()
    expires_at = now_mono + max(1, ttl)
    with _EPHEMERAL_AUDIO_LOCK:
        _prune_expired_ephemeral_unlocked(now_mono)
        existing = _EPHEMERAL_AUDIO_LRU.pop(clip_id, None)
        if existing is not None:
            _EPHEMERAL_AUDIO_TOTAL_BYTES = max(
                0, _EPHEMERAL_AUDIO_TOTAL_BYTES - len(existing[1])
            )
        while _EPHEMERAL_AUDIO_LRU and (
            len(_EPHEMERAL_AUDIO_LRU) >= MAX_EPHEMERAL_AUDIO_ENTRIES
            or _EPHEMERAL_AUDIO_TOTAL_BYTES + size > MAX_EPHEMERAL_AUDIO_BYTES
        ):
            _old_id, (_old_exp, old_bytes) = _EPHEMERAL_AUDIO_LRU.popitem(last=False)
            _EPHEMERAL_AUDIO_TOTAL_BYTES = max(
                0, _EPHEMERAL_AUDIO_TOTAL_BYTES - len(old_bytes)
            )
        _EPHEMERAL_AUDIO_LRU[clip_id] = (expires_at, mp3_bytes)
        _EPHEMERAL_AUDIO_TOTAL_BYTES += size
    return True


def _get_ephemeral_clip_bytes(clip_id: str) -> Optional[bytes]:
    global _EPHEMERAL_AUDIO_TOTAL_BYTES
    now_mono = time.monotonic()
    with _EPHEMERAL_AUDIO_LOCK:
        entry = _EPHEMERAL_AUDIO_LRU.get(clip_id)
        if entry is None:
            return None
        expires_at, mp3_bytes = entry
        if expires_at <= now_mono:
            _EPHEMERAL_AUDIO_LRU.pop(clip_id, None)
            _EPHEMERAL_AUDIO_TOTAL_BYTES = max(
                0, _EPHEMERAL_AUDIO_TOTAL_BYTES - len(mp3_bytes)
            )
            return None
        _EPHEMERAL_AUDIO_LRU.move_to_end(clip_id)
        return mp3_bytes


def get_cached_tts_clip_bytes(clip_id: str) -> Optional[bytes]:
    """Return ephemeral mastered MP3 bytes for a validated 16-hex clip ID."""
    if not isinstance(clip_id, str) or not _CLIP_ID_RE.match(clip_id):
        return None
    lru_bytes = _get_ephemeral_clip_bytes(clip_id)
    if lru_bytes:
        return lru_bytes
    data = cache.get(f"tts_clip_bytes:{clip_id}")
    if isinstance(data, (bytes, bytearray)) and data:
        return bytes(data)
    return None


def _consume_daily_tts_clip_budget() -> bool:
    """Atomically reserve one slot against the daily studio TTS clip budget."""
    if MAX_TTS_DAILY_CLIPS <= 0:
        return False
    today_str = datetime.now(tz=timezone.utc).strftime("%Y-%m-%d")
    daily_key = f"tts_daily_clips:{today_str}"
    try:
        if cache.add(daily_key, 1, timeout=86400):
            return True
        try:
            count = cache.incr(daily_key)
        except ValueError:
            cache.set(daily_key, 1, timeout=86400)
            return True
        return count <= MAX_TTS_DAILY_CLIPS
    except Exception:  # noqa: BLE001 - fail open on transient cache hiccup
        logger.warning("Daily TTS clip budget cache unavailable; allowing synthesis.")
        return True


def synthesize_spoken_clip(
    text: str,
    *,
    context: str = "ask",
    provider: Any = "default",
    storage: Any = "default",
) -> Optional[dict[str, Any]]:
    """
    Universal on-demand Studio Broadcast TTS for Ask AI, Verify verdicts, and
    short briefs. Uses the interactive Workers AI (Aura-2) -> Gemini 3.8 Flash
    TTS (`Charon`) -> Kokoro chain and the same -16 LUFS ffmpeg mastering
    pipeline as `/briefing`.

    Uses a 2-tier cache (Cloudflare R2 CDN when configured, bounded 12 MB
    in-process LRU ephemeral MP3 fallback otherwise) keyed deterministically by
    version, context, voice hint, and normalized text. Never embeds style
    prompts in the spoken transcript.
    """
    providers = (
        get_interactive_tts_providers() if provider == "default" else _resolve_providers(provider)
    )
    if not providers:
        return None

    clean_context = context if context in TTS_CONTEXT_STYLES else "ask"
    chosen_style = TTS_CONTEXT_STYLES[clean_context]

    chunks = prepare_clip_segments(
        text,
        max_chars=MAX_TTS_CLIP_CHARS,
        max_segments=6,
        target_min=CLIP_SEGMENT_TARGET_MIN,
        target_max=CLIP_SEGMENT_TARGET_MAX,
        target_avg=CLIP_SEGMENT_TARGET_AVG,
    )
    if not chunks:
        return None

    joined_text = "\n\n".join(chunks)
    primary = providers[0]
    voice_hint = f"{getattr(primary, 'name', 'tts')}:{getattr(primary, 'default_voice', '')}"
    clip_id = hashlib.blake2s(
        f"{TTS_CLIP_CACHE_VERSION}:{clean_context}:{voice_hint}:{joined_text}".encode("utf-8"),
        digest_size=8,
    ).hexdigest()

    meta_key = f"tts_clip_meta:{clip_id}"

    def _cached_hit() -> Optional[dict[str, Any]]:
        cached_meta = cache.get(meta_key)
        if isinstance(cached_meta, dict) and cached_meta.get("url"):
            cached_url = str(cached_meta["url"])
            if (
                cached_url.startswith(("http://", "https://"))
                or get_cached_tts_clip_bytes(clip_id) is not None
            ):
                return {**cached_meta, "cached": True}
        return None

    # 2-tier cache hit check — never consumes daily budget.
    hit = _cached_hit()
    if hit:
        return hit

    lock_key = f"tts_clip_lock:{clip_id}"
    if not cache.add(lock_key, "1", timeout=60):
        # Another request is already synthesizing this exact clip. Wait for
        # it rather than returning nothing (which pushed listeners onto the
        # robotic device voice on every double-click or re-mount).
        deadline = time.monotonic() + max(0.0, TTS_CLIP_LOCK_WAIT_SEC)
        while time.monotonic() < deadline:
            time.sleep(TTS_CLIP_LOCK_POLL_SEC)
            hit = _cached_hit()
            if hit:
                return hit
            if cache.get(lock_key) is None:
                break
        return _cached_hit()

    # Interactive clips fail over faster than the 45s batch-briefing budget.
    for candidate in providers:
        if hasattr(candidate, "timeout_ms") and getattr(candidate, "_client", None) is None:
            with contextlib.suppress(Exception):
                candidate.timeout_ms = min(
                    int(candidate.timeout_ms), GEMINI_TTS_INTERACTIVE_TIMEOUT_MS
                )

    try:
        if not _consume_daily_tts_clip_budget():
            logger.warning(
                "Daily studio TTS clip budget reached (%d); skipping clip %s.",
                MAX_TTS_DAILY_CLIPS,
                clip_id,
            )
            return None

        segments = [
            {
                "n": idx + 1,
                "kind": "clip",
                "slug": None,
                "label": f"{idx + 1:02d}",
                "title": f"Segment {idx + 1}",
                "text": chunk,
            }
            for idx, chunk in enumerate(chunks)
        ]

        mastered: Optional[MasteredBriefingAudio] = None
        for candidate in providers:
            try:
                mastered = synthesize_briefing_segments(
                    segments,
                    candidate,
                    style=chosen_style,
                    pause_between_segments=PAUSE_BETWEEN_CLIP_PARAGRAPHS_SEC,
                    max_parallel=(
                        CLIP_MAX_PARALLEL_SEGMENTS
                        if getattr(candidate, "name", "") in ("gemini", "workers_ai")
                        else 1
                    ),
                )
                break
            except TTSUnavailable as exc:
                logger.warning(
                    "Clip TTS provider %s failed for %s (%s); trying next.",
                    getattr(candidate, "name", type(candidate).__name__),
                    clip_id,
                    str(exc)[:160],
                )
        if mastered is None:
            return None

        store = get_audio_storage() if storage == "default" else storage
        public_url: Optional[str] = None
        meta_ttl = TTS_CLIP_EPHEMERAL_TTL

        if store is not None:
            object_key = f"briefings/clip-{clean_context}-{clip_id}.mp3"
            try:
                public_url = store.upload_mp3(object_key, mastered.mp3_bytes)
                if public_url:
                    meta_ttl = TTS_CLIP_R2_META_TTL
            except Exception as exc:  # noqa: BLE001
                logger.warning(
                    "Clip R2 upload failed for %s (%s); falling back to cached clip.",
                    clip_id,
                    str(exc)[:160],
                )
                public_url = None

        if not public_url:
            if not _put_ephemeral_clip_bytes(
                clip_id, mastered.mp3_bytes, ttl=TTS_CLIP_EPHEMERAL_TTL
            ):
                return None
            public_url = f"/api/v1/tts/clip/{clip_id}.mp3"
            meta_ttl = TTS_CLIP_EPHEMERAL_TTL

        clip_meta: dict[str, Any] = {
            "clip_id": clip_id,
            "context": clean_context,
            "url": public_url,
            "format": "audio/mpeg",
            "duration_sec": mastered.duration_sec,
            "size_bytes": len(mastered.mp3_bytes),
            "provider": mastered.provider,
            "model": mastered.model,
            "voice": mastered.voice,
            "generated_at": datetime.now(tz=timezone.utc).isoformat(),
            "cached": False,
        }
        cache.set(meta_key, clip_meta, timeout=meta_ttl)
        return clip_meta
    except Exception as exc:  # noqa: BLE001
        logger.warning("Studio clip synthesis failed for %s: %s", clip_id, str(exc)[:200])
        return None
    finally:
        with contextlib.suppress(Exception):
            cache.delete(lock_key)


def build_story_spoken_segments(story) -> list[dict[str, Any]]:
    """
    Build a broadcast-ready, conversational BBC/NPR-style anchor script for a
    single Story page (both multi-source dossiers and single-source reports).

    Replaces robotic verbatim DOM reading with warm spoken openings and smooth
    transitions, pronunciation normalization (`$4.2B`, `%`, acronyms, stripped
    citations), and section-aligned chapters (`brief`, `facts`, `discrepancies`,
    `primary`, `questions`) so listeners can jump straight to any part of the dossier.
    """
    ai = story.ai_summary if isinstance(getattr(story, "ai_summary", None), dict) else {}
    lead_raw = (
        ai.get("consensus_lead")
        or getattr(story, "summary", "")
        or getattr(story, "title", "")
    ).strip()
    if not lead_raw:
        return []

    ind = int(getattr(story, "independent_count", 1) or 1)
    orig = min(int(getattr(story, "original_reporting_count", ind) or ind), ind)
    reprints = max(ind - orig, 0)

    title_clean = normalize_for_speech(getattr(story, "title", "")).rstrip(".!?")
    lead_clean = _ensure_terminal_punctuation(normalize_for_speech(lead_raw))

    # Avoid reading the headline and lead back-to-back if they start with the same 32 chars.
    duplicate_headline = (
        not title_clean
        or lead_clean.lower()[:32] == title_clean.lower()[:32]
    )

    if orig >= 3:
        if duplicate_headline:
            intro_body = (
                f"From the Ultra News desk. {orig} independent newsrooms are "
                f"reporting this story. {lead_clean}"
            )
        else:
            intro_body = (
                f"From the Ultra News desk: {title_clean}. {orig} independent "
                f"newsrooms are reporting this story. {lead_clean}"
            )
    elif orig == 2:
        if duplicate_headline:
            intro_body = (
                "Developing on the Ultra News desk. Two independent newsrooms "
                f"have confirmed the core details. {lead_clean}"
            )
        else:
            intro_body = (
                f"Developing on the Ultra News desk: {title_clean}. Two independent "
                f"newsrooms have confirmed the core details. {lead_clean}"
            )
    elif ind >= 2 and reprints > 0:
        reprint_clause = (
            "1 appears to be a wire reprint"
            if reprints == 1
            else f"{reprints} appear to be wire reprints"
        )
        source_word = "original source" if orig == 1 else "original sources"
        if duplicate_headline:
            intro_body = (
                f"From the Ultra News desk. While {ind} outlets are carrying this "
                f"report, {reprint_clause} tracing back to {orig} {source_word}. "
                f"{lead_clean}"
            )
        else:
            intro_body = (
                f"From the Ultra News desk: {title_clean}. While {ind} outlets are "
                f"carrying this report, {reprint_clause} tracing back to {orig} "
                f"{source_word}. {lead_clean}"
            )
    else:
        if duplicate_headline:
            intro_body = (
                "An early single-source report from the Ultra News desk. This has "
                f"not yet been independently corroborated by a second newsroom. {lead_clean}"
            )
        else:
            intro_body = (
                f"An early single-source report from the Ultra News desk: {title_clean}. "
                "This has not yet been independently corroborated by a second newsroom. "
                f"{lead_clean}"
            )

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
            if not fact_text:
                continue
            sources = kf.get("sources") or []
            if len(sources) >= 2:
                fact_sentences.append(f"{fact_text}, reported by {len(sources)} outlets.")
            else:
                fact_sentences.append(f"{fact_text}.")
        if fact_sentences:
            segments.append({
                "n": chapter_n,
                "kind": "story",
                "slug": getattr(story, "slug", None),
                "section": "facts",
                "label": "Facts",
                "title": "Key Confirmed Facts",
                "text": "Here are the key confirmed details. " + " ".join(fact_sentences),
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
            "text": "Where outlets diverge in their framing. " + " ".join(discrepancies),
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
            "text": (
                "Checking the reporting against primary documents. "
                f"{_ensure_terminal_punctuation(primary_alignment)}"
            ),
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
            "text": "Questions still unanswered on the wire. " + " ".join(open_questions),
        })
        chapter_n += 1

    outro_text = "Full source links and the claim ledger are available below."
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

    Synthesizes ONCE per distinct spoken script hash, uploads to Cloudflare R2
    ($0 egress), and persists metadata inside `story.ai_summary['audio']`.
    When R2 storage is unconfigured or an upload fails, caches the mastered MP3
    bytes in Django cache (`tts_clip_bytes:{clip_id}`, TTL 1800s) and returns an
    ephemeral `/api/v1/tts/clip/{clip_id}.mp3` URL without persisting it into
    `story.ai_summary['audio']`, so studio neural audio still plays cleanly.
    """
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

    providers = _resolve_providers(provider)
    if not providers:
        return None

    store = get_audio_storage() if storage == "default" else storage
    story_slug = getattr(story, "slug", "story") or "story"
    ephemeral_clip_id = hashlib.blake2s(
        f"story:{TTS_CLIP_CACHE_VERSION}:{story_slug}:{script_hash}".encode("utf-8"),
        digest_size=8,
    ).hexdigest()

    if store is None and not force:
        cached_meta = cache.get(f"tts_clip_meta:{ephemeral_clip_id}")
        if (
            isinstance(cached_meta, dict)
            and cached_meta.get("url")
            and get_cached_tts_clip_bytes(ephemeral_clip_id) is not None
        ):
            return cached_meta

    story_ident = getattr(story, "id", None) or story_slug
    lock_key = f"story_audio_lock:{story_ident}:{script_hash}"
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
                    story_slug,
                    str(exc)[:160],
                )
        if mastered is None:
            return None

        public_url: Optional[str] = None
        persisted_to_r2 = False
        if store is not None:
            object_key = _story_audio_object_key(story_slug, script_hash)
            try:
                public_url = store.upload_mp3(object_key, mastered.mp3_bytes)
                persisted_to_r2 = bool(public_url)
            except Exception as exc:  # noqa: BLE001
                logger.warning(
                    "Story R2 audio upload failed for '%s' (%s); falling back to cached clip.",
                    story_slug,
                    str(exc)[:180],
                )
                public_url = None

        if persisted_to_r2 and public_url:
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

                invalidate_story(story_slug)

            return audio_meta

        # Ephemeral fallback when R2 is unconfigured or unreachable: serve
        # mastered studio MP3 from the bounded 12 MB / 10-entry LRU without
        # bloating Django's shared LocMemCache or persisting ephemeral URLs
        # into `story.ai_summary['audio']`.
        if not _put_ephemeral_clip_bytes(
            ephemeral_clip_id,
            mastered.mp3_bytes,
            ttl=TTS_CLIP_EPHEMERAL_TTL,
        ):
            return None
        audio_meta = {
            "url": f"/api/v1/tts/clip/{ephemeral_clip_id}.mp3",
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
        cache.set(
            f"tts_clip_meta:{ephemeral_clip_id}",
            audio_meta,
            timeout=TTS_CLIP_EPHEMERAL_TTL,
        )
        return audio_meta
    except Exception as exc:  # noqa: BLE001
        logger.warning("Story audio generation failed for '%s': %s", story_slug, str(exc)[:200])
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
        "recorded_at": datetime.now(tz=timezone.utc).isoformat(),
        "story_digest": briefing.get("story_digest") or "",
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
