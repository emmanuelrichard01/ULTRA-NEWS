from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0024_backfill_v4_data"),
    ]

    operations = [
        migrations.CreateModel(
            name="AlertDelivery",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name="ID",
                    ),
                ),
                ("rule_name", models.CharField(db_index=True, max_length=100)),
                ("channel", models.CharField(max_length=32)),
                ("independent_count_at_send", models.PositiveIntegerField(default=1)),
                ("sent_at", models.DateTimeField(auto_now_add=True, db_index=True)),
                (
                    "story",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="alert_deliveries",
                        to="core.story",
                    ),
                ),
            ],
            options={
                "ordering": ["-sent_at"],
                "constraints": [
                    models.UniqueConstraint(
                        fields=("rule_name", "channel", "story"),
                        name="uniq_alert_rule_channel_story",
                    )
                ],
            },
        ),
    ]
