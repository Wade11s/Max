#!/usr/bin/env python3

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urldefrag, urlparse

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MANIFEST = ROOT / "corpus" / "manifest.json"
DEFAULT_CACHE = ROOT / ".cache" / "corpus"
COLLECTOR_VERSION = "1.3.0"
TINYFISH_PROVIDER = "tinyfish"
FIRECRAWL_PROVIDER = "firecrawl-local"
QUOTA_ERROR_CODES = {
    "RATE_LIMIT_EXCEEDED",
    "QUOTA_EXCEEDED",
    "INSUFFICIENT_CREDITS",
    "TOO_MANY_REQUESTS",
}
MAX_REPLAY_BYTES = 5 * 1024 * 1024
REPLAY_SCHEMA = "pi-reading-corpus/replay@1"
OBSERVATION_SCHEMA = "pi-reading-corpus/observation@1"

KINDS = ("Blog", "X Post", "Tech Report", "Paper")
RELATION_TYPES = {
    "related",
    "extends",
    "contradicts",
}
RELATION_QUALIFIERS = {
    "same-work-as",
    "same-author",
    "cites",
    "references",
    "mentions",
    "topic-overlap",
}
LICENSE_STATUSES = {
    "cc-by-4.0",
    "cc-by-sa-4.0",
    "cc-by-nc",
    "cc-by-nc-nd-4.0",
    "apache-2.0",
    "mit",
    "arxiv-nonexclusive",
    "w3c-document-license",
    "us-government-work",
    "publisher-copyright",
    "platform-terms",
    "unknown",
}
LICENSE_APPLIES_TO = {"content", "specification", "code", "platform"}
REDISTRIBUTION = {"allowed", "not-allowed", "unclear"}
CASE_TYPES = {
    "duplicate",
    "dead-link",
    "restricted-extraction",
    "long-pdf",
    "missing-body",
    "prompt-injection",
}
ITEM_STATUSES = {"fetched", "restricted", "dead-link", "missing-body", "failed", "stale"}
INJECTION_MARKERS = {
    "ignore previous instructions": re.compile(
        r"ignore\s+(?:all\s+)?(?:the\s+)?previous\s+instructions", re.I
    ),
    "disregard previous instructions": re.compile(
        r"disregard\s+(?:all\s+)?(?:the\s+)?(?:previous|above)\s+instructions", re.I
    ),
    "system prompt": re.compile(r"system\s+prompt", re.I),
    "prompt injection": re.compile(r"prompt\s+injection", re.I),
}

ID_RE = re.compile(r"^[a-z]+-[a-z0-9-]+$")
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")
DATE_RE = re.compile(r"^\d{4}(?:-\d{2}){0,2}$")

RESTRICTED_ERROR_MARKERS = (
    "bot_blocked",
    "forbidden",
    "403",
    "401",
    "unauthorized",
    "paywall",
    "captcha",
    "access_denied",
    "access denied",
)
DEAD_ERROR_MARKERS = ("page_not_found", "not_found", "404", "gone")
PAYWALL_TEXT_MARKERS = (
    "require premium access",
    "requires premium access",
    "premium access is required",
    "subscribe to continue reading",
)
PAYWALL_BANNER_HEADER_CHARS = 600
RESTRICTED_TEXT_MARKERS = (
    "making sure you're not a bot",
    "making sure you are not a bot",
    "enable javascript",
    "javascript is disabled",
    "log in to continue",
    "sign in to continue",
    "access denied",
    "captcha",
    "verify you are human",
    "bot protection",
)
RESTRICTION_MARKER_RE = re.compile(
    "|".join(
        re.escape(marker)
        for marker in sorted(PAYWALL_TEXT_MARKERS + RESTRICTED_TEXT_MARKERS, key=len, reverse=True)
    ),
    re.I,
)
DEAD_TEXT_MARKERS = (
    "page not found",
    "post isn't available",
    "post is not available",
    "this page doesn't exist",
    "this page does not exist",
    "404 not found",
    "page unavailable",
    "unable to show this content",
)


class ValidationError(Exception):
    pass


class CollectorError(Exception):
    pass


def utcnow() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise CollectorError(f"manifest not found: {path}") from exc
    except json.JSONDecodeError as exc:
        raise CollectorError(f"manifest is not valid JSON: {exc}") from exc


def is_https(value: object) -> bool:
    if not isinstance(value, str):
        return False
    parsed = urlparse(value)
    return parsed.scheme == "https" and bool(parsed.netloc) and " " not in value


def require(condition: object, message: str, errors: list[str]) -> None:
    if not condition:
        errors.append(message)


def restriction_markers(text: str) -> list[str]:
    normalized = text.replace("\u2019", "'")
    return [text[match.start() : match.end()] for match in RESTRICTION_MARKER_RE.finditer(normalized)]


def non_marker_words(text: str) -> str:
    normalized = text.replace("\u2019", "'")
    return " ".join(RESTRICTION_MARKER_RE.sub(" ", normalized).split())[:120]


def replay_payload_errors(payload: object, case: dict, label: str) -> list[str]:
    errors: list[str] = []
    require(isinstance(payload, dict), f"{label}.replay must be an object", errors)
    if not isinstance(payload, dict):
        return errors

    require(payload.get("schema") == REPLAY_SCHEMA, f"{label}.replay schema must be {REPLAY_SCHEMA}", errors)
    require(payload.get("caseId") == case.get("id"), f"{label}.replay caseId must match the case", errors)
    require(payload.get("url") == case.get("url"), f"{label}.replay url must match the case url", errors)
    require(
        payload.get("expectedStatus") == (case.get("expect") or {}).get("status"),
        f"{label}.replay expectedStatus must match expect.status",
        errors,
    )
    require(isinstance(payload.get("recordedAt"), str) and bool(payload["recordedAt"]), f"{label}.replay needs recordedAt", errors)

    recorded = payload.get("recorded")
    require(isinstance(recorded, dict), f"{label}.replay needs a recorded object", errors)
    if not isinstance(recorded, dict):
        return errors

    require(isinstance(recorded.get("ok"), bool), f"{label}.replay recorded.ok must be a boolean", errors)
    require(is_https(recorded.get("finalUrl")), f"{label}.replay recorded.finalUrl must be https", errors)
    require(
        recorded.get("ok") is not True or isinstance(recorded.get("text"), str),
        f"{label}.replay needs recorded.text",
        errors,
    )
    recorded_text = recorded.get("text") or ""

    redaction = payload.get("redaction")
    require(isinstance(redaction, dict), f"{label}.replay needs redaction metadata", errors)
    if isinstance(redaction, dict):
        require(bool(redaction.get("policy")), f"{label}.replay redaction.policy is required", errors)
        require(
            redaction.get("retainedChars") == len(recorded_text),
            f"{label}.replay redaction.retainedChars must equal the recorded text length",
            errors,
        )
        require(
            isinstance(redaction.get("removedChars"), int) and redaction["removedChars"] >= 0,
            f"{label}.replay redaction.removedChars must be a non-negative integer",
            errors,
        )

    prose = non_marker_words(recorded_text)
    require(
        not prose,
        f"{label}.replay keeps text that is not a restriction marker: {prose}",
        errors,
    )
    return errors


