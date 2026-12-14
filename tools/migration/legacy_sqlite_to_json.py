#!/usr/bin/env python3
"""Offline, read-only conversion of a preserved schema-5 SQLite copy to LibraryStateV1.

Reads the source database with mode=ro, verifies every referenced
content-addressed blob, then publishes generations/<zero-padded>/state.json,
blobs/sha256/<two hex>/<rest>, migration-report.json and current.json into a
caller-selected output directory. Validation completes before anything is
written, so an invalid source leaves a previous valid output untouched.
Re-running with the same source and generation produces identical bytes.
Tables without a LibraryStateV1 mapping are listed in the report as
unconverted. Unknown tables are never dropped silently.
"""

import argparse
import hashlib
import json
import re
import shutil
import sqlite3
import sys
from pathlib import Path
from urllib.parse import quote

SUPPORTED_SCHEMA_VERSION = 5
HASH_RE = re.compile(r"^[0-9a-f]{64}$")

COLUMNS = {
    "content_items": ["content_id", "content_type", "title", "author", "source", "canonical_url", "current_version_id", "reading_state", "completion_kind", "progress_bps", "acquired_at_ms", "last_opened_at_ms", "completed_at_ms", "archived_at_ms", "triaged_at_ms", "shortlisted_at_ms", "planned_for_ms", "updated_at_ms"],
    "content_versions": ["version_id", "content_id", "ordinal", "extraction_state", "original_hash", "original_size", "original_media_type", "normalized_hash", "normalized_size", "normalized_media_type", "parser", "sanitizer", "retrieval", "failure_code", "failure_message", "created_at_ms", "finalized_at_ms"],
    "content_version_aliases": ["version_id", "alias"],
    "text_blocks": ["block_id", "version_id", "content_id", "block_index", "start_char", "end_char", "page", "anchor", "kind"],
    "passages": ["resource_id", "content_id", "version_id", "block_id", "quote", "start_char", "end_char", "page", "created_at_ms"],
    "highlights": ["resource_id", "content_id", "version_id", "block_id", "quote", "start_char", "end_char", "page", "created_at_ms"],
    "summary_citations": ["summary_resource_id", "claim_ordinal", "ordinal", "version_id", "block_id", "quote", "start_char", "end_char", "page"],
    "summary_claims": ["summary_resource_id", "ordinal", "text"],
    "summaries": ["summary_resource_id", "content_id", "task_id", "version", "agent_id", "model_id", "language", "partial", "coverage", "created_at_ms"],
    "reading_events": ["event_id", "content_id", "kind", "at_ms", "state", "completion_kind", "progress_bps", "archived", "shortlisted"],
    "today_overrides": ["content_id", "position", "hidden_at_ms", "updated_at_ms"],
    "notes": ["note_id", "resource_id", "content_id", "title", "markdown", "revision", "created_at_ms", "updated_at_ms"],
    "note_revisions": ["note_id", "revision", "parent_revision", "title", "markdown", "origin", "task_id", "created_at_ms"],
    "note_links": ["note_id", "resource_id", "created_at_ms"],
    "tags": ["tag_id", "canonical_name", "origin", "created_at_ms", "merged_into_tag_id", "merged_at_ms"],
    "tag_aliases": ["name", "tag_id", "origin", "merge_id", "origin_tag_id", "created_at_ms"],
    "tag_assignments": ["assignment_id", "tag_id", "resource_id", "origin", "reason", "task_id", "merge_id", "merge_role", "created_at_ms"],
    "tag_merges": ["merge_id", "source_tag_id", "target_tag_id", "source_name", "target_name", "origin", "moved_count", "duplicate_count", "created_at_ms", "undone_at_ms", "superseded_at_ms"],
    "tag_audit": ["audit_id", "tag_id", "merge_id", "action", "origin", "before", "after", "created_at_ms"],
    "relations": ["relation_id", "from_resource_id", "to_resource_id", "relation_type", "from_version_id", "to_version_id", "rationale", "evidence", "origin", "status", "task_id", "created_at_ms", "updated_at_ms"],
    "relation_citations": ["relation_id", "side", "ordinal", "version_id", "block_id", "quote", "start_char", "end_char", "page"],
    "relation_dismissals": ["from_resource_id", "to_resource_id", "relation_type", "from_version_id", "to_version_id", "dismissed_at_ms"],
    "agent_tasks": ["task_id", "kind", "state", "agent_id", "provider", "model", "language", "idempotency_key", "content_id", "parent_task_id", "result_resource_id", "attempts", "error_code", "error_message", "created_at_ms", "updated_at_ms", "started_at_ms", "first_result_ms", "runtime_provider", "runtime_model", "runtime_response_model"],
    "reading_recommendations": ["recommendation_id", "content_id", "task_id", "reason", "status", "created_at_ms", "dismissed_at_ms"],
    "tag_delete_proposals": ["proposal_id", "task_id", "tag_id", "tag_name", "reason", "created_at_ms", "resolved_at_ms"],
    "chat_messages": ["message_id", "content_id", "task_id", "role", "text", "agent_id", "model_id", "language", "created_at_ms"],
    "chat_citations": ["message_id", "ordinal", "version_id", "block_id", "quote", "start_char", "end_char", "page"],
    "saved_views": ["view_id", "name", "content_type", "reading_state", "tag_id", "sort", "pinned_at_ms", "created_at_ms", "updated_at_ms"],
    "settings": ["key", "value", "updated_at_ms"],
    "schema_migrations": ["version", "applied_at_ms"],
}

