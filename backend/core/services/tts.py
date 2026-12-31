"""
Pluggable neural Text-to-Speech providers for The Briefing broadcast audio.

Mirrors `core.services.llm`:
  - Keyless & open-source friendly (`kokoro` runs Apache-2.0 Kokoro-82M ONNX
    on CPU inside GitHub Actions for $0/month).
  - Studio-grade hosted option (`gemini` uses Google Gemini Flash TTS with
    natural-language newsroom anchor style steering).
  - Failure degrades cleanly: if no provider is configured or all fallbacks
    fail, callers raise `TTSUnavailable` and the frontend falls back to
    in-browser Web Speech synthesis without breaking the page.
"""
from __future__ import annotations

import io
import logging
import os
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, Protocol

from django.conf import settings

logger = logging.getLogger(__name__)

TARGET_SAMPLE_RATE = 24000
TARGET_CHANNELS = 1
TARGET_SAMPLE_WIDTH = 2  # 16-bit signed little-endian PCM

DEFAULT_ANCHOR_STYLE = (
    "calm, warm, authoritative broadcast news anchor; crisp diction, measured cadence, "
    "natural phrasing"
)

GEMINI_TTS_DEFAULT_MODELS = (
    "gemini-3.8-flash-lite-tts",
    "gemini-3.8-flash-tts",
)
GEMINI_TTS_DEFAULT_VOICE = "Charon"
# Batch briefings tolerate long calls; interactive clips (Verify / Ask) use a
# much tighter budget so a stalled model fails over while the listener waits.
GEMINI_TTS_PIPELINE_TIMEOUT_MS = 45_000
GEMINI_TTS_INTERACTIVE_TIMEOUT_MS = 20_000
GEMINI_TTS_EXHAUSTED_KEY_PREFIX = "tts:gemini_exhausted:"
GEMINI_TTS_RATE_EXHAUSTED_TTL = 120  # per-minute quota: retry soon
GEMINI_TTS_DAILY_EXHAUSTED_TTL = 3600  # per-day quota: back off for an hour

KOKORO_DEFAULT_VOICE = "bm_george"  # Crisp British male newsroom anchor; `af_heart` is warm US female
KOKORO_MODEL_URL = (
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/"
    "model-files-v1.0/kokoro-v1.0.fp16.onnx"
)
KOKORO_VOICES_URL = (
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/"
    "model-files-v1.0/voices-v1.0.bin"
)


class TTSUnavailable(Exception):
    """Raised when no TTS provider is configured or synthesis failed."""


@dataclass
class SynthesizedAudio:
    """Raw 16-bit signed little-endian mono PCM audio plus provenance metadata."""

    pcm_bytes: bytes
    sample_rate: int
    provider: str
    model: str
    voice: str

    @property
    def duration_sec(self) -> float:
        if not self.pcm_bytes or self.sample_rate <= 0:
            return 0.0
        frames = len(self.pcm_bytes) // (TARGET_SAMPLE_WIDTH * TARGET_CHANNELS)
        return frames / float(self.sample_rate)


class TTSProvider(Protocol):
    name: str
    default_voice: str

    def synthesize(
        self,
        text: str,
        *,
        voice: Optional[str] = None,
        style: Optional[str] = None,
    ) -> SynthesizedAudio: ...


def _wav_or_pcm_to_mono_pcm16(
    raw: bytes,
    mime_type: str = "",
    default_rate: int = TARGET_SAMPLE_RATE,
) -> tuple[bytes, int]:
    """
    Accept either a RIFF WAVE container (`audio/wav`) or raw signed 16-bit
    little-endian PCM (`audio/L16;rate=24000`) and return `(pcm_bytes, sample_rate)`.
    """
    if raw[:4] == b"RIFF" and raw[8:12] == b"WAVE":
        with wave.open(io.BytesIO(raw), "rb") as w:
            channels = w.getnchannels()
            width = w.getsampwidth()
            rate = w.getframerate()
            frames = w.readframes(w.getnframes())
            if width != 2:
                raise TTSUnavailable(f"Unsupported WAV sample width: {width * 8}-bit")
            if channels == 2:
                # Downmix stereo to mono by taking left channel (TTS stereo is dual-mono).
                import array

                samples = array.array("h")
                samples.frombytes(frames)
                mono = array.array("h", samples[0::2])
                frames = mono.tobytes()
            elif channels != 1:
                raise TTSUnavailable(f"Unsupported WAV channel count: {channels}")
            return frames, rate

    # Parse `rate=NNNNN` from `audio/L16;codec=pcm;rate=24000` if present.
    rate = default_rate
    import contextlib

    for part in (mime_type or "").split(";"):
        part = part.strip().lower()
        if part.startswith("rate="):
            with contextlib.suppress(ValueError):
                rate = int(part.split("=", 1)[1])
    # Ensure 16-bit frame alignment.
    usable = len(raw) - (len(raw) % 2)
    return raw[:usable], rate