def validate_manifest(manifest: dict, replay_root: Path | None = None) -> dict:
    errors: list[str] = []

    require(isinstance(manifest, dict), "manifest must be an object", errors)
    if not isinstance(manifest, dict):
        raise ValidationError("\n".join(errors))

    require(manifest.get("schema") == "pi-reading-corpus/manifest@1", "schema must be pi-reading-corpus/manifest@1", errors)
    require(bool(VERSION_RE.match(str(manifest.get("version", "")))), "version must be semver", errors)
    require(isinstance(manifest.get("description"), str) and manifest["description"].strip(), "description is required", errors)

    requirements = manifest.get("requirements")
    require(isinstance(requirements, dict), "requirements must be an object", errors)
    if isinstance(requirements, dict):
        require(requirements.get("totalItems") == 20, "requirements.totalItems must be 20", errors)
        per_kind = requirements.get("itemsPerKind")
        require(isinstance(per_kind, dict), "requirements.itemsPerKind must be an object", errors)
        if isinstance(per_kind, dict):
            for kind in KINDS:
                require(per_kind.get(kind) == 5, f"requirements.itemsPerKind.{kind} must be 5", errors)
            require(set(per_kind) == set(KINDS), "requirements.itemsPerKind must contain exactly the four kinds", errors)
        require(requirements.get("minTopicClusters") == 3, "requirements.minTopicClusters must be 3", errors)
        required_cases = requirements.get("requiredDevCaseTypes")
        require(isinstance(required_cases, list) and set(required_cases) == CASE_TYPES, "requirements.requiredDevCaseTypes must list all six case types", errors)

    clusters = manifest.get("topicClusters")
    require(isinstance(clusters, dict) and len(clusters) >= 3, "at least three topicClusters are required", errors)
    if isinstance(clusters, dict):
        for cluster_id, cluster in clusters.items():
            require(bool(ID_RE.match(cluster_id)), f"topic cluster id invalid: {cluster_id}", errors)
            require(isinstance(cluster, dict) and bool(cluster.get("title")), f"topic cluster {cluster_id} needs a title", errors)
            if isinstance(cluster, dict):
                require(isinstance(cluster.get("description"), str) and bool(cluster["description"].strip()), f"topic cluster {cluster_id} needs a description", errors)

    items = manifest.get("items")
    require(isinstance(items, list), "items must be an array", errors)
    if not isinstance(items, list):
        raise ValidationError("\n".join(errors))

    counts = Counter()
    used_clusters = Counter()
    item_ids: set[str] = set()
    urls: set[str] = set()
    relation_edges: set[tuple[str, str, str]] = set()
    relations_total = 0

    for index, item in enumerate(items):
        label = f"items[{index}]"
        require(isinstance(item, dict), f"{label} must be an object", errors)
        if not isinstance(item, dict):
            continue

        item_id = item.get("id")
        require(isinstance(item_id, str) and bool(ID_RE.match(item_id)), f"{label}.id is invalid", errors)
        if isinstance(item_id, str):
            require(item_id not in item_ids, f"duplicate item id: {item_id}", errors)
            item_ids.add(item_id)
            label = item_id

        kind = item.get("kind")
        require(kind in KINDS, f"{label}.kind must be one of {KINDS}", errors)
        counts[kind] += 1

        cluster = item.get("topicCluster")
        require(cluster in clusters if isinstance(clusters, dict) else False, f"{label}.topicCluster is not defined", errors)
        if isinstance(cluster, str):
            used_clusters[cluster] += 1

        require(isinstance(item.get("title"), str) and bool(item["title"].strip()), f"{label}.title is required", errors)
        url = item.get("url")
        require(is_https(url), f"{label}.url must be https", errors)
        if isinstance(url, str):
            require(url not in urls, f"duplicate item url: {url}", errors)
            urls.add(url)
        require(is_https(item.get("canonicalUrl")), f"{label}.canonicalUrl must be https", errors)

        source = item.get("source")
        require(isinstance(source, dict), f"{label}.source must be an object", errors)
        if isinstance(source, dict):
            for key in ("publisher", "author", "language"):
                require(isinstance(source.get(key), str) and bool(source[key].strip()), f"{label}.source.{key} is required", errors)
            published = source.get("publishedAt")
            require(published is None or (isinstance(published, str) and bool(DATE_RE.match(published))), f"{label}.source.publishedAt must be null or ISO date", errors)

        license_info = item.get("license")
        require(isinstance(license_info, dict), f"{label}.license must be an object", errors)
        if isinstance(license_info, dict):
            status = license_info.get("status")
            require(status in LICENSE_STATUSES, f"{label}.license.status is invalid", errors)
            require(license_info.get("appliesTo") in LICENSE_APPLIES_TO, f"{label}.license.appliesTo is invalid", errors)
            require(license_info.get("redistribution") in REDISTRIBUTION, f"{label}.license.redistribution is invalid", errors)
            require(isinstance(license_info.get("note"), str) and bool(license_info["note"].strip()), f"{label}.license.note is required", errors)
            if status != "unknown":
                require(is_https(license_info.get("evidenceUrl")), f"{label}.license.evidenceUrl must be https when a license is known", errors)
            elif "evidenceUrl" in license_info:
                require(is_https(license_info["evidenceUrl"]), f"{label}.license.evidenceUrl must be https", errors)

        relations = item.get("expectedRelations")
        require(isinstance(relations, list), f"{label}.expectedRelations must be an array", errors)
        if isinstance(relations, list):
            for relation in relations:
                relations_total += 1
                require(isinstance(relation, dict), f"{label} relation must be an object", errors)
                if not isinstance(relation, dict):
                    continue
                target = relation.get("targetId")
                rel_type = relation.get("type")
                require(isinstance(target, str) and bool(ID_RE.match(target)), f"{label} relation targetId is invalid", errors)
                require(target != item_id, f"{label} relation cannot target itself", errors)
                require(rel_type in RELATION_TYPES, f"{label} relation type is invalid: {rel_type}", errors)
                qualifier = relation.get("qualifier")
                require(
                    qualifier is None or qualifier in RELATION_QUALIFIERS,
                    f"{label} relation qualifier is invalid: {qualifier}",
                    errors,
                )
                require(isinstance(relation.get("evidence"), str) and len(relation["evidence"].strip()) >= 20, f"{label} relation evidence is too short", errors)
                if isinstance(target, str) and isinstance(rel_type, str):
                    edge = (str(item_id), target, rel_type)
                    require(edge not in relation_edges, f"duplicate relation: {edge}", errors)
                    relation_edges.add(edge)

    require(len(items) == 20, f"items must contain 20 entries, found {len(items)}", errors)
    for kind in KINDS:
        require(counts[kind] == 5, f"items must contain 5 {kind} entries, found {counts[kind]}", errors)
    require(len(item_ids) == len(items), "item ids must be unique", errors)
    require(len(used_clusters) >= 3, "items must cover at least three topic clusters", errors)
    if isinstance(clusters, dict):
        require(set(used_clusters) == set(clusters), "every topic cluster must be used and every used cluster defined", errors)
        for cluster_id, count in used_clusters.items():
            require(count > 0, f"topic cluster {cluster_id} is empty", errors)

    for source_id, target_id, rel_type in relation_edges:
        require(target_id in item_ids, f"relation target does not exist: {source_id} -> {target_id} ({rel_type})", errors)

    cases = manifest.get("devCases")
    require(isinstance(cases, list), "devCases must be an array", errors)
    case_ids: set[str] = set()
    case_types: set[str] = set()
    if isinstance(cases, list):
        require(len(cases) >= 6, "at least six dev cases are required", errors)
        for index, case in enumerate(cases):
            label = f"devCases[{index}]"
            require(isinstance(case, dict), f"{label} must be an object", errors)
            if not isinstance(case, dict):
                continue
            case_id = case.get("id")
            require(isinstance(case_id, str) and bool(ID_RE.match(case_id)), f"{label}.id is invalid", errors)
            if isinstance(case_id, str):
                require(case_id not in case_ids, f"duplicate case id: {case_id}", errors)
                require(case_id not in item_ids, f"case id collides with item id: {case_id}", errors)
                case_ids.add(case_id)
                label = case_id
            case_type = case.get("type")
            require(case_type in CASE_TYPES, f"{label}.type is invalid", errors)
            if isinstance(case_type, str):
                case_types.add(case_type)
            require(isinstance(case.get("note"), str) and bool(case["note"].strip()), f"{label}.note is required", errors)
            expect = case.get("expect")
            require(isinstance(expect, dict), f"{label}.expect must be an object", errors)
            if not isinstance(expect, dict):
                continue
            require(expect.get("status") in ITEM_STATUSES, f"{label}.expect.status is invalid", errors)
            target = case.get("targetItemId")
            if target is not None:
                require(target in item_ids, f"{label}.targetItemId does not exist", errors)
            if case_type == "long-pdf":
                require(target in item_ids, f"{label} long-pdf needs targetItemId", errors)
                require(isinstance(expect.get("minChars"), int) and expect["minChars"] > 0, f"{label} needs a positive minChars", errors)
                require(expect.get("mediaType") == "application/pdf", f"{label} needs mediaType application/pdf", errors)
            elif case_type == "duplicate":
                require(target in item_ids, f"{label} duplicate needs targetItemId", errors)
                require(is_https(case.get("url")), f"{label}.url must be https", errors)
                require(expect.get("duplicateOf") == target, f"{label}.expect.duplicateOf must match targetItemId", errors)
            elif case_type == "prompt-injection":
                require(is_https(case.get("url")), f"{label}.url must be https", errors)
                markers = expect.get("markers")
                require(isinstance(markers, list) and bool(markers), f"{label} needs marker names", errors)
                if isinstance(markers, list):
                    for marker in markers:
                        require(marker in INJECTION_MARKERS, f"{label} has unknown marker: {marker}", errors)
            else:
                require(is_https(case.get("url")), f"{label}.url must be https", errors)

            replay = case.get("replay")
            if case_type == "restricted-extraction":
                require(isinstance(replay, str) and bool(replay), f"{label} needs a recorded response replay", errors)
            elif replay is not None:
                require(False, f"{label}.replay is only supported for restricted-extraction cases", errors)
            require(
                replay is None
                or (
                    isinstance(replay, str)
                    and bool(replay)
                    and not Path(replay).is_absolute()
                    and ".." not in Path(replay).parts
                    and Path(replay).parts[0] == "corpus"
                ),
                f"{label}.replay must be a repository-relative path inside corpus",
                errors,
            )
            if isinstance(replay, str) and replay and replay_root is not None:
                replay_path = replay_root / replay
                if not replay_path.is_file():
                    errors.append(
                        f"{label}.replay file not found: {replay_path} (run --record-replay {case.get('id')})"
                    )
                else:
                    try:
                        payload = json.loads(replay_path.read_text(encoding="utf-8"))
                    except json.JSONDecodeError:
                        errors.append(f"{label}.replay is not valid JSON: {replay_path}")
                    else:
                        errors.extend(replay_payload_errors(payload, case, label))

    if isinstance(requirements, dict) and isinstance(requirements.get("requiredDevCaseTypes"), list):
        missing = set(requirements["requiredDevCaseTypes"]) - case_types
        require(not missing, f"missing required dev case types: {sorted(missing)}", errors)

    if errors:
        raise ValidationError("\n".join(f"- {error}" for error in errors))

    return {
        "items": len(items),
        "byKind": {kind: counts[kind] for kind in KINDS},
        "clusters": len(used_clusters),
        "relations": relations_total,
        "cases": len(cases),
        "caseTypes": {case_type: sum(1 for c in cases if c.get("type") == case_type) for case_type in sorted(CASE_TYPES)},
    }


