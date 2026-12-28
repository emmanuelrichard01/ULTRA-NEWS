"""
Tests for broadcast briefing audio synthesis, speech normalization, chapter
timestamps, Podcast RSS feed, TTS provider adapters, and backfill pagination.
"""
from __future__ import annotations

import io
import math
import struct
import wave
from datetime import timedelta
from unittest.mock import MagicMock

import pytest
from django.core.cache import cache
from django.test import Client, override_settings
from django.utils import timezone

from core.management.commands.backfill_news import paginated_feed_url, supports_pagination
from core.models import Article, BriefingSnapshot, Source, Story
from core.services.briefing import build_briefing
from core.services.briefing_audio import (
    build_spoken_segments,
    ensure_briefing_audio,
    normalize_for_speech,
    synthesize_briefing_segments,
)
from core.services.llm import LLMResponse
from core.services.tts import (
    TARGET_SAMPLE_RATE,
    GeminiTTSProvider,
    SynthesizedAudio,
    _wav_or_pcm_to_mono_pcm16,
    get_tts_provider,
)
from core.source_registry import SOURCES


def _tone_pcm(duration_sec: float, freq: float = 440.0, rate: int = TARGET_SAMPLE_RATE) -> bytes:
    """Generate a clean 16-bit mono PCM sine tone so ffmpeg mastering is tested for real."""
    n_samples = int(round(duration_sec * rate))
    buf = bytearray()
    for i in range(n_samples):
        val = int(12000 * math.sin(2.0 * math.pi * freq * i / rate))
        buf.extend(struct.pack("<h", val))
    return bytes(buf)


class _StubTTSProvider:
    name = "stub-tts"
    default_voice = "Anchor"

    def __init__(self, seconds_per_segment: float = 0.6):
        self.seconds = seconds_per_segment
        self.calls: list[str] = []

    def synthesize(self, text: str, *, voice=None, style=None) -> SynthesizedAudio:
        self.calls.append(text)
        return SynthesizedAudio(
            pcm_bytes=_tone_pcm(self.seconds),
            sample_rate=TARGET_SAMPLE_RATE,
            provider=self.name,
            model="stub-tts-v1",
            voice=voice or self.default_voice,
        )


class _StubAudioStorage:
    def __init__(self):
        self.uploads: list[tuple[str, bytes]] = []
        self.pruned_hours: list[int] = []

    def upload_mp3(self, object_key: str, mp3_bytes: bytes) -> str:
        self.uploads.append((object_key, mp3_bytes))
        return f"https://ultra-news-audio.example.workers.dev/{object_key}"

    def prune_older_than(self, hours: int, *, keep_key: str = "") -> int:
        self.pruned_hours.append(hours)
        return 0


def test_normalize_for_speech_expands_broadcast_tokens():
    raw = (
        "U.S. regulators approved a $4.2B package [1, 2] — up 12.5% in 24h "
        "vs. £500K in the U.K. Read more at https://example.com/x **now**."
    )
    spoken = normalize_for_speech(raw)
    assert "[1" not in spoken
    assert "https://" not in spoken
    assert "**" not in spoken
    assert "US regulators" in spoken
    assert "4.2 billion dollars" in spoken
    assert "12.5 percent" in spoken
    assert "24 hours" in spoken
    assert "versus" in spoken
    assert "500 thousand pounds" in spoken
    assert "UK" in spoken


def test_build_spoken_segments_prefers_llm_copy_and_falls_back_cleanly():
    briefing = {
        "generated_at": "2026-12-28T14:00:00+00:00",
        "overview": "Two major stories confirmed today [1][2].",
        "spoken_intro": "Good afternoon from the Ultra News wire room.",
        "spoken_outro": "That is your briefing.",
        "items": [
            {
                "n": 1,
                "slug": "anthropic-opus-5-6",
                "title": "Anthropic launches Claude Opus 5.6",
                "line": "Anthropic released Claude Opus 5.6 and Sonnet 5.6 [1].",
                "spoken": "Starting in San Francisco, Anthropic launched Claude Opus 5.6 across major cloud providers, confirmed by four independent newsrooms.",
                "independent_count": 4,
            },
            {
                "n": 2,
                "slug": "eu-lng-ban",
                "title": "EU moves to ban Russian LNG",
                "line": "European ministers backed a phased ban on Russian liquefied natural gas imports.",
                "independent_count": 3,
            },
        ],
    }

    segments = build_spoken_segments(briefing)
    assert [s["kind"] for s in segments] == ["intro", "story", "story", "outro"]
    assert segments[0]["text"] == "Good afternoon from the Ultra News wire room."
    assert "Starting in San Francisco" in segments[1]["text"]
    # Second item had no LLM spoken field -> conversational fallback without "Story 2."
    assert "Story 2" not in segments[2]["text"]
    assert "3 independent outlets" in segments[2]["text"]