class GeminiTTSProvider:
    """
    Google Gemini Flash TTS adapter via `google-genai` (`v1beta`).

    Supports natural-language delivery steering ("calm newsroom anchor") and
    walks a fallback model chain if one preview/tier hits 429 or 503.
    """

    name = "gemini"

    def __init__(
        self,
        api_key: str,
        *,
        model: str = "",
        voice: str = "",
        fallback_models: Optional[tuple[str, ...]] = None,
        timeout_ms: int = GEMINI_TTS_PIPELINE_TIMEOUT_MS,
    ):
        self._api_key = api_key
        self._models = (
            (model,) + tuple(m for m in GEMINI_TTS_DEFAULT_MODELS if m != model)
            if model
            else (fallback_models or GEMINI_TTS_DEFAULT_MODELS)
        )
        self.default_voice = voice or GEMINI_TTS_DEFAULT_VOICE
        self.timeout_ms = timeout_ms
        self._client = None
        self._exhausted_models: set[str] = set()

    def _get_client(self):
        if self._client is None:
            from google import genai

            # Speech synthesis & `speechConfig` live on the `v1beta` endpoint.
            # Bound timeout (ms) so stalled Gemini TTS calls fail over promptly
            # to local Kokoro-82M ONNX instead of hanging the pipeline.
            self._client = genai.Client(
                api_key=self._api_key,
                http_options={"api_version": "v1beta", "timeout": int(self.timeout_ms)},
            )
        return self._client

    def _is_exhausted(self, model_id: str) -> bool:
        """
        Per-instance AND process/cluster-wide 429 memory.

        Every `/tts/speak` request builds a fresh provider, so the per-instance
        set alone never helped interactive clips: each click re-paid a doomed
        round trip to an exhausted model. The shared cache flag lets every
        request skip straight to a healthy model (or the next provider).
        """
        if model_id in self._exhausted_models:
            return True
        try:
            from django.core.cache import cache

            return bool(cache.get(f"{GEMINI_TTS_EXHAUSTED_KEY_PREFIX}{model_id}"))
        except Exception:  # noqa: BLE001 - cache hiccups must never block synthesis
            return False

    def _mark_exhausted(self, model_id: str, err_text: str) -> None:
        self._exhausted_models.add(model_id)
        lowered = err_text.lower()
        ttl = (
            GEMINI_TTS_DAILY_EXHAUSTED_TTL
            if ("perday" in lowered or "per day" in lowered or "daily" in lowered)
            else GEMINI_TTS_RATE_EXHAUSTED_TTL
        )
        try:
            from django.core.cache import cache

            cache.set(f"{GEMINI_TTS_EXHAUSTED_KEY_PREFIX}{model_id}", 1, timeout=ttl)
        except Exception:  # noqa: BLE001
            pass

    def synthesize(
        self,
        text: str,
        *,
        voice: Optional[str] = None,
        style: Optional[str] = None,
    ) -> SynthesizedAudio:
        cleaned = " ".join((text or "").split()).strip()
        if not cleaned:
            raise TTSUnavailable("Cannot synthesize empty text")

        from google.genai import types

        chosen_voice = voice or self.default_voice
        direction = (style or DEFAULT_ANCHOR_STYLE).strip()
        # Gemini 3.8 TTS treats `parts[].text` strictly as a verbatim transcript:
        # putting directions in `text` causes the model to speak them aloud.
        # Sustained delivery styling MUST live in `speech_metadata.style`.
        part = types.Part(
            text=cleaned,
            speech_metadata=types.SpeechMetadata(style=direction) if direction else None,
        )
        contents = types.Content(role="user", parts=[part])

        client = self._get_client()
        last_err: Optional[Exception] = None
        for model_id in self._models:
            if self._is_exhausted(model_id):
                continue
            try:
                resp = client.models.generate_content(
                    model=model_id,
                    contents=contents,
                    config=types.GenerateContentConfig(
                        response_modalities=["AUDIO"],
                        speech_config=types.SpeechConfig(
                            voice_config=types.VoiceConfig(voice=chosen_voice)
                        ),
                    ),
                )
                candidates = getattr(resp, "candidates", None) or []
                if not candidates or not candidates[0].content or not candidates[0].content.parts:
                    raise TTSUnavailable(f"{model_id} returned no audio parts")

                pcm_chunks: list[bytes] = []
                sample_rate = TARGET_SAMPLE_RATE
                for part in candidates[0].content.parts:
                    inline = getattr(part, "inline_data", None)
                    if inline and inline.data:
                        pcm, rate = _wav_or_pcm_to_mono_pcm16(
                            inline.data,
                            getattr(inline, "mime_type", "") or "",
                        )
                        if pcm:
                            pcm_chunks.append(pcm)
                            sample_rate = rate

                if not pcm_chunks:
                    raise TTSUnavailable(f"{model_id} returned empty audio payload")

                return SynthesizedAudio(
                    pcm_bytes=b"".join(pcm_chunks),
                    sample_rate=sample_rate,
                    provider=self.name,
                    model=model_id,
                    voice=chosen_voice,
                )
            except Exception as exc:  # noqa: BLE001 - walk fallback chain cleanly
                last_err = exc
                err_text = str(exc)
                if "429" in err_text or "RESOURCE_EXHAUSTED" in err_text:
                    self._mark_exhausted(model_id, err_text)
                logger.warning("Gemini TTS model %s failed: %s", model_id, err_text[:180])
                continue

        raise TTSUnavailable(f"All Gemini TTS models failed: {last_err}")