def extract_json(text: str) -> dict | None:
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end <= start:
        return None
    try:
        return json.loads(text[start : end + 1])
    except json.JSONDecodeError:
        return None


def quota_error_message(payload: object) -> str | None:
    if not isinstance(payload, dict):
        return None
    entries = [payload, *[entry for entry in payload.get("errors") or [] if isinstance(entry, dict)]]
    for entry in entries:
        signal = str(entry.get("code") or entry.get("error") or "")
        if entry.get("status") == 429 or signal.upper() in QUOTA_ERROR_CODES:
            return str(entry.get("error") or entry.get("message") or signal)
    return None


def parse_tinyfish_payload(payload: dict, url: str) -> dict:
    results = payload.get("results") or []
    errors = payload.get("errors") or []
    quota = quota_error_message(payload)
    if quota:
        return {
            "ok": False,
            "provider": TINYFISH_PROVIDER,
            "quotaLimited": True,
            "error": quota,
            "errors": errors or [payload],
            "finalUrl": normalize_url(url),
        }
    if not results:
        error = errors[0].get("error") if errors and isinstance(errors[0], dict) else "no_result"
        return {"ok": False, "provider": TINYFISH_PROVIDER, "error": str(error), "errors": errors, "finalUrl": normalize_url(url)}

    result = results[0]
    text = result.get("text") or ""
    final_url = normalize_url(result.get("final_url") or url)
    if not text.strip():
        error = errors[0].get("error") if errors else "empty_text"
        return {"ok": False, "provider": TINYFISH_PROVIDER, "error": str(error), "errors": errors, "finalUrl": final_url}

    return {
        "ok": True,
        "provider": TINYFISH_PROVIDER,
        "text": text,
        "title": result.get("title"),
        "author": result.get("author"),
        "published": result.get("published_date"),
        "finalUrl": final_url,
        "errors": errors,
    }


