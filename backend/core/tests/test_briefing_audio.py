"""
Tests for broadcast briefing audio synthesis, speech normalization, chapter
timestamps, Podcast RSS feed, TTS provider adapters, and backfill pagination.
"""
from __future__ import annotations

import io
import json
import math
import struct
import wave
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from django.core.cache import cache
from django.test import Client, override_settings
from django.utils import timezone

from core.management.commands.backfill_news import paginated_feed_url, supports_pagination
from core.models import Article, BriefingSnapshot, Source, Story
from core.services import briefing_audio
from core.services.briefing import build_briefing
from core.services.briefing_audio import (
    MAX_TTS_CLIP_CHARS,
    TTS_CONTEXT_STYLES,
    build_spoken_segments,
    build_story_spoken_segments,
    ensure_briefing_audio,
    ensure_story_audio,
    get_cached_tts_clip_bytes,
    normalize_for_speech,
    prepare_clip_segments,
    synthesize_briefing_segments,
    synthesize_spoken_clip,
)
from core.services.llm import LLMResponse
from core.services.tts import (
    TARGET_SAMPLE_RATE,
    GeminiTTSProvider,
    SynthesizedAudio,
    TTSUnavailable,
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
        self.styles: list[str | None] = []

    def synthesize(self, text: str, *, voice=None, style=None) -> SynthesizedAudio:
        self.calls.append(text)
        self.styles.append(style)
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
        if model == "gemini-3.8-flash-lite-tts":
            raise RuntimeError("429 RESOURCE_EXHAUSTED: FreeTier daily quota exceeded")
        return fake_resp

    fake_client = MagicMock()
    fake_client.models.generate_content.side_effect = fake_generate

    provider = GeminiTTSProvider("test-key")
    provider._client = fake_client

    cache.clear()
    out1 = provider.synthesize("First story.")
    out2 = provider.synthesize("Second story.")

    assert out1.model == "gemini-3.8-flash-tts"
    assert out2.model == "gemini-3.8-flash-tts"
    # First call tried flash-lite-tts (429) then flash-tts; second call skipped flash-lite-tts directly.
    assert calls == [
        "gemini-3.8-flash-lite-tts",
        "gemini-3.8-flash-tts",
        "gemini-3.8-flash-tts",
    ]

    # The 429 is shared across provider instances (each /tts/speak request
    # builds a fresh provider), so a brand-new instance skips it immediately.
    fresh = GeminiTTSProvider("test-key")
    fresh._client = fake_client
    out3 = fresh.synthesize("Third story.")
    assert out3.model == "gemini-3.8-flash-tts"
    assert calls[-1] == "gemini-3.8-flash-tts"
    assert calls.count("gemini-3.8-flash-lite-tts") == 1
    cache.clear()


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


def test_build_story_spoken_segments_natural_openings_and_transitions():
    # 1) Multi-source (orig >= 3) with full dossier sections
    multi = SimpleNamespace(
        slug="fed-rate-hold",
        title="U.S. Federal Reserve holds rates at 4.25% amid $2.4B shift",
        summary="Central bankers held rates steady [1].",
        independent_count=4,
        original_reporting_count=3,
        ai_summary={
            "consensus_lead": "Central bankers left benchmark rates unchanged at 4.25% after a $2.4B shift [1].",
            "key_facts": [
                {"fact": "Rates stay at 4.25%.", "sources": ["Reuters", "BBC", "AP"]},
            ],
            "discrepancies": ["Bloomberg points to June while Reuters points to July."],
            "primary_alignment": "Aligns with the official FOMC release.",
            "open_questions": ["Will core inflation ease before summer?"],
        },
    )
    segs = build_story_spoken_segments(multi)
    assert [s["section"] for s in segs] == ["brief", "facts", "discrepancies", "primary", "questions", "ledger"]
    assert segs[0]["text"].startswith("From the Ultra News desk: ")
    assert "3 independent newsrooms are reporting this story." in segs[0]["text"]
    assert segs[1]["text"].startswith("Here are the key confirmed details.")
    assert segs[2]["text"].startswith("Where outlets diverge in their framing.")
    assert segs[3]["text"].startswith("Checking the reporting against primary documents.")
    assert segs[4]["text"].startswith("Questions still unanswered on the wire.")
    assert segs[5]["text"] == "Full source links and the claim ledger are available below."

    # 2) Developing (orig == 2)
    developing = SimpleNamespace(
        slug="chip-accord",
        title="Semiconductor exporters agree on new safety standard",
        summary="Two delegations signed the compliance framework in Brussels.",
        independent_count=2,
        original_reporting_count=2,
        ai_summary={},
    )
    dev_segs = build_story_spoken_segments(developing)
    assert dev_segs[0]["text"].startswith("Developing on the Ultra News desk: ")
    assert "Two independent newsrooms have confirmed the core details." in dev_segs[0]["text"]

    # 3) Syndicated wire reprints (ind >= 2, reprints > 0)
    reprint_story = SimpleNamespace(
        slug="port-tariff-wire",
        title="Regional port authority adjusts container fee",
        summary="A syndicated dispatch says port fees rose by 3%.",
        independent_count=4,
        original_reporting_count=1,
        ai_summary={},
    )
    rep_segs = build_story_spoken_segments(reprint_story)
    assert "While 4 outlets are carrying this report, 3 appear to be wire reprints tracing back to 1 original source." in rep_segs[0]["text"]

    # 4) Single-source story with duplicate headline/lead avoids repeating the headline
    single = SimpleNamespace(
        slug="local-grid-outage",
        title="Regional grid operator reports substation fault in coastal district",
        summary="Regional grid operator reports substation fault in coastal district overnight.",
        independent_count=1,
        original_reporting_count=1,
        ai_summary={},
    )
    single_segs = build_story_spoken_segments(single)
    assert len(single_segs) == 2
    assert single_segs[0]["text"].startswith("An early single-source report from the Ultra News desk. ")
    assert "This has not yet been independently corroborated by a second newsroom." in single_segs[0]["text"]
    assert single_segs[0]["text"].lower().count("regional grid operator reports substation fault") == 1


def test_ensure_story_audio_falls_back_to_django_cache_when_r2_unavailable_or_failing():
    cache.clear()
    saved_calls: list[list[str]] = []

    class _FakeStory:
        id = 77
        slug = "ephemeral-story-brief"
        title = "Central bank unveils new digital clearing rail"
        summary = "Officials confirmed a 24h pilot for instant interbank settlement."
        independent_count = 3
        original_reporting_count = 3
        ai_summary: dict = {}

        def save(self, update_fields=None):
            saved_calls.append(list(update_fields or []))

    # 1) Legacy TTS stub with single-arg synthesize(text) + storage=None -> ephemeral cache MP3
    class _LegacyTTS:
        name = "legacy-studio"
        default_voice = "Charon"

        def __init__(self):
            self.calls = 0

        def synthesize(self, text: str) -> SynthesizedAudio:
            self.calls += 1
            return SynthesizedAudio(
                pcm_bytes=_tone_pcm(0.25),
                sample_rate=TARGET_SAMPLE_RATE,
                provider=self.name,
                model="legacy-v1",
                voice=self.default_voice,
            )

    story = _FakeStory()
    tts = _LegacyTTS()
    audio = ensure_story_audio(story, provider=tts, storage=None)
    assert audio is not None
    assert audio["url"].startswith("/api/v1/tts/clip/")
    assert audio["url"].endswith(".mp3")
    assert saved_calls == []
    assert "audio" not in story.ai_summary
    clip_id = audio["url"].rsplit("/", 1)[-1].removesuffix(".mp3")
    cached_mp3 = get_cached_tts_clip_bytes(clip_id)
    assert cached_mp3 is not None and len(cached_mp3) > 500

    # Second call with storage=None hits ephemeral cache (0 extra TTS calls)
    calls_after_first = tts.calls
    audio_again = ensure_story_audio(story, provider=tts, storage=None)
    assert audio_again == audio
    assert tts.calls == calls_after_first

    # 2) R2 storage raises error -> STILL returns cached ephemeral studio MP3 without saving to story
    class _BrokenStorage:
        def upload_mp3(self, object_key: str, mp3_bytes: bytes) -> str:
            raise RuntimeError("R2 503 Service Unavailable")

    audio_r2_err = ensure_story_audio(story, force=True, provider=_StubTTSProvider(0.25), storage=_BrokenStorage())
    assert audio_r2_err is not None
    assert audio_r2_err["url"].startswith("/api/v1/tts/clip/")
    assert saved_calls == []
    assert "audio" not in story.ai_summary
    cache.clear()


def test_prepare_clip_segments_strips_markdown_caps_and_chunks_cleanly():
    raw = (
        "## Wire Room Assessment\n"
        "- **Key finding**: [Reuters](https://reuters.com/a) and *AP* reported a $1.5B shift [1, 2].\n"
        "- Inflation moved 3.2% over 12h in the U.S.\n\n"
        "```json\n{\"raw_code\": true}\n```\n\n"
        + " ".join(
            f"Independent newsrooms verified milestone number {i} in the regional energy agreement."
            for i in range(1, 55)
        )
    )
    chunks = prepare_clip_segments(raw)
    assert 1 <= len(chunks) <= 4
    joined = " ".join(chunks)
    assert len(joined) <= MAX_TTS_CLIP_CHARS
    assert "```" not in joined
    assert "raw_code" not in joined
    assert "**" not in joined
    assert "https://" not in joined
    assert "[1" not in joined
    assert "1.5 billion dollars" in joined
    assert "3.2 percent" in joined
    assert "12 hours" in joined
    assert "Reuters" in joined
    # Every chunk stays cleanly bounded and ends at a sentence/clause boundary.
    assert joined.endswith((".", "!", "?"))


def test_synthesize_spoken_clip_r2_cache_style_forwarding_and_daily_budget(monkeypatch):
    cache.clear()
    tts = _StubTTSProvider(seconds_per_segment=0.3)
    storage = _StubAudioStorage()
    sample_text = (
        "**Verdict**: Corroborated by 3 independent newsrooms [1][2]. "
        "Officials confirmed the $2.4B accord at [BBC](https://bbc.co.uk/news)."
    )

    first = synthesize_spoken_clip(sample_text, context="verify", provider=tts, storage=storage)
    assert first is not None
    assert first["cached"] is False
    assert first["context"] == "verify"
    assert first["url"].startswith("https://ultra-news-audio.example.workers.dev/briefings/clip-verify-")
    assert first["url"].endswith(".mp3")
    assert len(storage.uploads) == 1
    assert tts.styles == [TTS_CONTEXT_STYLES["verify"]]
    # Style prompt MUST NOT appear inside spoken transcript text.
    assert all("fact-checking desk anchor" not in spoken for spoken in tts.calls)
    assert "[1" not in tts.calls[0]
    assert "2.4 billion dollars" in tts.calls[0]

    # Second call is a cache hit -> 0 extra TTS calls, 0 extra uploads
    second = synthesize_spoken_clip(sample_text, context="verify", provider=tts, storage=storage)
    assert second is not None
    assert second["cached"] is True
    assert second["url"] == first["url"]
    assert len(tts.calls) == 1
    assert len(storage.uploads) == 1

    # Daily safety budget blocks NEW cache misses once reached, never blocking cache hits!
    monkeypatch.setattr(briefing_audio, "MAX_TTS_DAILY_CLIPS", 1)
    blocked = synthesize_spoken_clip(
        "A completely different uncached Wire Room question about trade policy.",
        context="ask",
        provider=tts,
        storage=storage,
    )
    assert blocked is None
    still_hit = synthesize_spoken_clip(sample_text, context="verify", provider=tts, storage=storage)
    assert still_hit is not None and still_hit["cached"] is True
    cache.clear()


def test_synthesize_spoken_clip_forwards_style_to_gemini_speech_metadata():
    """Verify end-to-end that context style reaches Gemini `speech_metadata.style`, not `text`."""
    cache.clear()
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

    clip = synthesize_spoken_clip(
        "Three newsrooms confirmed the agreement today [1].",
        context="ask",
        provider=provider,
        storage=None,
    )
    assert clip is not None
    assert clip["provider"] == "gemini"
    assert clip["voice"] == "Charon"
    assert clip["url"].startswith("/api/v1/tts/clip/")

    _, kwargs = fake_client.models.generate_content.call_args
    part = kwargs["contents"].parts[0]
    assert part.text == "Three newsrooms confirmed the agreement today."
    assert part.speech_metadata.style == TTS_CONTEXT_STYLES["ask"]
    cache.clear()


def test_synthesize_spoken_clip_failover_and_lock_guard():
    cache.clear()

    class _FailingTTS:
        name = "gemini"
        default_voice = "Charon"

        def synthesize(self, text: str, *, voice=None, style=None):
            raise TTSUnavailable("429 quota")

    backup = _StubTTSProvider(0.25)
    clip = synthesize_spoken_clip(
        "Backup provider handles synthesis cleanly when primary hits quota.",
        context="brief",
        provider=[_FailingTTS(), backup],
        storage=None,
    )
    assert clip is not None
    assert clip["provider"] == "stub-tts"
    assert backup.styles == [TTS_CONTEXT_STYLES["brief"]]

    # Held concurrency lock returns None without calling TTS
    tts_locked = _StubTTSProvider(0.25)
    text = "Concurrent request lock test payload for studio voice."
    # Compute expected lock key by inspecting clip_id after pre-locking via monkeypatch?
    # Simpler: set lock using exact deterministic formula.
    chunks = prepare_clip_segments(text)
    import hashlib

    joined = "\n\n".join(chunks)
    clip_id = hashlib.blake2s(
        f"v1:ask:stub-tts:Anchor:{joined}".encode("utf-8"),
        digest_size=8,
    ).hexdigest()
    cache.set(f"tts_clip_lock:{clip_id}", "1", timeout=60)
    original_wait = briefing_audio.TTS_CLIP_LOCK_WAIT_SEC
    original_poll = briefing_audio.TTS_CLIP_LOCK_POLL_SEC
    briefing_audio.TTS_CLIP_LOCK_WAIT_SEC = 0.3
    briefing_audio.TTS_CLIP_LOCK_POLL_SEC = 0.05
    try:
        # Held lock and nothing published -> None after the bounded wait, no TTS.
        assert synthesize_spoken_clip(text, context="ask", provider=tts_locked, storage=None) is None
        assert tts_locked.calls == []

        # Held lock but the in-flight request has published -> waiter gets the clip.
        cache.set(
            f"tts_clip_meta:{clip_id}",
            {"clip_id": clip_id, "url": "https://cdn.example/clip.mp3", "provider": "stub-tts"},
            timeout=60,
        )
        waited = synthesize_spoken_clip(text, context="ask", provider=tts_locked, storage=None)
        assert waited is not None
        assert waited["cached"] is True
        assert waited["url"] == "https://cdn.example/clip.mp3"
        assert tts_locked.calls == []
    finally:
        briefing_audio.TTS_CLIP_LOCK_WAIT_SEC = original_wait
        briefing_audio.TTS_CLIP_LOCK_POLL_SEC = original_poll
    cache.clear()


def test_synthesize_spoken_clip_splits_and_parallelizes_gemini_segments():
    """Longer verdicts split at sentence boundaries and synthesize concurrently, in order."""
    import threading
    import time as _time

    cache.clear()

    class _SlowGeminiStub(_StubTTSProvider):
        name = "gemini"

        def __init__(self):
            super().__init__(0.2)
            self.active = 0
            self.peak = 0
            self._lock = threading.Lock()

        def synthesize(self, text: str, *, voice=None, style=None) -> SynthesizedAudio:
            with self._lock:
                self.active += 1
                self.peak = max(self.peak, self.active)
            try:
                _time.sleep(0.15)
                return super().synthesize(text, voice=voice, style=style)
            finally:
                with self._lock:
                    self.active -= 1

    sentence = "Three independent newsrooms report the ministry confirmed the figures on Tuesday morning."
    short_tts = _SlowGeminiStub()
    short_clip = synthesize_spoken_clip(
        " ".join([sentence] * 6), context="verify", provider=short_tts, storage=None
    )
    assert short_clip is not None
    assert len(short_tts.calls) == 1  # a typical verdict is ONE provider request (quota-friendly)

    cache.clear()
    text = " ".join([sentence] * 30)  # ~2.7k chars -> a few large segments
    tts = _SlowGeminiStub()
    clip = synthesize_spoken_clip(text, context="verify", provider=tts, storage=None)
    assert clip is not None
    assert len(tts.calls) >= 2
    assert all(len(c) <= 1800 for c in tts.calls)
    assert tts.peak >= 2  # segments really ran concurrently
    assert set(tts.styles) == {TTS_CONTEXT_STYLES["verify"]}
    cache.clear()


def _streaming_wav(pcm: bytes, rate: int = 24000) -> bytes:
    import struct

    fmt = struct.pack("<HHIIHH", 1, 1, rate, rate * 2, 2, 16)
    # Streaming encoders write placeholder 0xFFFFFFFF sizes.
    return (
        b"RIFF" + struct.pack("<I", 0xFFFFFFFF) + b"WAVE"
        + b"fmt " + struct.pack("<I", len(fmt)) + fmt
        + b"data" + struct.pack("<I", 0xFFFFFFFF) + pcm
    )


def test_workers_ai_tts_provider_parses_streaming_wav(monkeypatch):
    import httpx

    from core.services.tts import WorkersAITTSProvider

    pcm = b"\x01\x00" * 2400  # 0.1s @ 24 kHz
    seen = {}

    def _fake_post(url, json=None, headers=None, timeout=None):
        seen.update(url=url, json=json, auth=headers.get("Authorization"), timeout=timeout)
        return httpx.Response(
            200,
            content=_streaming_wav(pcm),
            headers={"content-type": "audio/wav", "x-tts-model": "aura-2-en", "x-tts-voice": "orion"},
        )

    monkeypatch.setattr(httpx, "post", _fake_post)
    provider = WorkersAITTSProvider("https://audio.example.dev/", "tok", timeout_sec=5)
    out = provider.synthesize("  The claim   checks out.  ", style="ignored")
    assert seen["url"] == "https://audio.example.dev/tts"
    assert seen["json"] == {"text": "The claim checks out.", "speaker": "orion"}
    assert seen["auth"] == "Bearer tok"
    assert out.pcm_bytes == pcm and out.sample_rate == 24000
    assert (out.provider, out.model, out.voice) == ("workers_ai", "aura-2-en", "orion")
    assert round(out.duration_sec, 2) == 0.1


def test_workers_ai_tts_provider_raises_on_http_error(monkeypatch):
    import httpx
    import pytest

    from core.services.tts import TTSUnavailable, WorkersAITTSProvider

    monkeypatch.setattr(
        httpx, "post", lambda *a, **k: httpx.Response(502, json={"error": "tts_failed"})
    )
    with pytest.raises(TTSUnavailable):
        WorkersAITTSProvider("https://audio.example.dev", "tok").synthesize("Hello there.")


def test_interactive_tts_chain_leads_with_workers_ai(settings):
    from core.services.tts import get_interactive_tts_providers

    settings.TTS_PROVIDER = "auto"
    settings.GEMINI_API_KEY = "k"
    settings.AUDIO_STORAGE_URL = "https://audio.example.dev"
    settings.AUDIO_UPLOAD_TOKEN = "tok"
    names = [p.name for p in get_interactive_tts_providers()]
    assert names[0] == "workers_ai"
    assert "gemini" in names

    settings.AUDIO_UPLOAD_TOKEN = ""
    assert "workers_ai" not in [p.name for p in get_interactive_tts_providers()]

    settings.TTS_PROVIDER = "none"
    settings.AUDIO_UPLOAD_TOKEN = "tok"
    assert get_interactive_tts_providers() == []


def test_get_cached_tts_clip_bytes_strict_hex_validation():
    cache.clear()
    cache.set("tts_clip_bytes:0123456789abcdef", b"ID3fake-mp3-data", timeout=60)
    assert get_cached_tts_clip_bytes("0123456789abcdef") == b"ID3fake-mp3-data"
    for bad_id in (
        "",
        "0123456789abcde",
        "0123456789abcdef0",
        "0123456789ABCDEF",
        "../0123456789ab",
        "0123456789abcdef\n",
        "zzzzzzzzzzzzzzzz",
    ):
        assert get_cached_tts_clip_bytes(bad_id) is None
    cache.clear()


def test_tts_speak_and_clip_http_endpoints_and_story_audio_url_resolution(monkeypatch):
    cache.clear()
    client = Client()

    # 1) Validation: empty / too short / too long -> 400
    for bad_text in ("", "   ", "hi", "a" * 4001):
        resp = client.post(
            "/api/v1/tts/speak",
            data=json.dumps({"text": bad_text, "context": "ask"}),
            content_type="application/json",
        )
        assert resp.status_code == 400

    # 2) Valid request with ephemeral fallback resolves relative URL -> absolute URL and streams MP3
    tts = _StubTTSProvider(0.25)
    monkeypatch.setattr(briefing_audio, "get_tts_providers", lambda: [tts])
    monkeypatch.setattr(briefing_audio, "get_interactive_tts_providers", lambda: [tts])
    monkeypatch.setattr(briefing_audio, "get_audio_storage", lambda: None)

    resp = client.post(
        "/api/v1/tts/speak",
        data=json.dumps({
            "text": "The Wire Room confirms two independent newsrooms reported the agreement.",
            "context": "ask",
        }),
        content_type="application/json",
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["available"] is True
    assert body["url"].startswith("http://testserver/api/v1/tts/clip/")
    assert body["url"].endswith(".mp3")
    assert body["audio"]["url"] == body["url"]
    assert body["provider"] == "stub-tts"

    # Fetch the streamed MP3 bytes from /api/v1/tts/clip/{clip_id}.mp3
    clip_path = body["url"].removeprefix("http://testserver")
    mp3_resp = client.get(clip_path)
    assert mp3_resp.status_code == 200
    assert mp3_resp["Content-Type"] == "audio/mpeg"
    assert mp3_resp["Accept-Ranges"] == "bytes"
    assert mp3_resp["Cache-Control"] == "public, max-age=1800"
    assert len(mp3_resp.content) > 500

    # Byte-range request returns 206 Partial Content
    range_resp = client.get(clip_path, HTTP_RANGE="bytes=0-15")
    assert range_resp.status_code == 206
    assert len(range_resp.content) == 16
    assert range_resp["Content-Range"] == f"bytes 0-15/{len(mp3_resp.content)}"

    # Missing or invalid clip ID -> 404
    assert client.get("/api/v1/tts/clip/0000000000000000.mp3").status_code == 404
    assert client.get("/api/v1/tts/clip/INVALID_ID.mp3").status_code == 404

    # 3) No providers -> available: False cleanly
    monkeypatch.setattr(briefing_audio, "get_tts_providers", lambda: [])
    monkeypatch.setattr(briefing_audio, "get_interactive_tts_providers", lambda: [])
    unavail = client.post(
        "/api/v1/tts/speak",
        data=json.dumps({"text": "Another uncached verdict when TTS is offline.", "context": "verify"}),
        content_type="application/json",
    )
    assert unavail.status_code == 200
    assert unavail.json() == {"available": False, "audio": None}

    # 4) GET /api/v1/stories/{slug}/audio resolves relative ephemeral URL to absolute URI
    import api.api as api_mod

    fake_story = SimpleNamespace(
        id=99,
        slug="ephemeral-endpoint-story",
        title="Headline for ephemeral story",
        summary="Lead paragraph for ephemeral story audio test.",
        independent_count=2,
        original_reporting_count=2,
        ai_summary={},
    )
    monkeypatch.setattr(api_mod, "get_object_or_404", lambda _qs, slug: fake_story)
    monkeypatch.setattr(
        briefing_audio,
        "ensure_story_audio",
        lambda _story: {
            "url": "/api/v1/tts/clip/0123456789abcdef.mp3",
            "format": "audio/mpeg",
            "duration_sec": 4.2,
            "provider": "gemini",
            "voice": "Charon",
            "chapters": [],
        },
    )
    story_audio_resp = client.get("/api/v1/stories/ephemeral-endpoint-story/audio")
    assert story_audio_resp.status_code == 200
    story_audio_body = story_audio_resp.json()
    assert story_audio_body["available"] is True
    assert story_audio_body["audio"]["url"] == "http://testserver/api/v1/tts/clip/0123456789abcdef.mp3"
    cache.clear()