WORKERS_AI_TTS_DEFAULT_VOICE = "orion"  # Deepgram Aura-2 calm male anchor
WORKERS_AI_TTS_TIMEOUT_SEC = 20.0


def _pcm_from_streaming_wav(raw: bytes) -> tuple[bytes, int]:
    """
    Parse a RIFF/WAVE payload tolerantly. Streaming encoders (Deepgram Aura)
    often write placeholder chunk sizes, so locate `fmt ` / `data` manually and
    take everything after the data header rather than trusting `nframes`.
    """
    import struct

    if raw[:4] != b"RIFF" or raw[8:12] != b"WAVE":
        raise TTSUnavailable("Workers AI returned a non-WAV payload")
    pos = 12
    rate = TARGET_SAMPLE_RATE
    channels = 1
    width = 2
    while pos + 8 <= len(raw):
        chunk_id = raw[pos : pos + 4]
        size = struct.unpack("<I", raw[pos + 4 : pos + 8])[0]
        body = pos + 8
        if chunk_id == b"fmt ":
            channels, rate = struct.unpack("<HI", raw[body + 2 : body + 8])
            width = struct.unpack("<H", raw[body + 14 : body + 16])[0] // 8
        elif chunk_id == b"data":
            end = len(raw) if size in (0, 0xFFFFFFFF) or body + size > len(raw) else body + size
            frames = raw[body:end]
            if width != 2:
                raise TTSUnavailable(f"Unsupported WAV sample width: {width * 8}-bit")
            if channels == 2:
                import array

                samples = array.array("h")
                samples.frombytes(frames[: len(frames) - (len(frames) % 4)])
                frames = array.array("h", samples[0::2]).tobytes()
            usable = len(frames) - (len(frames) % 2)
            return frames[:usable], rate
        pos = body + size + (size % 2)
    raise TTSUnavailable("Workers AI WAV payload has no data chunk")


def _decode_mp3_to_pcm(raw: bytes) -> tuple[bytes, int]:
    import shutil
    import subprocess

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise TTSUnavailable("ffmpeg is required to decode Workers AI MP3 audio")
    proc = subprocess.run(  # noqa: S603 - fixed argv passed to system ffmpeg binary
        [ffmpeg, "-hide_banner", "-loglevel", "error", "-i", "pipe:0",
         "-f", "s16le", "-ac", "1", "-ar", str(TARGET_SAMPLE_RATE), "pipe:1"],
        input=raw,
        capture_output=True,
        timeout=30,
        check=False,
    )
    if proc.returncode != 0 or not proc.stdout:
        raise TTSUnavailable(f"ffmpeg MP3 decode failed: {proc.stderr[:200]!r}")
    return proc.stdout, TARGET_SAMPLE_RATE


