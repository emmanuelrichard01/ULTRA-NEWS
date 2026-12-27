"""
OPML 2.0 import and export for Bring-Your-Own-Feeds self-hosting.

Allows any analyst, journalist, or engineer to import their existing feed list
from Feedly, Inoreader, Miniflux, FreshRSS, or NetNewsWire directly into Ultra
News — turning the platform into a personal corroborated wire room without
editing Python source files.

Parses XML with `lxml.etree` using a hardened parser (`resolve_entities=False`,
`no_network=True`) so untrusted OPML files cannot trigger XXE or SSRF.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from urllib.parse import urlparse

from lxml import etree

from core.models import Source, derive_publisher_domain


@dataclass(frozen=True)
class OPMLFeed:
    name: str
    url: str
    folder: str = ""


def parse_opml(xml_bytes: bytes | str) -> list[OPMLFeed]:
    """
    Extract RSS/Atom feed entries from an OPML 1.0/2.0 document.

    Handles arbitrarily nested folder `<outline>` elements, deduplicates by
    URL, and rejects non-HTTP(S) schemes.
    """
    raw = xml_bytes.encode("utf-8") if isinstance(xml_bytes, str) else xml_bytes
    parser = etree.XMLParser(
        resolve_entities=False,
        no_network=True,
        dtd_validation=False,
        recover=False,
    )
    root = etree.fromstring(raw, parser=parser)
    body = root.find("body")
    if body is None:
        return []

    feeds: list[OPMLFeed] = []
    seen_urls: set[str] = set()

    def walk(node, folder: str = "") -> None:
        for outline in node.findall("outline"):
            xml_url = (outline.get("xmlUrl") or outline.get("xmlurl") or "").strip()
            title = (
                outline.get("title")
                or outline.get("text")
                or ""
            ).strip()
            if xml_url:
                parsed = urlparse(xml_url)
                if parsed.scheme in ("http", "https") and parsed.netloc and xml_url not in seen_urls:
                    seen_urls.add(xml_url)
                    name = title or derive_publisher_domain(xml_url) or parsed.netloc
                    feeds.append(OPMLFeed(name=name[:255], url=xml_url[:1000], folder=folder))
            else:
                next_folder = title or folder
                walk(outline, next_folder)

    walk(body)
    return feeds


def import_opml_feeds(
    feeds: list[OPMLFeed],
    *,
    source_type: str = Source.SourceType.NEWS,
    skip_deep_fetch: bool = False,
    dry_run: bool = False,
) -> dict:
    """
    Idempotently register parsed OPML feeds as active AUTO_PUBLISH Sources.

    Existing sources are left intact (never overwritten or deactivated) so
    importing a personal OPML file layers cleanly onto an existing registry.
    """
    existing_urls = set(
        Source.objects.filter(url__in=[f.url for f in feeds]).values_list("url", flat=True)
    )
    created: list[str] = []
    skipped: list[str] = []

    for feed in feeds:
        if feed.url in existing_urls:
            skipped.append(feed.name)
            continue
        if not dry_run:
            Source.objects.create(
                name=feed.name,
                url=feed.url,
                publisher_domain=derive_publisher_domain(feed.url),
                scraper_type="rss",
                source_type=source_type,
                trust_tier=Source.TrustTier.AUTO_PUBLISH,
                is_active=True,
                skip_deep_fetch=skip_deep_fetch,
            )
        created.append(feed.name)

    return {
        "total_in_opml": len(feeds),
        "created_count": len(created),
        "skipped_count": len(skipped),
        "created": created,
        "skipped": skipped,
        "dry_run": dry_run,
    }


def export_opml(sources=None, title: str = "Ultra News — Source Registry") -> str:
    """Serialise active Sources as an OPML 2.0 XML document grouped by source_type."""
    if sources is None:
        sources = Source.objects.filter(is_active=True).order_by("source_type", "name")

    opml = etree.Element("opml", version="2.0")
    head = etree.SubElement(opml, "head")
    etree.SubElement(head, "title").text = title
    etree.SubElement(head, "dateCreated").text = datetime.now(tz=timezone.utc).strftime(
        "%a, %d %b %Y %H:%M:%S GMT"
    )
    body = etree.SubElement(opml, "body")

    groups: dict[str, list] = {}
    for src in sources:
        label = "Primary Sources" if src.source_type == Source.SourceType.PRIMARY else "News Outlets"
        groups.setdefault(label, []).append(src)

    for folder_name, items in groups.items():
        folder = etree.SubElement(body, "outline", text=folder_name, title=folder_name)
        for src in items:
            etree.SubElement(
                folder,
                "outline",
                type="rss",
                text=src.name,
                title=src.name,
                xmlUrl=src.url,
            )

    return etree.tostring(
        opml,
        xml_declaration=True,
        encoding="UTF-8",
        pretty_print=True,
    ).decode("utf-8")