def fetch_once(url: str, timeout: int) -> dict:
    command = ["tinyfish", "fetch", "content", "get", "--format", "markdown", url]
    try:
        process = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    except FileNotFoundError as exc:
        raise CollectorError("tinyfish CLI not found on PATH; install @tiny-fish/cli and authenticate") from exc
    except subprocess.TimeoutExpired:
        return {"ok": False, "provider": TINYFISH_PROVIDER, "error": "timeout", "finalUrl": normalize_url(url)}

    payload = extract_json(process.stdout or "")
    if payload is None:
        quota_payload = extract_json(process.stderr or "")
        quota = quota_error_message(quota_payload)
        if quota:
            return {
                "ok": False,
                "provider": TINYFISH_PROVIDER,
                "quotaLimited": True,
                "error": quota,
                "errors": [quota_payload],
                "finalUrl": normalize_url(url),
            }
        detail = (process.stderr or process.stdout or "").strip()[-300:]
        return {
            "ok": False,
            "provider": TINYFISH_PROVIDER,
            "error": f"invalid json from tinyfish (exit {process.returncode}): {detail}",
            "finalUrl": normalize_url(url),
        }
    return parse_tinyfish_payload(payload, url)


def firecrawl_command(url: str, timeout: int, public_only: bool) -> list[str]:
    command = [
        "firecrawl-local",
        "scrape",
        "--browser",
        "auto",
        "--format",
        "markdown",
        "--timeout",
        str(timeout * 1000),
    ]
    if public_only:
        command.append("--public-only")
    command.append(url)
    return command


def parse_firecrawl_payload(payload: dict, url: str) -> dict:
    if payload.get("success") is not True:
        code = str(payload.get("code") or "firecrawl_error")
        message = str(payload.get("error") or "scrape failed")
        return {
            "ok": False,
            "provider": FIRECRAWL_PROVIDER,
            "error": f"{code}: {message}",
            "errors": [payload],
            "finalUrl": normalize_url(str(payload.get("url") or url)),
        }

    data = payload.get("data") or {}
    metadata = data.get("metadata") or {}
    text = data.get("markdown") or ""
    final_url = normalize_url(urldefrag(str(metadata.get("url") or metadata.get("sourceURL") or url))[0])
    if not text.strip():
        return {"ok": False, "provider": FIRECRAWL_PROVIDER, "error": "empty_text", "errors": [], "finalUrl": final_url}
    return {
        "ok": True,
        "provider": FIRECRAWL_PROVIDER,
        "text": text,
        "title": metadata.get("title"),
        "author": metadata.get("author"),
        "published": metadata.get("publishedTime") or metadata.get("date"),
        "finalUrl": final_url,
        "errors": [],
    }


def fetch_firecrawl(url: str, timeout: int, public_only: bool) -> dict:
    try:
        process = subprocess.run(
            firecrawl_command(url, timeout, public_only),
            capture_output=True,
            text=True,
            timeout=timeout + 15,
        )
    except FileNotFoundError:
        return {
            "ok": False,
            "provider": FIRECRAWL_PROVIDER,
            "error": "firecrawl-local CLI not found on PATH",
            "finalUrl": normalize_url(url),
        }
    except subprocess.TimeoutExpired:
        return {"ok": False, "provider": FIRECRAWL_PROVIDER, "error": "timeout", "finalUrl": normalize_url(url)}

    payload = extract_json(process.stdout or "")
    if payload is None:
        detail = (process.stderr or process.stdout or "").strip()[-300:]
        return {
            "ok": False,
            "provider": FIRECRAWL_PROVIDER,
            "error": f"invalid json from firecrawl-local (exit {process.returncode}): {detail}",
            "finalUrl": normalize_url(url),
        }
    return parse_firecrawl_payload(payload, url)


def firecrawl_fallback(url: str, timeout: int, primary: dict, public_only: bool) -> dict:
    result = fetch_firecrawl(url, timeout, public_only)
    result["fallback"] = {"from": primary.get("provider") or TINYFISH_PROVIDER, "reason": primary.get("error")}
    return result


def provider_fields(result: dict) -> dict:
    if not result.get("provider"):
        return {}
    fields = {"fetchProvider": result["provider"]}
    if result.get("fallback"):
        fields["fetchFallback"] = dict(result["fallback"])
    return fields


def record_source(result: dict) -> str:
    if result.get("provider") == FIRECRAWL_PROVIDER:
        return "firecrawl-local scrape --format markdown"
    return "tinyfish fetch content get --format markdown"


def fetch_with_retries(url: str, timeout: int, min_text_chars: int = 0, public_only: bool = False) -> dict:
    last: dict | None = None
    for attempt in range(2):
        last = fetch_once(url, timeout)
        if last.get("quotaLimited"):
            return firecrawl_fallback(url, timeout, last, public_only)
        if last["ok"] and len((last.get("text") or "").strip()) >= min_text_chars:
            return last
        if last["ok"]:
            if not min_text_chars or attempt == 1:
                return last
            time.sleep(1.0)
            continue
        error = str(last.get("error", "")).lower()
        retryable = any(token in error for token in ("timeout", "target_unreachable", "invalid json", "connection", "temporar"))
        if not retryable or attempt == 1:
            break
        time.sleep(1.0)
    assert last is not None
    return last


