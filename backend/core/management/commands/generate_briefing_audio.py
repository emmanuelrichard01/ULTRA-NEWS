"""
Synthesize broadcast-grade neural audio for the latest BriefingSnapshot and
upload it to Cloudflare R2 CDN.

Idempotent by default (skips if the current BriefingSnapshot already has
`audio.url`); pass `--force` to regenerate the audio for the current briefing.
"""
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Synthesize -16 LUFS broadcast MP3 + chapter timestamps for the current briefing."

    def add_arguments(self, parser):
        parser.add_argument(
            "--force",
            action="store_true",
            help="Regenerate and re-upload audio even if the latest briefing already has audio.",
        )

    def handle(self, *args, **options):
        from core.services.briefing import build_briefing
        from core.services.briefing_audio import ensure_briefing_audio

        briefing = build_briefing()
        if not briefing or not briefing.get("items"):
            self.stdout.write("No corroborated stories available for briefing audio.")
            return

        audio = ensure_briefing_audio(briefing, force=options["force"])
        if not audio:
            self.stdout.write(
                "Briefing audio skipped (configure GEMINI_API_KEY/kokoro-onnx and "
                "AUDIO_STORAGE_URL + AUDIO_UPLOAD_TOKEN to enable)."
            )
            return

        self.stdout.write(
            self.style.SUCCESS(
                f"Briefing audio ready: {audio['url']} "
                f"({audio['duration_sec']:.1f}s, {audio['size_bytes'] // 1024} KB, "
                f"{audio['provider']}/{audio['model']} voice={audio['voice']}, "
                f"{len(audio.get('chapters') or [])} chapters)"
            )
        )