class WorkersAITTSProvider:
    """
    Cloudflare Workers AI speech (Deepgram Aura-2, MeloTTS fallback) proxied by
    the `ultra-news-audio` Worker's authenticated `POST /tts` endpoint.

    Used first for interactive clips (Verify / Ask): ~1-2s per clip and no
    10-requests/day free-tier ceiling like Gemini TTS, which stays reserved for
    the scheduled briefing broadcast.
    """

    name = "workers_ai"

    def __init__(
        self,
        base_url: str,
        token: str,
        *,
        voice: str = "",
        timeout_sec: float = WORKERS_AI_TTS_TIMEOUT_SEC,
    ):
        self._url = f"{base_url.rstrip('/')}/tts"
        self._token = token
        self.default_voice = voice or WORKERS_AI_TTS_DEFAULT_VOICE
        self.timeout_sec = timeout_sec

    def synthesize(
        self,
        text: str,
        *,
        voice: Optional[str] = None,
        style: Optional[str] = None,  # noqa: ARG002 - Aura has no style prompt
    ) -> SynthesizedAudio:
        import httpx

        cleaned = " ".join((text or "").split()).strip()
        if not cleaned:
            raise TTSUnavailable("Cannot synthesize empty text")
        chosen_voice = voice or self.default_voice
        try:
            resp = httpx.post(
                self._url,
                json={"text": cleaned, "speaker": chosen_voice},
                headers={"Authorization": f"Bearer {self._token}"},
                timeout=self.timeout_sec,
            )
        except httpx.HTTPError as exc:
            raise TTSUnavailable(f"Workers AI TTS request failed: {exc}") from exc
        if resp.status_code != 200 or not resp.content:
            raise TTSUnavailable(f"Workers AI TTS HTTP {resp.status_code}: {resp.text[:200]}")

        content_type = resp.headers.get("content-type", "")
        if "wav" in content_type or resp.content[:4] == b"RIFF":
            pcm, rate = _pcm_from_streaming_wav(resp.content)
        else:
            pcm, rate = _decode_mp3_to_pcm(resp.content)
        if not pcm:
            raise TTSUnavailable("Workers AI TTS returned empty audio")
        return SynthesizedAudio(
            pcm_bytes=pcm,
            sample_rate=rate,
            provider=self.name,
            model=resp.headers.get("x-tts-model", "aura-2-en"),
            voice=resp.headers.get("x-tts-voice", chosen_voice),
        )


class KokoroTTSProvider:
    """
    Open-weight Apache-2.0 Kokoro-82M ONNX neural TTS (runs on CPU at $0/mo).

    Weights (`kokoro-v1.0.fp16.onnx`, 156 MB, 0.999 spectral correlation to fp32,
    plus `voices-v1.0.bin`, 28 MB) are cached under `~/.cache/kokoro` so GitHub
    Actions runners load them locally in <1s across scheduled runs.
    """

    name = "kokoro"

    def __init__(
        self,
        *,
        voice: str = "",
        cache_dir: Optional[str] = None,
        speed: float = 1.0,
    ):
        self.default_voice = voice or KOKORO_DEFAULT_VOICE
        self._cache_dir = Path(
            cache_dir or os.environ.get("KOKORO_CACHE_DIR") or (Path.home() / ".cache" / "kokoro")
        )
        self._speed = speed
        self._engine = None

    def _ensure_model_files(self) -> tuple[Path, Path]:
        self._cache_dir.mkdir(parents=True, exist_ok=True)
        model_path = self._cache_dir / "kokoro-v1.0.fp16.onnx"
        voices_path = self._cache_dir / "voices-v1.0.bin"

        import httpx

        for target, url in ((model_path, KOKORO_MODEL_URL), (voices_path, KOKORO_VOICES_URL)):
            if target.exists() and target.stat().st_size > 1_000_000:
                continue
            logger.info("Downloading Kokoro-82M asset %s…", target.name)
            tmp = target.with_suffix(target.suffix + ".part")
            with httpx.stream("GET", url, follow_redirects=True, timeout=180.0) as resp:
                resp.raise_for_status()
                with tmp.open("wb") as fh:
                    for chunk in resp.iter_bytes(chunk_size=1024 * 256):
                        fh.write(chunk)
            tmp.replace(target)

        return model_path, voices_path

    def _get_engine(self):
        if self._engine is None:
            try:
                from kokoro_onnx import Kokoro
            except ImportError as exc:
                raise TTSUnavailable(
                    "kokoro-onnx is not installed. Run `pip install kokoro-onnx`."
                ) from exc

            model_path, voices_path = self._ensure_model_files()
            self._engine = Kokoro(str(model_path), str(voices_path))
        return self._engine

    def synthesize(
        self,
        text: str,
        *,
        voice: Optional[str] = None,
        style: Optional[str] = None,
    ) -> SynthesizedAudio:
        del style  # Kokoro-82M steers via voice persona + text punctuation
        cleaned = " ".join((text or "").split()).strip()
        if not cleaned:
            raise TTSUnavailable("Cannot synthesize empty text")

        import numpy as np

        chosen_voice = voice or self.default_voice
        lang = "en-gb" if chosen_voice.startswith(("bf_", "bm_")) else "en-us"
        engine = self._get_engine()
        samples, sample_rate = engine.create(
            cleaned,
            voice=chosen_voice,
            speed=self._speed,
            lang=lang,
        )
        # Convert float32 [-1.0, 1.0] waveform to 16-bit little-endian signed PCM.
        clipped = np.clip(samples, -1.0, 1.0)
        pcm_int16 = (clipped * 32767.0).astype("<i2")
        return SynthesizedAudio(
            pcm_bytes=pcm_int16.tobytes(),
            sample_rate=int(sample_rate),
            provider=self.name,
            model="kokoro-82m-v1.0-fp16",
            voice=chosen_voice,
        )