def test_synthesize_briefing_segments_produces_real_mp3_and_monotonic_chapters():
    segments = [
        {"n": 0, "kind": "intro", "slug": None, "label": "Overview", "title": "Overview", "text": "Intro copy."},
        {"n": 1, "kind": "story", "slug": "story-one", "label": "01", "title": "Story One", "text": "First story."},
        {"n": 2, "kind": "story", "slug": "story-two", "label": "02", "title": "Story Two", "text": "Second story."},
        {"n": -1, "kind": "outro", "slug": None, "label": "Sign-off", "title": "Sign-off", "text": "Outro."},
    ]
    tts = _StubTTSProvider(seconds_per_segment=0.5)
    mastered = synthesize_briefing_segments(segments, tts)

    assert len(tts.calls) == 4
    assert len(mastered.mp3_bytes) > 1000
    # Valid MP3 starts with ID3 tag or MPEG sync frame (0xFF 0xFB/0xF3/0xF2)
    assert mastered.mp3_bytes[:3] == b"ID3" or (
        mastered.mp3_bytes[0] == 0xFF and (mastered.mp3_bytes[1] & 0xE0) == 0xE0
    )
    assert len(mastered.chapters) == 3  # Overview + 2 stories (outro excluded from chapters)
    assert mastered.chapters[0]["start_sec"] == 0.0
    assert mastered.chapters[0]["end_sec"] < mastered.chapters[1]["start_sec"]
    assert mastered.chapters[1]["end_sec"] < mastered.chapters[2]["start_sec"]
    assert mastered.duration_sec > mastered.chapters[-1]["end_sec"]


def test_wav_and_raw_pcm_decoder_handles_both_formats():
    raw_pcm = _tone_pcm(0.2, rate=24000)
    # 1) RIFF WAVE input
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(24000)
        w.writeframes(raw_pcm)
    decoded_wav, rate_wav = _wav_or_pcm_to_mono_pcm16(buf.getvalue(), "audio/wav")
    assert rate_wav == 24000
    assert decoded_wav == raw_pcm

    # 2) Raw PCM L16 input
    decoded_pcm, rate_pcm = _wav_or_pcm_to_mono_pcm16(raw_pcm, "audio/L16;codec=pcm;rate=24000")
    assert rate_pcm == 24000
    assert decoded_pcm == raw_pcm


@override_settings(TTS_PROVIDER="none", GEMINI_API_KEY="test-key")
def test_get_tts_provider_respects_none():
    assert get_tts_provider() is None


@override_settings(TTS_PROVIDER="gemini", GEMINI_API_KEY="test-key", TTS_VOICE="Kore")
def test_get_tts_provider_returns_gemini_adapter():
    provider = get_tts_provider()
    assert isinstance(provider, GeminiTTSProvider)
    assert provider.default_voice == "Kore"