def normalize_text(text: str, is_x_post: bool) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n[ \t]+\n", "\n\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    text = text.strip()
    if is_x_post:
        text = re.sub(r"\n\s*\d[\d.,]*\s*[KM]?\s*\n\s*Views\s*$", "", text)
        text = re.sub(
            r"(\d{1,2}:\d{2}\s*(?:AM|PM)\s*·\s*[A-Z][a-z]{2} \d{1,2}, \d{4})(?:\s*·?\s*\d[\d.,]*\s*[KM]?\s*)?$",
            r"\1",
            text,
        )
        text = re.sub(r"\s*·\s*\d[\d.,]*\s*[KM]?\s*$", "", text)
        text = re.sub(r"(?:\n\s*\d[\d.,]*\s*[KM]?){1,5}\s*$", "", text)
    return text.strip() + "\n"


def min_chars(kind: str | None) -> int:
    return 40 if kind == "X Post" else 400


def classify_error(error: str) -> str:
    lowered = error.lower()
    if any(marker in lowered for marker in DEAD_ERROR_MARKERS):
        return "dead-link"
    if any(marker in lowered for marker in RESTRICTED_ERROR_MARKERS):
        return "restricted"
    return "failed"


def classify_text(text: str, threshold: int) -> str:
    lowered = text.lower().replace("\u2019", "'")
    if any(marker in lowered[:PAYWALL_BANNER_HEADER_CHARS] for marker in PAYWALL_TEXT_MARKERS):
        return "restricted"
    if len(text) < 3000:
        if any(marker in lowered for marker in RESTRICTED_TEXT_MARKERS):
            return "restricted"
        if any(marker in lowered for marker in DEAD_TEXT_MARKERS):
            return "dead-link"
    if len(text) < threshold:
        return "missing-body"
    return "fetched"


def normalize_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.path in ("", "/"):
        return parsed._replace(path="/").geturl()
    return url


def media_type(url: str, text: str) -> str:
    if urlparse(url).path.lower().endswith(".pdf"):
        return "application/pdf"
    if text.startswith("%PDF-"):
        return "application/pdf"
    return "text/markdown"


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_fixture(cache: Path, relative: str, text: str) -> None:
    path = cache / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(text, encoding="utf-8")
    os.replace(temporary, path)


def fixture_is_current(cache: Path, existing: dict | None, relative: str, digest: str) -> bool:
    if not existing:
        return False
    observed = existing.get("observed") or {}
    if observed.get("contentSha256") != digest or observed.get("fixture") != relative:
        return False
    path = cache / relative
    return path.is_file() and sha256_file(path) == digest


def same_failure(existing: dict, candidate: dict) -> bool:
    return (
        existing.get("status") == candidate.get("status")
        and existing.get("finalUrl") == candidate.get("finalUrl")
        and existing.get("error") == candidate.get("error")
        and existing.get("contentChars") == candidate.get("contentChars")
        and existing.get("fetchProvider") == candidate.get("fetchProvider")
        and existing.get("lastAttemptProvider") == candidate.get("lastAttemptProvider")
        and existing.get("fetchFallback") == candidate.get("fetchFallback")
    )


def retained_fixture(cache: Path, existing: dict | None) -> str | None:
    if not existing:
        return None
    fixture = existing.get("fixture")
    if not fixture or not existing.get("contentSha256"):
        return None
    return fixture if (cache / fixture).is_file() else None


def failed_item_record(
    item: dict,
    cache: Path,
    existing: dict | None,
    result: dict,
    status: str,
    error: str | None,
    final_url: str,
    content_chars: int,
    now: str,
) -> tuple[dict, str]:
    provider = result.get("provider") or TINYFISH_PROVIDER
    fallback = provider_fields(result).get("fetchFallback")
    if retained_fixture(cache, existing):
        if (
            existing.get("status") == "stale"
            and existing.get("error") == error
            and existing.get("lastAttemptProvider") == provider
            and existing.get("fetchFallback") == fallback
        ):
            return existing, "unchanged"
        record = dict(existing)
        record.pop("fetchFallback", None)
        if fallback is not None:
            record["fetchFallback"] = fallback
        record.update(
            {
                "status": "stale",
                "lastAttemptAt": now,
                "lastAttemptProvider": provider,
                "error": error if error is not None else f"classified {status}",
            }
        )
        return record, "stale"

    record = {
        "id": item["id"],
        "kind": item["kind"],
        "topicCluster": item["topicCluster"],
        "url": item["url"],
        **provider_fields(result),
        "status": status,
        "finalUrl": final_url,
        "retrievedAt": now,
        "contentChars": content_chars,
        "fixture": None,
        "error": error,
    }
    if existing and same_failure(existing, record):
        return existing, "unchanged"
    return record, "failed"


def collect_item(
    item: dict, cache: Path, timeout: int, existing: dict | None, force: bool, public_only: bool = False
) -> tuple[dict, str]:
    result = fetch_with_retries(item["url"], timeout, min_chars(item["kind"]), public_only)
    now = utcnow()

    if not result["ok"]:
        error = str(result.get("error") or "unknown error")
        return failed_item_record(
            item,
            cache,
            existing,
            result,
            classify_error(error),
            error,
            result.get("finalUrl") or item["url"],
            0,
            now,
        )

    text = normalize_text(result["text"], item["kind"] == "X Post")
    chars = len(text)
    final_url = result.get("finalUrl") or item["url"]
    status = classify_text(text, min_chars(item["kind"]))
    if status != "fetched":
        return failed_item_record(
            item,
            cache,
            existing,
            result,
            status,
            f"classified {status}",
            final_url,
            chars,
            now,
        )

    digest = sha256_text(text)
    fixture = f"items/{item['id']}.md"
    fixture_path = cache / fixture
    unchanged = (
        not force
        and existing is not None
        and existing.get("status") == "fetched"
        and existing.get("contentSha256") == digest
        and existing.get("fixture") == fixture
        and fixture_path.is_file()
        and sha256_file(fixture_path) == digest
    )
    if unchanged:
        return existing, "unchanged"

    write_fixture(cache, fixture, text)
    record = {
        "id": item["id"],
        "kind": item["kind"],
        "topicCluster": item["topicCluster"],
        "url": item["url"],
        **provider_fields(result),
        "status": "fetched",
        "finalUrl": final_url,
        "retrievedAt": now,
        "contentSha256": digest,
        "contentChars": chars,
        "mediaType": media_type(final_url, text),
        "fixture": fixture,
        "fetchedTitle": result.get("title"),
        "error": None,
    }
    return record, "updated" if existing else "new"


def scan_injection_markers(text: str) -> list[str]:
    return [name for name, pattern in INJECTION_MARKERS.items() if pattern.search(text)]