CONVERTED_TABLES = {
    "content_items", "content_versions", "content_version_aliases", "text_blocks",
    "passages", "highlights", "summary_citations", "reading_events",
    "today_overrides", "notes", "note_revisions", "note_links",
    "tags", "tag_aliases", "tag_assignments", "tag_merges", "tag_audit",
    "relations", "relation_dismissals", "relation_citations",
    "agent_tasks", "chat_messages", "chat_citations",
    "summaries", "summary_claims", "saved_views", "settings",
    "reading_recommendations", "tag_delete_proposals",
}
FOLDED_TABLES = set()
VALIDATED_ONLY_TABLES = {"schema_migrations"}

UNCONVERTED_REASONS = {
    "agent_task_inputs": "transient prompt snapshot; chat turns, claims and the content id already carry the result provenance",
    "resources": "derived registry; every owning record carries its own id and kind",
    "tag_pins": "empty in every preserved copy; the new Tag list has no pin order",
}


class ConversionError(Exception):
    pass


def sha256_file(path):
    digest = hashlib.sha256()
    size = 0
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), size


def blob_rel(hash_value):
    return Path("blobs") / "sha256" / hash_value[:2] / hash_value[2:]


def check_range(start, end, where):
    if not isinstance(start, int) or not isinstance(end, int) or start < 0 or end <= start:
        raise ConversionError(f"invalid range {start}..{end} in {where}")


def check_page(page, where):
    if page is not None and (not isinstance(page, int) or page <= 0):
        raise ConversionError(f"invalid page {page!r} in {where}")


def as_bool(value, where):
    if value not in (0, 1):
        raise ConversionError(f"invalid boolean {value!r} in {where}")
    return bool(value)


def atomic_write(dest, data):
    tmp = dest.with_name(dest.name + ".tmp")
    with open(tmp, "wb") as handle:
        handle.write(data)
    tmp.replace(dest)