def test_gemini_tts_keeps_style_out_of_verbatim_transcript():
    """Gemini 3.8 TTS speaks `parts[].text` verbatim; style MUST live in `speech_metadata`."""
    raw_pcm = _tone_pcm(0.2, rate=24000)
    wav_buf = io.BytesIO()
    with wave.open(wav_buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(24000)
        w.writeframes(raw_pcm)

    fake_part = MagicMock()
    fake_part.inline_data.data = wav_buf.getvalue()
    fake_part.inline_data.mime_type = "audio/wav"
    fake_resp = MagicMock()
    fake_resp.candidates = [MagicMock(content=MagicMock(parts=[fake_part]))]

    fake_client = MagicMock()
    fake_client.models.generate_content.return_value = fake_resp

    provider = GeminiTTSProvider("test-key", voice="Charon")
    provider._client = fake_client

    transcript = "Good afternoon from the Ultra News wire room."
    out = provider.synthesize(transcript)

    assert out.provider == "gemini"
    assert out.voice == "Charon"
    assert out.sample_rate == 24000
    assert len(out.pcm_bytes) == len(raw_pcm)

    _, kwargs = fake_client.models.generate_content.call_args
    contents = kwargs["contents"]
    assert len(contents.parts) == 1
    assert contents.parts[0].text == transcript
    assert contents.parts[0].speech_metadata is not None
    assert "news anchor" in (contents.parts[0].speech_metadata.style or "")
    assert kwargs["config"].speech_config.voice_config.voice == "Charon"


def test_gemini_tts_skips_429_exhausted_model_on_subsequent_segments():
    """Once a Gemini TTS model hits 429 RESOURCE_EXHAUSTED, skip it for remaining segments."""
    raw_pcm = _tone_pcm(0.2, rate=24000)
    wav_buf = io.BytesIO()
    with wave.open(wav_buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(24000)
        w.writeframes(raw_pcm)

    fake_part = MagicMock()
    fake_part.inline_data.data = wav_buf.getvalue()
    fake_part.inline_data.mime_type = "audio/wav"
    fake_resp = MagicMock()
    fake_resp.candidates = [MagicMock(content=MagicMock(parts=[fake_part]))]

    calls: list[str] = []

    def fake_generate(*, model, **_kwargs):
        calls.append(model)
        if model == "gemini-3.8-flash-tts":
            raise RuntimeError("429 RESOURCE_EXHAUSTED: FreeTier daily quota exceeded")
        return fake_resp

    fake_client = MagicMock()
    fake_client.models.generate_content.side_effect = fake_generate

    provider = GeminiTTSProvider("test-key")
    provider._client = fake_client

    out1 = provider.synthesize("First story.")
    out2 = provider.synthesize("Second story.")

    assert out1.model == "gemini-3.8-flash-lite-tts"
    assert out2.model == "gemini-3.8-flash-lite-tts"
    # First call tried flash-tts (429) then flash-lite-tts; second call skipped flash-tts directly.
    assert calls == [
        "gemini-3.8-flash-tts",
        "gemini-3.8-flash-lite-tts",
        "gemini-3.8-flash-lite-tts",
    ]


@pytest.mark.django_db
def test_ensure_briefing_audio_fails_over_whole_briefing_to_backup_provider():
    """If primary TTS hits quota mid-briefing, whole briefing retries on backup voice cleanly."""
    from core.services.tts import TTSUnavailable

    class _QuotaFailingTTS:
        name = "gemini"
        default_voice = "Charon"

        def synthesize(self, text: str, *, voice=None, style=None):
            raise TTSUnavailable("429 RESOURCE_EXHAUSTED")

    briefing = {
        "cache_key": "briefing:v1:2026122815:failovertest",
        "generated_at": "2026-12-28T15:00:00+00:00",
        "overview": "Confirmed reporting [1].",
        "spoken_intro": "Good afternoon.",
        "spoken_outro": "That is your briefing.",
        "items": [
            {
                "n": 1,
                "slug": "failover-story",
                "title": "Failover Story",
                "line": "Confirmed details [1].",
                "spoken": "First, confirmed details from three outlets.",
                "independent_count": 3,
            }
        ],
    }

    backup = _StubTTSProvider(seconds_per_segment=0.35)
    storage = _StubAudioStorage()
    audio = ensure_briefing_audio(
        briefing,
        force=True,
        provider=[_QuotaFailingTTS(), backup],
        storage=storage,
    )
    assert audio is not None
    assert audio["provider"] == "stub-tts"
    assert audio["voice"] == "Anchor"
    assert len(backup.calls) == 3  # intro + 1 story + outro all on consistent backup voice
    assert len(storage.uploads) == 1


def _make_corroborated_story(slug: str, outlets: int):
    story = Story.objects.create(
        title=f"Headline for {slug}",
        slug=slug,
        summary=f"Detailed confirmed reporting on {slug}.",
        first_seen_at=timezone.now() - timedelta(hours=2),
        independent_count=outlets,
        source_count=outlets,
    )
    for i in range(outlets):
        src, _ = Source.objects.get_or_create(
            url=f"https://feeds.audio-test-{i}.com/rss",
            defaults={"name": f"Audio Outlet {i}", "trust_tier": Source.TrustTier.AUTO_PUBLISH},
        )
        Article.objects.create(
            source=src,
            story=story,
            title=f"{slug} report {i}",
            url=f"https://audio-test-{i}.com/{slug}",
            published_date=story.first_seen_at,
        )
    return story


@pytest.mark.django_db
def test_ensure_briefing_audio_is_idempotent_and_feeds_podcast_rss():
    cache.clear()
    _make_corroborated_story("opus-release", 4)
    _make_corroborated_story("chip-export-bill", 3)
    _make_corroborated_story("energy-summit", 2)

    llm = MagicMock()
    llm.generate.return_value = LLMResponse(
        text=(
            '{"overview": "Three major stories confirmed [1][2][3].",'
            ' "spoken_intro": "Good afternoon from the Ultra News wire room.",'
            ' "lines": ['
            '   {"n": 1, "line": "Anthropic shipped Opus 5.6 [1].", "spoken": "First, Anthropic shipped Opus 5.6, confirmed by four newsrooms."},'
            '   {"n": 2, "line": "Lawmakers passed a chip export bill [2].", "spoken": "Next, lawmakers approved a chip export measure."},'
            '   {"n": 3, "line": "Ministers met on energy [3].", "spoken": "Finally, ministers concluded energy talks."}'
            ' ],'
            ' "spoken_outro": "That is the Ultra News briefing."}'
        ),
        model="stub-llm",
    )

    briefing = build_briefing(provider=llm)
    tts = _StubTTSProvider(seconds_per_segment=0.4)
    storage = _StubAudioStorage()

    audio = ensure_briefing_audio(briefing, provider=tts, storage=storage)
    assert audio is not None
    assert audio["url"].endswith(".mp3")
    assert len(audio["chapters"]) == 4  # Overview + 3 stories
    assert len(storage.uploads) == 1

    # Second call with same briefing must be idempotent (0 extra TTS/upload calls).
    audio_again = ensure_briefing_audio(briefing, provider=tts, storage=storage)
    assert audio_again["url"] == audio["url"]
    assert len(storage.uploads) == 1

    # Snapshot persisted in DB and exposed through Podcast RSS feed.
    snap = BriefingSnapshot.objects.order_by("-created_at").first()
    assert snap is not None
    assert snap.payload["audio"]["url"] == audio["url"]

    client = Client()
    resp = client.get("/api/v1/feeds/briefing-audio.xml")
    assert resp.status_code == 200
    xml = resp.content.decode("utf-8")
    assert "xmlns:itunes=" in xml
    assert audio["url"] in xml
    assert 'type="audio/mpeg"' in xml
    assert "<itunes:duration>" in xml
    cache.clear()


def test_backfill_pagination_helpers_and_ai_registry_sources():
    assert supports_pagination("https://techcrunch.com/category/artificial-intelligence/feed/")
    assert not supports_pagination("https://feeds.bbci.co.uk/news/rss.xml")
    assert (
        paginated_feed_url("https://techcrunch.com/category/artificial-intelligence/feed/", 2)
        == "https://techcrunch.com/category/artificial-intelligence/feed/?paged=2"
    )
    assert (
        paginated_feed_url("https://techcrunch.com/feed/?foo=1", 3)
        == "https://techcrunch.com/feed/?foo=1&paged=3"
    )

    by_name = {s["name"]: s for s in SOURCES}
    for expected_name, expected_domain in (
        ("Anthropic News", "anthropic.com"),
        ("The Verge AI", "theverge.com"),
        ("WIRED AI", "wired.com"),
        ("The Guardian AI", "theguardian.com"),
        ("Ars Technica AI", "arstechnica.com"),
    ):
        assert expected_name in by_name
        assert by_name[expected_name]["publisher_domain"] == expected_domain