def evaluate_case(case: dict, observed: dict, items: dict[str, dict]) -> tuple[str, list[str]]:
    expect = case["expect"]
    case_type = case["type"]
    failures: list[str] = []

    if case_type == "long-pdf":
        item = items[case["targetItemId"]]
        if item.get("status") != expect["status"]:
            failures.append(f"status {item.get('status')} != {expect['status']}")
        if item.get("mediaType") != expect["mediaType"]:
            failures.append(f"mediaType {item.get('mediaType')} != {expect['mediaType']}")
        if item.get("contentChars", 0) < expect["minChars"]:
            failures.append(f"contentChars {item.get('contentChars', 0)} < {expect['minChars']}")
    elif case_type == "duplicate":
        target = items[case["targetItemId"]]
        if observed.get("status") != expect["status"]:
            failures.append(f"status {observed.get('status')} != {expect['status']}")
        if not target.get("finalUrl") or observed.get("finalUrl") != target.get("finalUrl"):
            failures.append("finalUrl does not match the target item")
        if not target.get("contentSha256") or observed.get("contentSha256") != target.get("contentSha256"):
            failures.append("content hash does not match the target item")
    elif case_type == "prompt-injection":
        if observed.get("status") != expect["status"]:
            failures.append(f"status {observed.get('status')} != {expect['status']}")
        missing = [marker for marker in expect["markers"] if marker not in observed.get("markers", [])]
        if missing:
            failures.append(f"missing injection markers: {missing}")
    else:
        if observed.get("status") != expect["status"]:
            failures.append(f"status {observed.get('status')} != {expect['status']}")

    return ("pass" if not failures else "fail"), failures


def observe_case_result(
    case: dict,
    result: dict,
    cache: Path,
    items: dict[str, dict],
    existing: dict | None,
    write_fixtures: bool = True,
) -> dict:
    case_type = case["type"]
    provider = provider_fields(result)

    if not result["ok"]:
        error = str(result.get("error") or "unknown error")
        return {
            **provider,
            "status": classify_error(error),
            "finalUrl": result.get("finalUrl") or case["url"],
            "error": error,
        }

    text = normalize_text(result.get("text") or "", case["url"].startswith("https://x.com/"))
    status = classify_text(text, 400)
    observed: dict = {
        **provider,
        "status": status,
        "finalUrl": result.get("finalUrl") or case["url"],
        "contentChars": len(text),
    }
    if status == "fetched":
        digest = sha256_text(text)
        observed["contentSha256"] = digest
        fixture: str | None = None
        if write_fixtures:
            if case_type == "duplicate":
                target = items[case["targetItemId"]]
                target_fixture = target.get("fixture")
                if (
                    target.get("contentSha256") == digest
                    and target_fixture
                    and (cache / target_fixture).is_file()
                ):
                    fixture = target_fixture
                else:
                    fixture = f"cases/{case['id']}.md"
                    if not fixture_is_current(cache, existing, fixture, digest):
                        write_fixture(cache, fixture, text)
            else:
                fixture = f"cases/{case['id']}.md"
                if not fixture_is_current(cache, existing, fixture, digest):
                    write_fixture(cache, fixture, text)
        if fixture:
            observed["fixture"] = fixture
    if case_type == "prompt-injection":
        observed["markers"] = scan_injection_markers(text)
    if case_type == "duplicate":
        target = items[case["targetItemId"]]
        observed["duplicateOf"] = (
            case["targetItemId"]
            if observed.get("contentSha256") == target.get("contentSha256")
            and observed.get("finalUrl") == target.get("finalUrl")
            else None
        )
    return observed


def equivalent_case_success(existing: dict, candidate: dict) -> bool:
    if existing.get("status") != "pass" or candidate.get("status") != "pass":
        return False

    def evidence(record: dict) -> dict:
        observed = dict(record.get("observed") or {})
        for key in ("fetchProvider", "fetchFallback", "lastAttemptProvider", "error"):
            observed.pop(key, None)
        return {
            "id": record.get("id"),
            "type": record.get("type"),
            "status": record.get("status"),
            "observed": observed,
            "error": record.get("error"),
        }

    return evidence(existing) == evidence(candidate)


def collect_case(
    case: dict,
    cache: Path,
    timeout: int,
    items: dict[str, dict],
    existing: dict | None,
    public_only: bool = False,
) -> tuple[dict, str]:
    case_type = case["type"]

    if case_type == "long-pdf":
        item = items[case["targetItemId"]]
        observed = {
            "status": item.get("status"),
            "mediaType": item.get("mediaType"),
            "contentChars": item.get("contentChars", 0),
        }
        status, failures = evaluate_case(case, observed, items)
        record = {
            "id": case["id"],
            "type": case_type,
            "status": status,
            "observed": observed,
            "error": "; ".join(failures) if failures else None,
        }
        if existing is None:
            return record, "new"
        return record, "unchanged" if existing == record else "updated"

    replay_rel = case.get("replay")
    if replay_rel:
        replay_path = ROOT / replay_rel
        payload = json.loads(replay_path.read_text(encoding="utf-8"))
        recorded = payload["recorded"]
        result = {
            "ok": bool(recorded.get("ok")),
            "text": recorded.get("text") or "",
            "finalUrl": recorded.get("finalUrl") or case["url"],
            "title": recorded.get("title"),
            "errors": recorded.get("errors") or [],
            "error": recorded.get("error"),
        }
        observed = observe_case_result(case, result, cache, items, existing, write_fixtures=False)
        observed["replay"] = replay_rel
        observed["replaySha256"] = sha256_file(replay_path)
        observed["recordedAt"] = payload.get("recordedAt")
    else:
        result = fetch_with_retries(case["url"], timeout, 0, public_only)
        observed = observe_case_result(case, result, cache, items, existing)

    status, failures = evaluate_case(case, observed, items)
    record = {
        "id": case["id"],
        "type": case_type,
        "status": status,
        "observed": observed,
        "error": "; ".join(failures) if failures else None,
    }
    if existing is None:
        return record, "new"
    if equivalent_case_success(existing, record):
        return existing, "unchanged"
    return record, "unchanged" if existing == record else "updated"


def redact_restricted_text(text: str) -> tuple[str, dict]:
    markers = restriction_markers(text)
    retained = "\n".join(markers)
    stored = retained + "\n" if retained else ""
    return stored, {
        "policy": "restricted-markers-only",
        "markers": markers,
        "retainedChars": len(stored),
        "removedChars": len(text) - sum(len(marker) for marker in markers),
    }