def _kokoro_available() -> bool:
    try:
        import importlib.util

        return importlib.util.find_spec("kokoro_onnx") is not None
    except Exception:  # noqa: BLE001
        return False


def get_tts_providers() -> list[TTSProvider]:
    """
    Resolve the ordered TTS fallback chain from Django settings.

    - `TTS_PROVIDER=none`   → `[]` (disabled)
    - `TTS_PROVIDER=gemini` → `[GeminiTTSProvider]` if API key is present
    - `TTS_PROVIDER=kokoro` → `[KokoroTTSProvider]` if `kokoro-onnx` is installed
    - `TTS_PROVIDER=auto`   → `[GeminiTTSProvider, KokoroTTSProvider]` (whichever are available),
      enabling whole-briefing failover from Gemini to $0 Kokoro-82M when daily
      free-tier quota is exhausted so one consistent voice narrates every briefing.
    """
    mode = (getattr(settings, "TTS_PROVIDER", "auto") or "auto").strip().lower()
    if mode in ("none", "off", "disabled"):
        return []

    api_key = (
        getattr(settings, "GEMINI_API_KEY", "")
        or getattr(settings, "TTS_API_KEY", "")
        or os.environ.get("GEMINI_API_KEY", "")
    ).strip()
    model = (getattr(settings, "TTS_MODEL", "") or "").strip()
    voice = (getattr(settings, "TTS_VOICE", "") or "").strip()

    if mode == "gemini":
        if not api_key:
            logger.info("TTS_PROVIDER=gemini requested without GEMINI_API_KEY; skipping audio.")
            return []
        return [GeminiTTSProvider(api_key, model=model, voice=voice)]

    if mode == "kokoro":
        if not _kokoro_available():
            logger.info("TTS_PROVIDER=kokoro requested but kokoro-onnx is not installed.")
            return []
        return [KokoroTTSProvider(voice=voice)]

    # Default `auto` mode: Gemini primary with $0 Kokoro-82M fallback.
    chain: list[TTSProvider] = []
    if api_key:
        chain.append(GeminiTTSProvider(api_key, model=model, voice=voice))
    if _kokoro_available():
        # Kokoro expects its own voice IDs (`bm_george`, `af_heart`); only pass
        # TTS_VOICE if it matches Kokoro's naming prefix.
        kokoro_voice = voice if voice.startswith(("af_", "am_", "bf_", "bm_")) else ""
        chain.append(KokoroTTSProvider(voice=kokoro_voice))
    return chain


def get_tts_provider() -> Optional[TTSProvider]:
    """Return the highest-priority configured TTS provider, or None."""
    providers = get_tts_providers()
    return providers[0] if providers else None


def get_interactive_tts_providers() -> list[TTSProvider]:
    """
    Provider chain for on-demand clips (Verify verdicts, Ask answers).

    Gemini's free tier allows only ~10 TTS requests/day per model, which the
    scheduled briefing already consumes, so listeners kept getting 429s and the
    robotic device voice. Interactive clips therefore lead with Workers AI
    (Deepgram Aura-2 via the audio Worker) whenever the Worker URL + token are
    configured, then fall back to the regular Gemini -> Kokoro chain.
    """
    mode = (getattr(settings, "TTS_PROVIDER", "auto") or "auto").strip().lower()
    if mode in ("none", "off", "disabled"):
        return []
    chain: list[TTSProvider] = []
    base_url = (getattr(settings, "AUDIO_STORAGE_URL", "") or "").strip()
    token = (getattr(settings, "AUDIO_UPLOAD_TOKEN", "") or "").strip()
    if base_url and token and getattr(settings, "TTS_INTERACTIVE_WORKERS_AI", True):
        voice = (getattr(settings, "TTS_INTERACTIVE_VOICE", "") or "").strip()
        chain.append(WorkersAITTSProvider(base_url, token, voice=voice))
    chain.extend(get_tts_providers())
    return chain
