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
    "Speak as a calm, authoritative international newsroom anchor (BBC World Service "
    "and NPR Morning Edition register): crisp diction, warm measured cadence, natural "
    "sentence phrasing, slight downward inflection at the end of facts, never rushed "
    "or theatrical."
)

GEMINI_TTS_DEFAULT_MODELS = (
    "gemini-3.8-flash-tts",
    "gemini-3.8-flash-lite-tts",
    "gemini-2.5-flash-preview-tts",
)
GEMINI_TTS_DEFAULT_VOICE = "Charon"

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
    ):
        self._api_key = api_key
        self._models = (
            (model,) + tuple(m for m in GEMINI_TTS_DEFAULT_MODELS if m != model)
            if model
            else (fallback_models or GEMINI_TTS_DEFAULT_MODELS)
        )
        self.default_voice = voice or GEMINI_TTS_DEFAULT_VOICE
        self._client = None

    def _get_client(self):
        if self._client is None:
            from google import genai

            # Speech synthesis & `speechConfig` live on the `v1beta` endpoint.
            self._client = genai.Client(
                api_key=self._api_key,
                http_options={"api_version": "v1beta"},
            )
        return self._client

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
        # Prompt framing tells Gemini TTS *how* to read the exact transcript
        # without ever reading the stage direction aloud.
        prompt = f"{direction}\n\nRead the following broadcast copy verbatim:\n{cleaned}"

        client = self._get_client()
        last_err: Optional[Exception] = None
        for model_id in self._models:
            try:
                resp = client.models.generate_content(
                    model=model_id,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        response_modalities=["AUDIO"],
                        speech_config=types.SpeechConfig(
                            voice_config=types.VoiceConfig(
                                prebuilt_voice_config=types.PrebuiltVoiceConfig(
                                    voice_name=chosen_voice,
                                )
                            )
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
                logger.warning("Gemini TTS model %s failed: %s", model_id, str(exc)[:180])
                continue

        raise TTSUnavailable(f"All Gemini TTS models failed: {last_err}")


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


def get_tts_provider() -> Optional[TTSProvider]:
    """
    Resolve the configured TTS provider from Django settings.

    - `TTS_PROVIDER=none`   → disabled (returns None)
    - `TTS_PROVIDER=gemini` → Gemini Flash TTS (requires GEMINI_API_KEY or TTS_API_KEY)
    - `TTS_PROVIDER=kokoro` → open-weight Kokoro-82M ONNX (CPU, $0)
    - `TTS_PROVIDER=auto`   → Gemini when key is present, else Kokoro if installed, else None
    """
    mode = (getattr(settings, "TTS_PROVIDER", "auto") or "auto").strip().lower()
    if mode in ("none", "off", "disabled"):
        return None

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
            return None
        return GeminiTTSProvider(api_key, model=model, voice=voice)

    if mode == "kokoro":
        if not _kokoro_available():
            logger.info("TTS_PROVIDER=kokoro requested but kokoro-onnx is not installed.")
            return None
        return KokoroTTSProvider(voice=voice)

    # Default `auto` mode
    if api_key:
        return GeminiTTSProvider(api_key, model=model, voice=voice)
    if _kokoro_available():
        return KokoroTTSProvider(voice=voice)
    return None