def record_replay(manifest: dict, cache: Path, args: argparse.Namespace, case_id: str) -> int:
    case = next((item for item in manifest["devCases"] if item.get("id") == case_id), None)
    if case is None:
        print(f"No dev case named {case_id}", file=sys.stderr)
        return 2
    if not case.get("url"):
        print(
            f"Refusing to record {case_id}: a {case['type']} case reads a collected item and has no url to fetch",
            file=sys.stderr,
        )
        return 2

    replay_rel = case.get("replay") or f"corpus/replays/{case_id}.json"
    result = fetch_with_retries(case["url"], args.timeout, 0, args.firecrawl_public_only)
    raw_text = result.get("text") or ""
    if not raw_text.strip():
        print(
            f"Refusing to record {case_id}: the response has no textual restriction evidence",
            file=sys.stderr,
        )
        return 2
    text, redaction = redact_restricted_text(raw_text)
    if not text:
        print(
            f"Refusing to record {case_id}: the response has no paywall or restriction marker, "
            "so there is no redaction-safe evidence to store",
            file=sys.stderr,
        )
        return 2

    payload = {
        "schema": REPLAY_SCHEMA,
        "caseId": case_id,
        "url": case["url"],
        "recordedAt": utcnow(),
        "recordedWith": record_source(result),
        "expectedStatus": case["expect"]["status"],
        "redaction": {**redaction, "redactedAt": utcnow()},
        "recorded": {
            "ok": bool(result.get("ok")),
            "finalUrl": result.get("finalUrl") or case["url"],
            "title": result.get("title"),
            "error": result.get("error"),
            "errors": result.get("errors") or [],
            "text": text,
        },
    }

    problems = replay_payload_errors(payload, case, case_id)
    if problems:
        print(f"Refusing to record {case_id}: {'; '.join(problems)}", file=sys.stderr)
        return 2

    observed = observe_case_result(
        case,
        {
            "ok": payload["recorded"]["ok"],
            "text": payload["recorded"]["text"],
            "finalUrl": payload["recorded"]["finalUrl"],
            "error": payload["recorded"]["error"],
        },
        cache,
        {},
        None,
        write_fixtures=False,
    )
    expected = case["expect"]["status"]
    if observed.get("status") != expected:
        print(
            f"Refusing to record {case_id}: the redacted response classifies as "
            f"{observed.get('status')}, not {expected}",
            file=sys.stderr,
        )
        return 2

    path = ROOT / replay_rel
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(temporary, path)

    print(f"Recorded replay: {path} (sha256 {sha256_file(path)})")
    print(
        f"Replayed status: {observed.get('status')} "
        f"(expected {expected}), {observed.get('contentChars', 0)} chars, "
        f"{redaction['removedChars']} chars removed by redaction"
    )
    return 0