def convert(db_path, out_dir, blobs_root, generation):
    db_path = Path(db_path).resolve()
    out_dir = Path(out_dir).resolve()
    if not db_path.is_file():
        raise ConversionError(f"source database not found: {db_path}")
    if out_dir == db_path or db_path.is_relative_to(out_dir):
        raise ConversionError("output directory must not contain the source database")
    if out_dir.exists() and not out_dir.is_dir():
        raise ConversionError(f"output path exists and is not a directory: {out_dir}")
    if blobs_root is None:
        candidate = db_path.parent / "blobs"
        blobs_root = candidate if candidate.is_dir() else None
    else:
        blobs_root = Path(blobs_root).resolve()
        if not blobs_root.is_dir():
            raise ConversionError(f"blobs root not found: {blobs_root}")
        if blobs_root == out_dir or blobs_root.is_relative_to(out_dir):
            raise ConversionError("blobs root must not be inside the output directory")

    source_sha256, source_bytes = sha256_file(db_path)

    conn = sqlite3.connect(f"file:{quote(str(db_path))}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        integrity = [row[0] for row in conn.execute("PRAGMA integrity_check")]
        if integrity != ["ok"]:
            raise ConversionError(f"source integrity_check failed: {integrity[:3]}")
        fk_violations = conn.execute("PRAGMA foreign_key_check").fetchall()
        if fk_violations:
            raise ConversionError(f"source foreign_key_check failed: {len(fk_violations)} violation(s)")

        tables = sorted(
            row[0] for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            )
        )
        for table, expected in COLUMNS.items():
            if table not in tables:
                raise ConversionError(f"required schema-5 table missing: {table}")
            actual = [row[1] for row in conn.execute(f'PRAGMA table_info("{table}")')]
            if sorted(actual) != sorted(expected):
                raise ConversionError(
                    f"schema mismatch for {table}: expected columns {expected}, found {actual}"
                )

        versions_seen = [row[0] for row in conn.execute("SELECT version FROM schema_migrations ORDER BY version")]
        if versions_seen != list(range(1, SUPPORTED_SCHEMA_VERSION + 1)):
            raise ConversionError(
                f"unsupported schema migrations {versions_seen}; "
                f"only schema {SUPPORTED_SCHEMA_VERSION} is convertible (newer schemas fail closed)"
            )

        def select(table, order_by):
            cols = ", ".join(COLUMNS[table])
            return conn.execute(f'SELECT {cols} FROM "{table}" ORDER BY {order_by}').fetchall()

        item_rows = select("content_items", "content_id")
        version_rows = select("content_versions", "content_id, ordinal")
        alias_rows = select("content_version_aliases", "version_id, alias")
        block_rows = select("text_blocks", "version_id, block_index")
        passage_rows = select("passages", "created_at_ms, resource_id")
        highlight_rows = select("highlights", "created_at_ms, resource_id")
        event_rows = select("reading_events", "at_ms, event_id")
        override_rows = select("today_overrides", "position, content_id")
        note_rows = select("notes", "created_at_ms, note_id")
        note_revision_rows = select("note_revisions", "note_id, revision")
        note_link_rows = select("note_links", "note_id, resource_id, created_at_ms")
        summary_rows = {row["summary_resource_id"]: row for row in select("summaries", "summary_resource_id")}
        claim_rows = {
            (row["summary_resource_id"], row["ordinal"]): row["text"]
            for row in select("summary_claims", "summary_resource_id, ordinal")
        }
        citation_rows = select("summary_citations", "summary_resource_id, claim_ordinal, ordinal")
        tag_rows = select("tags", "tag_id")
        tag_alias_rows = select("tag_aliases", "name")
        tag_assignment_rows = select("tag_assignments", "assignment_id")
        tag_merge_rows = select("tag_merges", "merge_id")
        tag_audit_rows = select("tag_audit", "created_at_ms, audit_id")
        relation_rows = select("relations", "relation_id")
        relation_citation_rows = select("relation_citations", "relation_id, side, ordinal")
        relation_dismissal_rows = select("relation_dismissals", "from_resource_id, to_resource_id, relation_type")
        agent_task_rows = select("agent_tasks", "created_at_ms, task_id")
        recommendation_rows = select("reading_recommendations", "status, created_at_ms, recommendation_id")
        delete_proposal_rows = select("tag_delete_proposals", "created_at_ms, proposal_id")
        chat_message_rows = select("chat_messages", "created_at_ms, message_id")
        chat_citation_rows = select("chat_citations", "message_id, ordinal")
        saved_view_rows = select("saved_views", "view_id")
        setting_rows = select("settings", "key")
        agent_input_rows = {}
        if "agent_task_inputs" in tables:
            for row in conn.execute('SELECT task_id, question FROM "agent_task_inputs"'):
                agent_input_rows[row["task_id"]] = row["question"]

        resource_kinds = {}
        if "resources" in tables:
            resource_columns = [row[1] for row in conn.execute('PRAGMA table_info("resources")')]
            if {"resource_id", "kind"} <= set(resource_columns):
                resource_kinds = {
                    row[0]: row[1]
                    for row in conn.execute("SELECT resource_id, kind FROM resources")
                }
        table_counts = {}
        for table in tables:
            table_counts[table] = conn.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
    finally:
        conn.close()

    aliases_by_version = {}
    for row in alias_rows:
        aliases_by_version.setdefault(row["version_id"], []).append(row["alias"])

    referenced = {}
    version_by_id = {}
    versions = []
    for row in version_rows:
        if not isinstance(row["ordinal"], int) or row["ordinal"] < 1:
            raise ConversionError(f"invalid ordinal in content_versions {row['version_id']}")
        for label, hash_value, size in (
            ("original", row["original_hash"], row["original_size"]),
            ("normalized", row["normalized_hash"], row["normalized_size"]),
        ):
            if hash_value:
                if not HASH_RE.match(hash_value):
                    raise ConversionError(f"malformed {label} hash in content_versions {row['version_id']}")
                if not isinstance(size, int) or size <= 0:
                    raise ConversionError(f"invalid {label} size in content_versions {row['version_id']}")
                if hash_value in referenced and referenced[hash_value] != size:
                    raise ConversionError(f"conflicting sizes for blob {hash_value}")
                referenced[hash_value] = size
            elif size != 0:
                raise ConversionError(f"{label} size without hash in content_versions {row['version_id']}")
        record = {
            "id": row["version_id"],
            "contentId": row["content_id"],
            "ordinal": row["ordinal"],
            "state": row["extraction_state"],
            "originalHash": row["original_hash"],
            "originalSize": row["original_size"],
            "originalMediaType": row["original_media_type"],
            "normalizedHash": row["normalized_hash"],
            "normalizedSize": row["normalized_size"],
            "normalizedMediaType": row["normalized_media_type"],
            "parser": row["parser"],
            "sanitizer": row["sanitizer"],
            "retrieval": row["retrieval"],
            "createdAtMs": row["created_at_ms"],
            "finalizedAtMs": row["finalized_at_ms"],
            "aliases": sorted(aliases_by_version.get(row["version_id"], [])),
        }
        for source, target in (("failure_code", "failureCode"), ("failure_message", "failureMessage")):
            if row[source] is not None:
                record[target] = row[source]
        versions.append(record)
        version_by_id[row["version_id"]] = record

    blob_paths = {}
    missing = []
    for hash_value in sorted(referenced):
        source_blob = None
        if blobs_root is not None:
            candidate = blobs_root / "sha256" / hash_value[:2] / hash_value[2:]
            if candidate.is_file():
                source_blob = candidate
        if source_blob is None:
            missing.append(hash_value)
            continue
        actual_hash, actual_size = sha256_file(source_blob)
        if actual_hash != hash_value:
            raise ConversionError(f"blob content hash mismatch for {hash_value}")
        if actual_size != referenced[hash_value]:
            raise ConversionError(
                f"blob size mismatch for {hash_value}: database says {referenced[hash_value]}, file has {actual_size}"
            )
        blob_paths[hash_value] = source_blob
    if missing:
        where = f"under {blobs_root}" if blobs_root is not None else "no blobs root found beside the database"
        raise ConversionError(f"{len(missing)} referenced blob(s) missing {where}")

    unreferenced_blobs = 0
    if blobs_root is not None and (blobs_root / "sha256").is_dir():
        for entry in (blobs_root / "sha256").glob("*/*"):
            if entry.is_file() and entry.parent.name + entry.name not in referenced:
                unreferenced_blobs += 1

    text_cache = {}

    def normalized_text(version):
        hash_value = version["normalizedHash"]
        if hash_value not in text_cache:
            text_cache.clear()
            text_cache[hash_value] = blob_paths[hash_value].read_bytes().decode("utf-8")
        return text_cache[hash_value]

    def check_quote(version_id, quote_text, start, end, where):
        version = version_by_id.get(version_id)
        if version is None:
            raise ConversionError(f"{where} references unknown version {version_id}")
        if not version["normalizedHash"]:
            return
        text = normalized_text(version)
        if end > len(text) or text[start:end] != quote_text:
            raise ConversionError(f"quote does not match normalized blob range in {where}")

    items = [
        {
            "id": row["content_id"],
            "contentType": row["content_type"],
            "title": row["title"],
            "author": row["author"],
            "source": row["source"],
            "canonicalUrl": row["canonical_url"],
            "currentVersionId": row["current_version_id"],
            "readingState": row["reading_state"],
            "completionKind": row["completion_kind"],
            "progressBps": row["progress_bps"],
            "acquiredAtMs": row["acquired_at_ms"],
            "lastOpenedAtMs": row["last_opened_at_ms"],
            "completedAtMs": row["completed_at_ms"],
            "archivedAtMs": row["archived_at_ms"],
            "triagedAtMs": row["triaged_at_ms"],
            "shortlistedAtMs": row["shortlisted_at_ms"],
            "plannedForMs": row["planned_for_ms"],
            "updatedAtMs": row["updated_at_ms"],
        }
        for row in item_rows
    ]

    item_ids = {item["id"] for item in items}
    for item in items:
        current = item["currentVersionId"]
        if current:
            version = version_by_id.get(current)
            if version is None or version["contentId"] != item["id"]:
                raise ConversionError(
                    f"content_items {item['id']} has invalid currentVersionId {current}"
                )

    blocks = []
    for row in block_rows:
        where = f"text_blocks {row['block_id']}"
        check_range(row["start_char"], row["end_char"], where)
        check_page(row["page"], where)
        version = version_by_id.get(row["version_id"])
        if version is None or version["contentId"] != row["content_id"]:
            raise ConversionError(f"{where} references an invalid version")
        if row["content_id"] not in item_ids:
            raise ConversionError(f"{where} references an unknown content item")
        if version["normalizedHash"]:
            if row["end_char"] > len(normalized_text(version)):
                raise ConversionError(f"{where} range exceeds normalized blob")
        blocks.append({
            "id": row["block_id"],
            "versionId": row["version_id"],
            "contentId": row["content_id"],
            "ordinal": row["block_index"],
            "startRune": row["start_char"],
            "endRune": row["end_char"],
            "page": row["page"],
            "anchor": row["anchor"],
            "kind": row["kind"],
        })

    passages = []
    for kind, rows in (("passage", passage_rows), ("highlight", highlight_rows)):
        for row in rows:
            where = f"{kind} {row['resource_id']}"
            check_range(row["start_char"], row["end_char"], where)
            check_page(row["page"], where)
            check_quote(row["version_id"], row["quote"], row["start_char"], row["end_char"], where)
            passages.append({
                "resourceId": row["resource_id"],
                "kind": kind,
                "contentId": row["content_id"],
                "versionId": row["version_id"],
                "blockId": row["block_id"],
                "quote": row["quote"],
                "startRune": row["start_char"],
                "endRune": row["end_char"],
                "page": row["page"],
                "createdAtMs": row["created_at_ms"],
            })
    passages.sort(key=lambda record: (record["createdAtMs"], record["resourceId"]))

    agent_citations = []
    for row in citation_rows:
        where = f"summary_citation {row['summary_resource_id']}:{row['claim_ordinal']}:{row['ordinal']}"
        check_range(row["start_char"], row["end_char"], where)
        check_page(row["page"], where)
        check_quote(row["version_id"], row["quote"], row["start_char"], row["end_char"], where)
        summary = summary_rows.get(row["summary_resource_id"])
        if summary is None:
            raise ConversionError(f"{where} references unknown summary")
        claim_key = (row["summary_resource_id"], row["claim_ordinal"])
        if claim_key not in claim_rows:
            raise ConversionError(f"{where} references unknown summary claim")
        agent_citations.append({
            "resourceId": row["summary_resource_id"],
            "taskId": summary["task_id"],
            "contentId": summary["content_id"],
            "versionId": row["version_id"],
            "blockId": row["block_id"],
            "quote": row["quote"],
            "startRune": row["start_char"],
            "endRune": row["end_char"],
            "page": row["page"],
            "claimText": claim_rows[claim_key],
            "createdAtMs": summary["created_at_ms"],
            "claimOrdinal": row["claim_ordinal"],
            "ordinal": row["ordinal"],
            "summaryVersion": summary["version"],
            "agentId": summary["agent_id"],
            "modelId": summary["model_id"],
            "language": summary["language"],
            "partial": as_bool(summary["partial"], where),
            "coverage": summary["coverage"],
        })

    reading_events = [
        {
            "id": row["event_id"],
            "contentId": row["content_id"],
            "kind": row["kind"],
            "atMs": row["at_ms"],
            "state": row["state"],
            "completionKind": row["completion_kind"],
            "progressBps": row["progress_bps"],
            "archived": as_bool(row["archived"], f"reading_events {row['event_id']}"),
            "shortlisted": as_bool(row["shortlisted"], f"reading_events {row['event_id']}"),
        }
        for row in event_rows
    ]

    today_overrides = [
        {
            "contentId": row["content_id"],
            "position": row["position"],
            "hiddenAtMs": row["hidden_at_ms"],
            "updatedAtMs": row["updated_at_ms"],
        }
        for row in override_rows
    ]

    notes = [
        {
            "id": row["note_id"],
            "resourceId": row["resource_id"],
            "contentId": row["content_id"],
            "title": row["title"],
            "markdown": row["markdown"],
            "revision": row["revision"],
            "createdAtMs": row["created_at_ms"],
            "updatedAtMs": row["updated_at_ms"],
        }
        for row in note_rows
    ]

    note_revisions = [
        {
            "noteId": row["note_id"],
            "revision": row["revision"],
            "parentRevision": row["parent_revision"],
            "title": row["title"],
            "markdown": row["markdown"],
            "origin": row["origin"],
            "taskId": row["task_id"],
            "createdAtMs": row["created_at_ms"],
        }
        for row in note_revision_rows
    ]

    anchors_by_resource = {record["resourceId"]: record for record in passages}
    note_links = []
    for row in note_link_rows:
        anchor = anchors_by_resource.get(row["resource_id"])
        if anchor is not None:
            note_links.append({
                "noteId": row["note_id"],
                "resourceId": row["resource_id"],
                "kind": resource_kinds.get(row["resource_id"], anchor["kind"]),
                "contentId": anchor["contentId"],
                "versionId": anchor["versionId"],
                "blockId": anchor["blockId"],
                "quote": anchor["quote"],
                "startRune": anchor["startRune"],
                "endRune": anchor["endRune"],
                "page": anchor["page"],
                "createdAtMs": row["created_at_ms"],
            })
        else:
            note_links.append({
                "noteId": row["note_id"],
                "resourceId": row["resource_id"],
                "kind": resource_kinds.get(row["resource_id"], "unknown"),
                "contentId": "",
                "versionId": "",
                "blockId": "",
                "quote": "",
                "startRune": 0,
                "endRune": 0,
                "page": None,
                "createdAtMs": row["created_at_ms"],
            })

    tags = [
        {
            "id": row["tag_id"],
            "name": row["canonical_name"],
            "origin": row["origin"],
            "createdAtMs": row["created_at_ms"],
            "mergedInto": row["merged_into_tag_id"] or "",
            "mergedAtMs": row["merged_at_ms"],
        }
        for row in sorted(tag_rows, key=lambda row: row["tag_id"])
    ]
    tag_by_id = {tag["id"]: tag for tag in tags}
    if len(tag_by_id) != len(tags):
        raise ConversionError("duplicate tag id")
    for tag in tags:
        if tag["origin"] not in ("human", "agent"):
            raise ConversionError(f"invalid tag origin in {tag['id']}")
        target = tag["mergedInto"]
        if (target == "") != (tag["mergedAtMs"] is None):
            raise ConversionError(f"merged timestamp does not match mergedInto in {tag['id']}")
        if target == tag["id"]:
            raise ConversionError(f"tag {tag['id']} merges into itself")
        if target and target not in tag_by_id:
            raise ConversionError(f"tag {tag['id']} merges into unknown tag {target}")
        seen = set()
        current = tag["id"]
        while current:
            if current in seen:
                raise ConversionError(f"tag merge cycle at {tag['id']}")
            seen.add(current)
            current = tag_by_id[current]["mergedInto"]
    active_names = {}
    for tag in tags:
        if tag["mergedInto"]:
            continue
        previous = active_names.setdefault(tag["name"], tag["id"])
        if previous != tag["id"]:
            raise ConversionError(f"duplicate active tag name {tag['name']!r}")

    tag_merges = [
        {
            "id": row["merge_id"],
            "sourceTagId": row["source_tag_id"],
            "targetTagId": row["target_tag_id"],
            "sourceName": row["source_name"],
            "targetName": row["target_name"],
            "origin": row["origin"],
            "moved": row["moved_count"],
            "duplicate": row["duplicate_count"],
            "createdAtMs": row["created_at_ms"],
            "undoneAtMs": row["undone_at_ms"],
            "supersededAtMs": row["superseded_at_ms"],
        }
        for row in sorted(tag_merge_rows, key=lambda row: row["merge_id"])
    ]
    merge_ids = {merge["id"] for merge in tag_merges}
    for merge in tag_merges:
        if merge["sourceTagId"] not in tag_by_id or merge["targetTagId"] not in tag_by_id:
            raise ConversionError(f"merge {merge['id']} references an unknown tag")
        if merge["origin"] not in ("human", "agent"):
            raise ConversionError(f"invalid merge origin in {merge['id']}")
        if not isinstance(merge["moved"], int) or not isinstance(merge["duplicate"], int):
            raise ConversionError(f"invalid merge counts in {merge['id']}")
        if merge["moved"] < 0 or merge["duplicate"] < 0:
            raise ConversionError(f"negative merge counts in {merge['id']}")

    tag_aliases = []
    alias_names = set()
    for row in sorted(tag_alias_rows, key=lambda row: row["name"]):
        if row["tag_id"] not in tag_by_id:
            raise ConversionError(f"alias {row['name']!r} references unknown tag {row['tag_id']}")
        if row["merge_id"] and row["merge_id"] not in merge_ids:
            raise ConversionError(f"alias {row['name']!r} references unknown merge {row['merge_id']}")
        if row["origin"] not in ("human", "agent"):
            raise ConversionError(f"invalid alias origin for {row['name']!r}")
        if row["name"] in alias_names:
            raise ConversionError(f"duplicate alias name {row['name']!r}")
        if row["name"] in active_names:
            raise ConversionError(f"alias {row['name']!r} collides with an active tag name")
        alias_names.add(row["name"])
        tag_aliases.append({
            "name": row["name"],
            "tagId": row["tag_id"],
            "origin": row["origin"],
            "mergeId": row["merge_id"],
            "originTagId": row["origin_tag_id"],
            "createdAtMs": row["created_at_ms"],
        })

    resource_ids = set()
    for item in items:
        resource_ids.add(item["id"])
    for record in passages:
        resource_ids.add(record["resourceId"])
    for record in agent_citations:
        resource_ids.add(record["resourceId"])
    for note in notes:
        resource_ids.add(note["resourceId"])

    tag_assignments = []
    assignment_pairs = set()
    for row in sorted(tag_assignment_rows, key=lambda row: row["assignment_id"]):
        if row["tag_id"] not in tag_by_id:
            raise ConversionError(f"assignment {row['assignment_id']} references unknown tag {row['tag_id']}")
        if row["resource_id"] not in resource_ids:
            raise ConversionError(f"assignment {row['assignment_id']} references unknown resource {row['resource_id']}")
        if row["origin"] not in ("human", "agent"):
            raise ConversionError(f"invalid assignment origin in {row['assignment_id']}")
        if row["merge_role"] not in ("", "moved", "duplicate"):
            raise ConversionError(f"invalid merge role in {row['assignment_id']}")
        if row["merge_id"] and row["merge_id"] not in merge_ids:
            raise ConversionError(f"assignment {row['assignment_id']} references unknown merge {row['merge_id']}")
        pair = (row["tag_id"], row["resource_id"])
        if pair in assignment_pairs:
            raise ConversionError(f"duplicate tag assignment for {pair}")
        assignment_pairs.add(pair)
        tag_assignments.append({
            "id": row["assignment_id"],
            "tagId": row["tag_id"],
            "resourceId": row["resource_id"],
            "origin": row["origin"],
            "reason": row["reason"],
            "taskId": row["task_id"],
            "mergeId": row["merge_id"],
            "mergeRole": row["merge_role"],
            "createdAtMs": row["created_at_ms"],
        })

    tag_audit = []
    audit_actions = {"create", "rename", "assign", "unassign", "merge", "undo_merge", "delete"}
    for row in sorted(tag_audit_rows, key=lambda row: (row["created_at_ms"], row["audit_id"])):
        if row["action"] not in audit_actions:
            raise ConversionError(f"invalid audit action in {row['audit_id']}")
        if row["origin"] not in ("human", "agent"):
            raise ConversionError(f"invalid audit origin in {row['audit_id']}")
        if row["merge_id"] and row["merge_id"] not in merge_ids:
            raise ConversionError(f"audit {row['audit_id']} references unknown merge {row['merge_id']}")
        tag_audit.append({
            "id": row["audit_id"],
            "tagId": row["tag_id"],
            "mergeId": row["merge_id"],
            "action": row["action"],
            "origin": row["origin"],
            "before": row["before"],
            "after": row["after"],
            "createdAtMs": row["created_at_ms"],
        })

    relations = []
    relation_ids = set()
    for row in sorted(relation_rows, key=lambda row: row["relation_id"]):
        if row["relation_type"] not in ("related", "extends", "contradicts"):
            raise ConversionError(f"invalid relation type in {row['relation_id']}")
        if row["status"] not in ("suggested", "pinned", "dismissed"):
            raise ConversionError(f"invalid relation status in {row['relation_id']}")
        if row["origin"] not in ("human", "agent"):
            raise ConversionError(f"invalid relation origin in {row['relation_id']}")
        if row["from_resource_id"] == row["to_resource_id"]:
            raise ConversionError(f"relation {row['relation_id']} connects a resource to itself")
        relation_ids.add(row["relation_id"])
        relations.append({
            "id": row["relation_id"],
            "fromResourceId": row["from_resource_id"],
            "toResourceId": row["to_resource_id"],
            "relationType": row["relation_type"],
            "fromVersionId": row["from_version_id"],
            "toVersionId": row["to_version_id"],
            "rationale": row["rationale"],
            "evidence": row["evidence"],
            "origin": row["origin"],
            "status": row["status"],
            "taskId": row["task_id"],
            "createdAtMs": row["created_at_ms"],
            "updatedAtMs": row["updated_at_ms"],
        })

    relation_citations = []
    for row in sorted(relation_citation_rows, key=lambda row: (row["relation_id"], row["side"], row["ordinal"])):
        if row["relation_id"] not in relation_ids:
            raise ConversionError(f"relation citation references unknown relation {row['relation_id']}")
        if row["side"] not in ("from", "to"):
            raise ConversionError(f"invalid relation citation side for {row['relation_id']}")
        check_range(row["start_char"], row["end_char"], f"relation citation {row['relation_id']}")
        check_page(row["page"], f"relation citation {row['relation_id']}")
        check_quote(row["version_id"], row["quote"], row["start_char"], row["end_char"], f"relation citation {row['relation_id']}")
        relation_citations.append({
            "relationId": row["relation_id"],
            "side": row["side"],
            "ordinal": row["ordinal"],
            "versionId": row["version_id"],
            "blockId": row["block_id"],
            "quote": row["quote"],
            "startRune": row["start_char"],
            "endRune": row["end_char"],
            "page": row["page"],
        })

    relation_dismissals = [
        {
            "fromResourceId": row["from_resource_id"],
            "toResourceId": row["to_resource_id"],
            "relationType": row["relation_type"],
            "fromVersionId": row["from_version_id"],
            "toVersionId": row["to_version_id"],
            "dismissedAtMs": row["dismissed_at_ms"],
        }
        for row in sorted(relation_dismissal_rows, key=lambda row: (row["from_resource_id"], row["to_resource_id"], row["relation_type"]))
    ]

    agent_tasks = []
    task_ids = set()
    for row in sorted(agent_task_rows, key=lambda row: row["task_id"]):
        if row["kind"] not in ("summarize", "chat", "discover_relations"):
            raise ConversionError(f"invalid task kind in {row['task_id']}")
        if row["state"] not in ("queued", "running", "succeeded", "failed", "cancelled"):
            raise ConversionError(f"invalid task state in {row['task_id']}")
        if not isinstance(row["attempts"], int) or row["attempts"] < 1:
            raise ConversionError(f"invalid attempts in {row['task_id']}")
        task_ids.add(row["task_id"])
        agent_tasks.append({
            "id": row["task_id"],
            "kind": row["kind"],
            "state": row["state"],
            "agentId": row["agent_id"],
            "provider": row["runtime_provider"] or row["provider"],
            "modelId": row["runtime_model"] or row["model"],
            "language": row["language"],
            "idempotencyKey": row["idempotency_key"],
            "contentId": row["content_id"],
            "parentTaskId": row["parent_task_id"],
            "resultResourceId": row["result_resource_id"],
            "attempts": row["attempts"],
            "errorCode": row["error_code"],
            "errorMessage": row["error_message"],
            "createdAtMs": row["created_at_ms"],
            "updatedAtMs": row["updated_at_ms"],
            "startedAtMs": row["started_at_ms"],
            "firstResultAtMs": row["started_at_ms"] + row["first_result_ms"] if row["first_result_ms"] > 0 and row["started_at_ms"] is not None else None,
            "completedAtMs": row["updated_at_ms"] if row["state"] in ("succeeded", "failed", "cancelled") else None,
        })
    for task in agent_tasks:
        if task["parentTaskId"] and task["parentTaskId"] not in task_ids:
            raise ConversionError(f"task {task['id']} has unknown parent {task['parentTaskId']}")

    reading_recommendations = []
    for row in recommendation_rows:
        if row["content_id"] not in item_ids:
            raise ConversionError(f"recommendation {row['recommendation_id']} references unknown content {row['content_id']}")
        if row["task_id"] not in task_ids:
            raise ConversionError(f"recommendation {row['recommendation_id']} references unknown task {row['task_id']}")
        if row["status"] not in ("suggested", "dismissed"):
            raise ConversionError(f"recommendation {row['recommendation_id']} has invalid status")
        reading_recommendations.append({
            "id": row["recommendation_id"],
            "contentId": row["content_id"],
            "taskId": row["task_id"],
            "reason": row["reason"],
            "status": row["status"],
            "createdAtMs": row["created_at_ms"],
            "dismissedAtMs": row["dismissed_at_ms"],
        })

    tag_delete_proposals = []
    for row in delete_proposal_rows:
        if row["task_id"] not in task_ids:
            raise ConversionError(f"tag delete proposal {row['proposal_id']} references unknown task {row['task_id']}")
        tag_delete_proposals.append({
            "id": row["proposal_id"],
            "taskId": row["task_id"],
            "tagId": row["tag_id"],
            "tagName": row["tag_name"],
            "reason": row["reason"],
            "createdAtMs": row["created_at_ms"],
            "resolvedAtMs": row["resolved_at_ms"],
        })

    summaries = []
    for row in sorted(summary_rows.values(), key=lambda row: (row["content_id"], row["version"])):
        if row["task_id"] not in task_ids:
            raise ConversionError(f"summary {row['summary_resource_id']} references unknown task {row['task_id']}")
        summaries.append({
            "resourceId": row["summary_resource_id"],
            "contentId": row["content_id"],
            "taskId": row["task_id"],
            "version": row["version"],
            "agentId": row["agent_id"],
            "modelId": row["model_id"],
            "language": row["language"],
            "partial": as_bool(row["partial"], f"summary {row['summary_resource_id']}"),
            "coverage": row["coverage"],
            "createdAtMs": row["created_at_ms"],
        })

    summary_claims = [
        {
            "summaryResourceId": row["summary_resource_id"],
            "ordinal": row["ordinal"],
            "text": row["text"],
        }
        for (summary_resource_id, ordinal), text in sorted(claim_rows.items())
        for row in [{"summary_resource_id": summary_resource_id, "ordinal": ordinal, "text": text}]
    ]
    summary_citations = [
        {
            "summaryResourceId": row["summary_resource_id"],
            "claimOrdinal": row["claim_ordinal"],
            "ordinal": row["ordinal"],
            "versionId": row["version_id"],
            "blockId": row["block_id"],
            "quote": row["quote"],
            "startRune": row["start_char"],
            "endRune": row["end_char"],
            "page": row["page"],
        }
        for row in citation_rows
    ]

    chat_messages = []
    sequences = {}
    for row in sorted(chat_message_rows, key=lambda row: (row["created_at_ms"], row["message_id"])):
        if row["role"] not in ("user", "assistant"):
            raise ConversionError(f"invalid chat role in {row['message_id']}")
        if row["task_id"] not in task_ids:
            raise ConversionError(f"chat message {row['message_id']} references unknown task {row['task_id']}")
        sequence = sequences.get(row["content_id"], 0) + 1
        sequences[row["content_id"]] = sequence
        content = row["text"]
        if row["role"] == "user" and not content.strip():
            content = agent_input_rows.get(row["task_id"], "")
        chat_messages.append({
            "id": row["message_id"],
            "contentId": row["content_id"],
            "taskId": row["task_id"],
            "role": row["role"],
            "content": content,
            "agentId": row["agent_id"],
            "modelId": row["model_id"],
            "language": row["language"],
            "sequence": sequence,
            "createdAtMs": row["created_at_ms"],
        })
    message_ids = {message["id"] for message in chat_messages}
    chat_citations = []
    for row in sorted(chat_citation_rows, key=lambda row: (row["message_id"], row["ordinal"])):
        if row["message_id"] not in message_ids:
            raise ConversionError(f"chat citation references unknown message {row['message_id']}")
        check_range(row["start_char"], row["end_char"], f"chat citation {row['message_id']}")
        check_page(row["page"], f"chat citation {row['message_id']}")
        check_quote(row["version_id"], row["quote"], row["start_char"], row["end_char"], f"chat citation {row['message_id']}")
        chat_citations.append({
            "messageId": row["message_id"],
            "ordinal": row["ordinal"],
            "versionId": row["version_id"],
            "blockId": row["block_id"],
            "quote": row["quote"],
            "startRune": row["start_char"],
            "endRune": row["end_char"],
            "page": row["page"],
        })

    converted = {}
    saved_views = [{
        "id": row["view_id"],
        "name": row["name"],
        "contentType": row["content_type"],
        "readingState": row["reading_state"],
        "tagId": row["tag_id"],
        "sort": row["sort"],
        "pinnedAtMs": row["pinned_at_ms"],
        "createdAtMs": row["created_at_ms"],
        "updatedAtMs": row["updated_at_ms"],
    } for row in saved_view_rows]
    settings = [{
        "key": row["key"],
        "value": row["value"],
        "updatedAtMs": row["updated_at_ms"],
    } for row in setting_rows]

    converted = {}
    for table in sorted(CONVERTED_TABLES & set(tables)):
        converted[table] = {"rows": table_counts[table]}
    converted["content_version_aliases"] = {"rows": table_counts.get("content_version_aliases", 0), "foldedInto": "versions[].aliases"}
    converted["highlights"] = {"rows": table_counts.get("highlights", 0), "foldedInto": "passages[] with kind=highlight"}
    converted["summary_citations"] = {"rows": table_counts.get("summary_citations", 0), "foldedInto": "agentCitations[]"}

    folded = [
        {
            "table": table,
            "rows": table_counts[table],
            "foldedInto": "agentCitations[]",
            "detail": "summary provenance and claim text are carried on each agentCitation; no dedicated V1 collection yet",
        }
        for table in sorted(FOLDED_TABLES & set(tables))
    ]

    unconverted = []
    unknown_tables = []
    for table in tables:
        if table in CONVERTED_TABLES or table in FOLDED_TABLES or table in VALIDATED_ONLY_TABLES:
            continue
        if table.startswith("search_chunks"):
            reason = "derived FTS5 search index; rebuildable from blocks, not durable state"
        elif table in UNCONVERTED_REASONS:
            reason = UNCONVERTED_REASONS[table]
        else:
            reason = "unknown table; no schema-5 mapping defined"
            unknown_tables.append(table)
        unconverted.append({"table": table, "rows": table_counts[table], "reason": reason})

    state = {
        "schemaVersion": 1,
        "generation": generation,
        "items": items,
        "versions": versions,
        "blocks": blocks,
        "passages": passages,
        "agentCitations": agent_citations,
        "readingEvents": reading_events,
        "todayOverrides": today_overrides,
        "notes": notes,
        "noteRevisions": note_revisions,
        "noteLinks": note_links,
        "tags": tags,
        "tagAliases": tag_aliases,
        "tagAssignments": tag_assignments,
        "tagMerges": tag_merges,
        "tagAuditRows": tag_audit,
        "relations": relations,
        "relationCitations": relation_citations,
        "relationDismissals": relation_dismissals,
        "agentTasks": agent_tasks,
        "readingRecommendations": reading_recommendations,
        "tagDeleteProposals": tag_delete_proposals,
        "summaries": summaries,
        "summaryClaims": summary_claims,
        "summaryCitations": summary_citations,
        "chatMessages": chat_messages,
        "chatCitations": chat_citations,
        "savedViews": saved_views,
        "settings": settings,
    }

    report = {
        "tool": "legacy_sqlite_to_json.py",
        "source": {
            "db": db_path.name,
            "sha256": source_sha256,
            "bytes": source_bytes,
            "schemaVersion": SUPPORTED_SCHEMA_VERSION,
            "schemaMigrations": versions_seen,
        },
        "generation": generation,
        "counts": {
            "items": len(items),
            "versions": len(versions),
            "blocks": len(blocks),
            "passages": len(passages),
            "agentCitations": len(agent_citations),
            "readingEvents": len(reading_events),
            "todayOverrides": len(today_overrides),
            "notes": len(notes),
            "noteRevisions": len(note_revisions),
            "noteLinks": len(note_links),
            "tags": len(tags),
            "tagAliases": len(tag_aliases),
            "tagAssignments": len(tag_assignments),
            "tagMerges": len(tag_merges),
            "tagAuditRows": len(tag_audit),
            "relations": len(relations),
            "relationCitations": len(relation_citations),
            "relationDismissals": len(relation_dismissals),
            "agentTasks": len(agent_tasks),
            "readingRecommendations": len(reading_recommendations),
            "tagDeleteProposals": len(tag_delete_proposals),
            "summaries": len(summaries),
            "summaryClaims": len(summary_claims),
            "summaryCitations": len(summary_citations),
            "chatMessages": len(chat_messages),
            "chatCitations": len(chat_citations),
            "savedViews": len(saved_views),
            "settings": len(settings),
            "blobs": len(blob_paths),
            "blobBytes": sum(referenced.values()),
        },
        "converted": converted,
        "folded": folded,
        "validatedOnly": [
            {"table": table, "rows": table_counts[table], "detail": "proves schema version; no V1 collection"}
            for table in sorted(VALIDATED_ONLY_TABLES & set(tables))
        ],
        "unconverted": unconverted,
        "unknownTables": unknown_tables,
        "blobs": {
            "referenced": len(referenced),
            "verified": len(blob_paths),
            "sourceUnreferenced": unreferenced_blobs,
            "hashes": sorted(blob_paths),
        },
    }

    generation_dir = out_dir / "generations" / str(generation).zfill(8)
    generation_dir.mkdir(parents=True, exist_ok=True)
    for hash_value in sorted(blob_paths):
        dest = out_dir / blob_rel(hash_value)
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.is_file() and sha256_file(dest)[0] == hash_value:
            continue
        tmp = dest.with_name(dest.name + ".tmp")
        shutil.copyfile(blob_paths[hash_value], tmp)
        tmp.replace(dest)

    state_bytes = (json.dumps(state, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode("utf-8")
    atomic_write(generation_dir / "state.json", state_bytes)
    report_bytes = (json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode("utf-8")
    atomic_write(out_dir / "migration-report.json", report_bytes)
    pointer = {"schemaVersion": 1, "generation": generation}
    atomic_write(
        out_dir / "current.json",
        (json.dumps(pointer, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8"),
    )
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description="Convert a read-only schema-5 SQLite copy to LibraryStateV1 JSON plus blobs.")
    parser.add_argument("--db", required=True, help="preserved reader.db copy (opened mode=ro)")
    parser.add_argument("--out", required=True, help="caller-selected output directory (scratch)")
    parser.add_argument("--blobs-root", default=None, help="directory containing sha256/<two>/<rest> blobs; defaults to <db parent>/blobs")
    parser.add_argument("--generation", type=int, default=1, help="generation number to publish (default 1)")
    args = parser.parse_args(argv)
    if args.generation < 1:
        parser.error("--generation must be >= 1")
    try:
        report = convert(args.db, args.out, args.blobs_root, args.generation)
    except ConversionError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    except (OSError, sqlite3.Error, UnicodeDecodeError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(json.dumps({
        "generation": report["generation"],
        "counts": report["counts"],
        "unconvertedTables": [entry["table"] for entry in report["unconverted"]],
        "unknownTables": report["unknownTables"],
    }, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
