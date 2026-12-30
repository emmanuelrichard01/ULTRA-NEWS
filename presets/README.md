# Curated OPML 2.0 Domain Presets

Turn a self-hosted **ULTRA-NEWS** instance into a domain-specific corroborated intelligence engine in one command. Every feed URL in these packs is direct-from-publisher (unique `publisher_domain` per pack for accurate independent corroboration) and live-verified against `UltraNewsBot/3.0` (`HTTP 200` + valid parsed entries).

## Packs

| Preset | Feeds | Folders | Scope | Import Command |
| :--- | :---: | :---: | :--- | :--- |
| [`nigeria-macro-tech.opml`](nigeria-macro-tech.opml) | 12 | 4 | Nigerian national & policy desks, Nigerian business/macro, African tech & startups, and pan-African desks | `python manage.py import_opml ../presets/nigeria-macro-tech.opml` |
| [`ai-infra-research.opml`](ai-infra-research.opml) | 12 | 3 | Frontier AI labs, systems/infra engineering blogs, and AI/science reporting | `python manage.py import_opml ../presets/ai-infra-research.opml` |
| [`global-central-banks-primary.opml`](global-central-banks-primary.opml) | 14 | 4 | Tier-0 official primary sources: central banks, market regulators, governments, and international organizations | `python manage.py import_opml ../presets/global-central-banks-primary.opml --source-type primary` |
| [`global-geopolitics.opml`](global-geopolitics.opml) | 16 | 6 | High-corroboration international desks across Americas, Europe, Middle East, Asia, Africa, and Oceania | `python manage.py import_opml ../presets/global-geopolitics.opml` |

## Usage

From `backend/`:

```bash
# Preview what will be added without modifying the database
python manage.py import_opml ../presets/nigeria-macro-tech.opml --dry-run

# Import news desks (idempotent — existing URLs are skipped)
python manage.py import_opml ../presets/nigeria-macro-tech.opml
python manage.py import_opml ../presets/ai-infra-research.opml
python manage.py import_opml ../presets/global-geopolitics.opml

# Import official Tier-0 primary sources (enables primary_alignment verification)
python manage.py import_opml ../presets/global-central-banks-primary.opml --source-type primary

# Export your combined active registry back to OPML 2.0
python manage.py export_opml > my-wire-room.opml
```

## Contributing a Preset

- Format as strict **OPML 2.0** (`<opml version="2.0">`) with logical folder `<outline>` groups and leaf `<outline type="rss" text="..." title="..." xmlUrl="..." htmlUrl="..."/>` entries.
- Use **first-party publisher RSS/Atom URLs** (avoid multi-outlet aggregators/proxies that collapse `publisher_domain` and break independent corroboration counts).
- Verify every `xmlUrl` returns **HTTP 200** with `User-Agent: Mozilla/5.0 (compatible; UltraNewsBot/3.0; +https://github.com/emmanuelrichard01/ULTRA-NEWS)` and parses at least one fresh entry (`<= 30` days old) via `feedparser` or [`go/wirectl`](../go/wirectl/README.md) (`wirectl probe`).
- Verify clean parsing with `core.opml.parse_opml()` (zero skipped or duplicate entries). See [`CONTRIBUTING.md`](../CONTRIBUTING.md) and [`backend/core/source_registry.py`](../backend/core/source_registry.py) (103 built-in live feeds).