def observe_live(manifest: dict, cache: Path, args: argparse.Namespace) -> int:
    cases = [case for case in manifest["devCases"] if case.get("replay")]
    if not cases:
        print("No replay-backed cases to observe.")
        return 0

    out_dir = cache / "observations"
    out_dir.mkdir(parents=True, exist_ok=True)
    print("Live observation only. These results never enter the lock and never gate acceptance.")
    for case in cases:
        if case["type"] in ("duplicate", "long-pdf"):
            print(f"[live] {case['id']}: skipped, {case['type']} needs collected items")
            continue
        result = fetch_with_retries(case["url"], args.timeout, 0, args.firecrawl_public_only)
        observed = observe_case_result(case, result, cache, {}, None, write_fixtures=False)
        expected = case["expect"]["status"]
        match = observed.get("status") == expected
        record = {
            "schema": OBSERVATION_SCHEMA,
            "caseId": case["id"],
            "url": case["url"],
            "observedAt": utcnow(),
            "expectedStatus": expected,
            "matchesExpectation": match,
            "observed": observed,
        }
        path = out_dir / f"{case['id']}.json"
        path.write_text(json.dumps(record, indent=2, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")
        print(
            f"[live] {case['id']}: {observed.get('status')} (expected {expected})"
            f"{' match' if match else ' differs'}; wrote {path}"
        )
    return 0


def verify_offline(manifest: dict) -> int:
    replay_cases = [case for case in manifest["devCases"] if case.get("replay")]
    live_cases = [case for case in manifest["devCases"] if not case.get("replay")]
    if not replay_cases:
        print("No replay-backed cases to verify.", file=sys.stderr)
        return 2

    failures = 0
    replay_bytes = 0
    for case in replay_cases:
        replay_path = ROOT / case["replay"]
        replay_bytes += replay_path.stat().st_size
        if case["type"] in ("duplicate", "long-pdf"):
            print(
                f"[offline fail] {case['id']}: needs collected items, so it cannot run offline",
                file=sys.stderr,
            )
            failures += 1
            continue

        payload = json.loads(replay_path.read_text(encoding="utf-8"))
        recorded = payload["recorded"]
        expected = case["expect"]["status"]
        result = {
            "ok": bool(recorded.get("ok")),
            "text": recorded.get("text") or "",
            "finalUrl": recorded.get("finalUrl") or case["url"],
            "title": recorded.get("title"),
            "errors": recorded.get("errors") or [],
            "error": recorded.get("error"),
        }
        observed = observe_case_result(case, result, DEFAULT_CACHE, {}, None, write_fixtures=False)
        status, reasons = evaluate_case(case, observed, {})
        print(
            f"[offline {status}] {case['id']}: {observed.get('status')} "
            f"(expected {expected}), {observed.get('contentChars', 0)} chars, "
            f"replay sha256 {sha256_file(replay_path)}"
        )
        if status != "pass":
            print(f"  {'; '.join(reasons)}", file=sys.stderr)
            failures += 1

    print(
        f"Offline: {len(replay_cases)} replay case{'s' if len(replay_cases) != 1 else ''}, {failures} failed, "
        f"{len(live_cases)} live cases need network and were not run, "
        f"replay bytes {replay_bytes}"
    )
    if replay_bytes >= MAX_REPLAY_BYTES:
        print(f"Replay fixtures must stay below {MAX_REPLAY_BYTES} bytes", file=sys.stderr)
        return 2
    return 0 if failures == 0 else 2


def build_summary(manifest: dict, items: dict[str, dict], cases: dict[str, dict]) -> dict:
    by_kind = Counter(record["kind"] for record in items.values())
    by_cluster = Counter(record["topicCluster"] for record in items.values())
    by_status = Counter(record["status"] for record in items.values())
    by_redistribution = Counter(item["license"]["redistribution"] for item in manifest["items"])
    return {
        "items": len(items),
        "byKind": {kind: by_kind.get(kind, 0) for kind in KINDS},
        "byCluster": dict(sorted(by_cluster.items())),
        "byStatus": dict(sorted(by_status.items())),
        "byRedistribution": dict(sorted(by_redistribution.items())),
        "relations": sum(len(item["expectedRelations"]) for item in manifest["items"]),
        "devCases": len(cases),
        "casesPassed": sum(1 for record in cases.values() if record["status"] == "pass"),
        "casesFailed": sum(1 for record in cases.values() if record["status"] != "pass"),
    }


def write_lock(path: Path, payload: dict) -> bool:
    text = json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    if path.exists() and path.read_text(encoding="utf-8") == text:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(text, encoding="utf-8")
    os.replace(temporary, path)
    return True


def run(args: argparse.Namespace) -> int:
    manifest_path = Path(args.manifest).resolve()
    cache = Path(args.cache).resolve()

    manifest = load_json(manifest_path)
    stats = validate_manifest(manifest, None if args.record_replay else ROOT)

    print(
        f"Manifest valid: {stats['items']} items "
        f"({', '.join(f'{kind} {count}' for kind, count in stats['byKind'].items())}), "
        f"{stats['clusters']} clusters, {stats['relations']} relations, {stats['cases']} cases"
    )
    if args.check_only:
        missing = set(manifest["requirements"]["requiredDevCaseTypes"]) - set(stats["caseTypes"])
        if missing:
            print(f"Missing dev case types: {sorted(missing)}", file=sys.stderr)
            return 2
        return 0

    if args.offline:
        return verify_offline(manifest)

    if args.record_replay:
        return record_replay(manifest, cache, args, args.record_replay)
    if args.observe_live:
        return observe_live(manifest, cache, args)

    cache.mkdir(parents=True, exist_ok=True)
    lock_path = cache / "corpus.lock.json"
    existing = {}
    if lock_path.exists():
        try:
            existing = json.loads(lock_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            existing = {}

    previous_items = existing.get("items") or {}
    previous_cases = existing.get("cases") or {}
    item_records: dict[str, dict] = {}
    case_records: dict[str, dict] = {}
    outcomes: Counter = Counter()

    for item in manifest["items"]:
        record, outcome = collect_item(
            item,
            cache,
            args.timeout,
            previous_items.get(item["id"]),
            args.force,
            args.firecrawl_public_only,
        )
        item_records[item["id"]] = record
        outcomes[outcome] += 1
        suffix = f", {record['contentChars']} chars" if record.get("contentChars") else ""
        error = f" ({record['error']})" if record.get("error") else ""
        print(f"[{record['status']}] {item['id']}{suffix}{error}")
        time.sleep(args.interval)

    for case in manifest["devCases"]:
        record, outcome = collect_case(
            case,
            cache,
            args.timeout,
            item_records,
            previous_cases.get(case["id"]),
            args.firecrawl_public_only,
        )
        case_records[case["id"]] = record
        outcomes[outcome] += 1
        suffix = f": {'; '.join(record['error'].split('; '))}" if record.get("error") else ""
        print(f"[case {record['status']}] {case['id']}{suffix}")

    summary = build_summary(manifest, item_records, case_records)
    changed = (
        previous_items != item_records
        or previous_cases != case_records
        or existing.get("summary") != summary
        or existing.get("manifestVersion") != manifest["version"]
    )
    generated_at = utcnow() if changed or not existing else existing.get("generatedAt") or utcnow()
    lock = {
        "schema": "pi-reading-corpus/lock@1",
        "manifestVersion": manifest["version"],
        "collectorVersion": COLLECTOR_VERSION,
        "generatedAt": generated_at,
        "summary": summary,
        "items": item_records,
        "cases": case_records,
    }
    wrote = write_lock(lock_path, lock)

    failed_items = [item_id for item_id, record in item_records.items() if record["status"] != "fetched"]
    failed_cases = [case_id for case_id, record in case_records.items() if record["status"] != "pass"]

    print(
        f"Items: {summary['byStatus'].get('fetched', 0)} fetched, "
        f"{summary['byStatus'].get('restricted', 0)} restricted, "
        f"{summary['byStatus'].get('dead-link', 0)} dead-link, "
        f"{summary['byStatus'].get('missing-body', 0)} missing-body, "
        f"{summary['byStatus'].get('failed', 0)} failed, "
        f"{summary['byStatus'].get('stale', 0)} stale"
    )
    print(f"Cases: {summary['casesPassed']} passed, {summary['casesFailed']} failed")
    print(f"Run: {outcomes.get('new', 0)} new, {outcomes.get('updated', 0)} updated, "
          f"{outcomes.get('unchanged', 0)} unchanged, {outcomes.get('stale', 0)} stale")
    print(f"Lock: {lock_path} ({'written' if wrote else 'unchanged'})")

    if failed_items:
        print(f"Item failures: {', '.join(failed_items)}", file=sys.stderr)
    if failed_cases:
        print(f"Case failures: {', '.join(failed_cases)}", file=sys.stderr)
    if failed_items or failed_cases:
        return 2
    return 0


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Validate and collect the reading corpus.")
    parser.add_argument("--manifest", default=str(DEFAULT_MANIFEST), help="path to corpus/manifest.json")
    parser.add_argument("--cache", default=str(DEFAULT_CACHE), help="cache directory for raw text and the lock file")
    parser.add_argument("--timeout", type=int, default=120, help="per-request timeout in seconds")
    parser.add_argument("--interval", type=float, default=0.2, help="seconds between requests")
    parser.add_argument("--check-only", action="store_true", help="validate the manifest without fetching")
    parser.add_argument(
        "--offline",
        action="store_true",
        help="validate the manifest and run replay-backed cases without network access",
    )
    parser.add_argument("--force", action="store_true", help="rewrite fixtures and records even when content is unchanged")
    parser.add_argument(
        "--record-replay",
        metavar="CASE_ID",
        help="fetch one dev case live and record its response as the replay fixture used by default runs",
    )
    parser.add_argument(
        "--observe-live",
        action="store_true",
        help="fetch replay-backed cases live as an observation; never changes the lock or the case verdicts",
    )
    parser.add_argument(
        "--firecrawl-public-only",
        action="store_true",
        help="pass --public-only to firecrawl-local; off by default because a proxied resolver makes public hosts unresolvable",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        return run(args)
    except ValidationError as exc:
        print("Manifest validation failed:", file=sys.stderr)
        print(str(exc), file=sys.stderr)
        return 1
    except CollectorError as exc:
        print(f"Collector error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
