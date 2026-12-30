"""
Stage-3 Batched LLM Event-Equivalence Adjudicator (V6 Clustering).

Consulted ONLY on the narrow ~3–5% uncertain band where Stage-1 hybrid recall
and Stage-2 deterministic + ONNX cross-encoder signals remain ambiguous (for
example, heavy cross-angle paraphrases or subtle sub-event vs. commentary splits).

Design principles:
  1. **Keyless-safe & opt-in:** Disabled by default (`CLUSTERING_LLM_JUDGE_ENABLED=0`)
     so the 512 MB API host and keyless self-hosters never make outbound calls.
  2. **Batched:** Packs up to 16 uncertain pairs into ONE structured JSON prompt,
     keeping inference latency low and cost to pennies per month.
  3. **Hard-capped:** Enforces `CLUSTERING_LLM_JUDGE_MAX_CALLS` per run (default 8
     batches = up to 128 uncertain pairs) with symmetric in-process memoization.
  4. **Two-level ontology output:** Returns BOTH `same_event: bool` AND
     `relation: "same_event" | "same_storyline" | "unrelated"`, feeding directly
     into Storyline saga assembly at zero extra inference cost.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
from dataclasses import dataclass

from django.conf import settings

logger = logging.getLogger(__name__)

MAX_PAIRS_PER_BATCH = 16

_SYSTEM_PROMPT = (
    "You are a senior wire-desk news editor resolving whether pairs of news "
    "articles report the EXACT SAME concrete atomic real-world event.\n"
    "Rules:\n"
    "1. `same_event: true` ONLY when BOTH items report the same specific incident, "
    "decision, official announcement, ruling, attack, accident, or study—even if "
    "the headline angle, casualty count update, or phrasing differs.\n"
    "2. `relation: \"same_storyline\"` (`same_event: false`) when both belong to "
    "the same broader crisis/saga or country, BUT report distinct sub-events, "
    "celebrity/social-media reactions, photo galleries, protests, opinion columns, "
    "or separate incidents (e.g., a truck crash vs a plane crash in the same country; "
    "a celebrity insulting a president over military strikes vs the strikes themselves; "
    "a UN Security Council meeting vs an expert drone assessment).\n"
    "3. `relation: \"unrelated\"` (`same_event: false`) when unrelated.\n"
    "4. Multi-topic daily recaps / morning briefings are NEVER `same_event: true`.\n"
    "Return ONLY valid JSON: {\"verdicts\": [{\"id\": 0, \"same_event\": bool, "
    "\"relation\": \"same_event\"|\"same_storyline\"|\"unrelated\", "
    "\"confidence\": 0.0-1.0, \"rationale\": \"<=12 words\"}]}"
)


@dataclass(frozen=True)
class EventJudgePair:
    pair_id: str
    title_a: str
    title_b: str
    excerpt_a: str = ""
    excerpt_b: str = ""


@dataclass(frozen=True)
class EventJudgeVerdict:
    same_event: bool
    relation: str  # "same_event" | "same_storyline" | "unrelated"
    confidence: float
    rationale: str = ""


# Process-level symmetric memoization & call budget tracker (resettable per run).
_pair_cache: dict[str, EventJudgeVerdict] = {}
_calls_used: int = 0


def reset_judge_budget() -> None:
    """Reset per-run call counter (call at start of run_pipeline / reconcile)."""
    global _calls_used
    _calls_used = 0


def clear_judge_cache() -> None:
    """Clear memoized pair verdicts (for tests)."""
    global _calls_used
    _pair_cache.clear()
    _calls_used = 0


def _cache_key(title_a: str, title_b: str) -> str:
    a = " ".join((title_a or "").lower().split())[:240]
    b = " ".join((title_b or "").lower().split())[:240]
    lo, hi = (a, b) if a <= b else (b, a)
    return hashlib.sha256(f"{lo}|||{hi}".encode("utf-8")).hexdigest()[:24]


def is_judge_enabled() -> bool:
    if not getattr(settings, "CLUSTERING_LLM_JUDGE_ENABLED", False):
        return False
    if getattr(settings, "GEMINI_API_KEY", ""):
        return True
    from core.services.llm import is_configured
    return is_configured()


def _call_llm_json(prompt: str, max_tokens: int = 1200) -> str | None:
    """
    Invoke Gemini Flash-Lite (preferred for ultra-cheap fast JSON batching)
    when GEMINI_API_KEY is available, else fall back to the configured
    `core.services.llm.get_provider()`.
    """
    gemini_key = getattr(settings, "GEMINI_API_KEY", "")
    if gemini_key:
        try:
            from core.services.llm import GeminiProvider

            model = getattr(settings, "CLUSTERING_LLM_JUDGE_MODEL", "gemini-3.5-flash-lite")
            provider = GeminiProvider(
                api_key=gemini_key,
                model=model,
                fallbacks=["gemini-3.1-flash-lite", "gemini-3.5-flash"],
                timeout_ms=20_000,
            )
            resp = provider.generate(
                prompt,
                max_tokens=max_tokens,
                system=_SYSTEM_PROMPT,
                json_mode=True,
            )
            return resp.text
        except Exception as e:
            logger.warning("Gemini event judge call failed: %s", e)

    try:
        from core.services.llm import get_provider

        provider = get_provider()
        if provider is None:
            return None
        resp = provider.generate(
            prompt,
            max_tokens=max_tokens,
            system=_SYSTEM_PROMPT,
            json_mode=True,
        )
        return resp.text
    except Exception as e:
        logger.warning("Fallback LLM event judge call failed: %s", e)
        return None


def _extract_json_object(raw: str) -> dict | None:
    if not raw:
        return None
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        data = json.loads(cleaned)
        return data if isinstance(data, dict) else None
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", cleaned, re.DOTALL)
        if not match:
            return None
        try:
            data = json.loads(match.group(0))
            return data if isinstance(data, dict) else None
        except json.JSONDecodeError:
            return None


def judge_event_pairs(
    pairs: list[EventJudgePair],
) -> dict[str, EventJudgeVerdict]:
    """
    Adjudicate a batch of uncertain `(title_a, title_b)` pairs.

    Returns `{pair.pair_id: EventJudgeVerdict}` for all resolved pairs.
    Pairs already cached return immediately without consuming API quota.
    Never raises into the caller: network/parse errors gracefully omit failed
    pairs so deterministic Stage-2 decisions remain authoritative.
    """
    global _calls_used

    if not pairs or not is_judge_enabled():
        return {}

    results: dict[str, EventJudgeVerdict] = {}
    uncached: list[EventJudgePair] = []

    for p in pairs:
        key = _cache_key(p.title_a, p.title_b)
        if key in _pair_cache:
            results[p.pair_id] = _pair_cache[key]
        else:
            uncached.append(p)

    if not uncached:
        return results

    max_calls = int(getattr(settings, "CLUSTERING_LLM_JUDGE_MAX_CALLS", 12))

    for start in range(0, len(uncached), MAX_PAIRS_PER_BATCH):
        if _calls_used >= max_calls:
            logger.info(
                "Event judge hit per-run call cap (%d); leaving %d pairs to Stage-2.",
                max_calls,
                len(uncached) - start,
            )
            break

        batch = uncached[start:start + MAX_PAIRS_PER_BATCH]
        lines = ["Evaluate each pair and return JSON {\"verdicts\": [...]}:"]
        for idx, item in enumerate(batch):
            ex_a = " ".join((item.excerpt_a or "").split())[:160]
            ex_b = " ".join((item.excerpt_b or "").split())[:160]
            lines.append(
                f"[{idx}] A: {item.title_a.strip()}"
                + (f" — {ex_a}" if ex_a else "")
                + f"\n    B: {item.title_b.strip()}"
                + (f" — {ex_b}" if ex_b else "")
            )

        _calls_used += 1
        raw = _call_llm_json("\n".join(lines), max_tokens=max(400, len(batch) * 90))
        parsed = _extract_json_object(raw or "")
        if not parsed or not isinstance(parsed.get("verdicts"), list):
            continue

        for entry in parsed["verdicts"]:
            if not isinstance(entry, dict):
                continue
            try:
                idx = int(entry.get("id"))
            except (TypeError, ValueError):
                continue
            if idx < 0 or idx >= len(batch):
                continue

            item = batch[idx]
            same_event = bool(entry.get("same_event", False))
            relation = str(entry.get("relation") or "").strip().lower()
            if relation not in ("same_event", "same_storyline", "unrelated"):
                relation = "same_event" if same_event else "unrelated"
            same_event = relation == "same_event"

            try:
                conf = max(0.0, min(1.0, float(entry.get("confidence", 0.75))))
            except (TypeError, ValueError):
                conf = 0.75

            verdict = EventJudgeVerdict(
                same_event=same_event,
                relation=relation,
                confidence=round(conf, 3),
                rationale=str(entry.get("rationale") or "")[:140],
            )
            _pair_cache[_cache_key(item.title_a, item.title_b)] = verdict
            results[item.pair_id] = verdict

    return results
