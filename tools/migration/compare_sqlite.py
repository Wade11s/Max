#!/usr/bin/env python3
"""Rerunnable SQLite equivalence comparator for the Max NSH migration.

Usage:
  compare_sqlite.py BEFORE.db AFTER.db [--json-only]
  compare_sqlite.py BEFORE.db AFTER.db --json-out verdict.json

Exit codes: 0 = equivalent, 1 = differences found, 2 = error.

Prints a concise human summary, then a machine-readable JSON verdict
(unless --json-only). Sources are opened with SQLite mode=ro only.

Normalization lives in the single REGISTRY below. Nothing is dropped to
make a diff pass:

- Generated IDs are mapped per entity through a canonical semantic key
  (EntityMap), consistently across every referencing column. Directed
  relation endpoints are never sorted or swapped.
- Timestamp and duration columns are compared by presence only, and only
  columns explicitly listed in a table's allowlist. planned_for_ms is a
  user-chosen date and is compared exactly.
- Loopback fixture ports are normalized only in listed columns, by the
  named rule ``loopback_fixture_port``. Public host ports are semantic.
- agent_tasks.idempotency_key is a hash over generated IDs at submission
  time (see the baseline commit 2a3d310), so it is replaced by
  ``<prefix>:<semantic-task-key>`` under the named rule
  ``task_idempotency_semantic``. The semantic key still covers kind,
  content, parent, result, agent/provider/model/language, and task input.
- Tables with no natural key are compared as multisets of fully
  normalized rows. Unregistered tables are differences, never skipped.
- FTS5 shadow tables (search_chunks_* except search_chunks itself) are
  registered as derived: their logical rows are compared through
  search_chunks, and their presence is schema-compared, but shadow bytes
  (segment layout, docids) are not compared. They are listed in the
  verdict under ``derivedTables``.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sqlite3
import sys
import urllib.parse
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

LOOPBACK_FIXTURE_PORT_RULE = "loopback_fixture_port"
TASK_IDEMPOTENCY_RULE = "task_idempotency_semantic"
PRESENT = "<present>"
ABSENT = "<absent>"

_LOOPBACK_RE = re.compile(r"\b(127\.0\.0\.1|localhost|\[::1\]):\d+")


def loopback_port_normalize(value: Any) -> Any:
    if isinstance(value, str):
        return _LOOPBACK_RE.sub("127.0.0.1:<loopback-port>", value)
    return value


def _jsonable(value: Any) -> Any:
    if isinstance(value, bytes):
        return {"$blob": {"bytes": len(value), "sha256": hashlib.sha256(value).hexdigest()}}
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    return value


def _canon(value: Any) -> str:
    return json.dumps(_jsonable(value), sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def _digest(value: Any, length: int = 16) -> str:
    return hashlib.sha256(_canon(value).encode("utf-8")).hexdigest()[:length]


def _quoted(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _render(value: Any) -> str:
    if isinstance(value, tuple):
        return "(" + ", ".join(_render(v) for v in value) + ")"
    if isinstance(value, str):
        text = value if len(value) <= 80 else value[:77] + "..."
        return repr(text)
    return repr(value)


def _semantic_id(entity: str, key: tuple) -> str:
    return f"{entity}:{_digest(key)}"


@dataclass
class TableDump:
    columns: list[str]
    primaryKey: list[str]
    rows: list[dict[str, Any]]


@dataclass(frozen=True)
class Difference:
    table: str
    semanticKey: str
    before: Any
    after: Any
    reason: str


@dataclass
class EntityMap:
    before: dict[str, dict[str, str]] = field(default_factory=dict)
    after: dict[str, dict[str, str]] = field(default_factory=dict)

    def lookup(self, entity: str, raw_id: Any, side: str) -> str | None:
        mapping = self.before if side == "before" else self.after
        return mapping.get(entity, {}).get(str(raw_id))


@dataclass
class DatabaseDump:
    tables: dict[str, TableDump]
    schema: dict[str, dict[str, Any]] = field(default_factory=dict)
    label: str = ""


@dataclass
class Verdict:
    equal: bool
    differences: list[Difference]
    before_label: str = ""
    after_label: str = ""
    tables: dict[str, dict[str, Any]] = field(default_factory=dict)
    derived_tables: list[str] = field(default_factory=list)
    entity_map: EntityMap | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "equal": self.equal,
            "before": self.before_label,
            "after": self.after_label,
            "differenceCount": len(self.differences),
            "differences": [
                {
                    "table": d.table,
                    "semanticKey": d.semanticKey,
                    "before": _jsonable(d.before),
                    "after": _jsonable(d.after),
                    "reason": d.reason,
                }
                for d in self.differences
            ],
            "tables": self.tables,
            "derivedTables": self.derived_tables,
            "normalizationRules": {
                "loopbackFixturePort": LOOPBACK_FIXTURE_PORT_RULE,
                "taskIdempotency": TASK_IDEMPOTENCY_RULE,
            },
        }

    def summary(self) -> str:
        lines = []
        if self.equal:
            lines.append(
                f"EQUAL: 0 differences across {len(self.tables)} compared tables "
                f"({self.before_label} vs {self.after_label})"
            )
        else:
            touched = sorted({d.table for d in self.differences})
            lines.append(
                f"DIFFER: {len(self.differences)} difference(s) in {len(touched)} table(s) "
                f"({self.before_label} vs {self.after_label})"
            )
            for name in touched:
                count = sum(1 for d in self.differences if d.table == name)
                lines.append(f"  {name}: {count}")
        if self.derived_tables:
            lines.append(
                "  derived FTS shadow rows not compared (logical rows compared "
                f"via search_chunks): {', '.join(self.derived_tables)}"
            )
        return "\n".join(lines)


@dataclass(frozen=True)
class TableRule:
    columns: tuple[str, ...]
    primary_key: tuple[str, ...] = ()
    entity: str | None = None
    id_column: str | None = None
    semantic_key: Callable[..., tuple] | None = None
    key_columns: tuple[str, ...] = ()
    multiset: bool = False
    timestamps: frozenset[str] = frozenset()
    durations: frozenset[str] = frozenset()
    ports: frozenset[str] = frozenset()
    references: dict[str, str] = field(default_factory=dict)
    derived: bool = False


def _ref(side: "_Side", entity: str, raw: Any) -> Any:
    if raw in ("", None):
        return raw
    key = side.final_key(entity, raw)
    if key is None:
        return f"<unmapped:{entity}:{raw}>"
    return _semantic_id(entity, key)


def _content_key(side: "_Side", row: dict[str, Any]) -> tuple:
    url = row.get("canonical_url") or ""
    if url:
        return ("content_url", loopback_port_normalize(url))
    return (
        "content_title",
        row.get("content_type"),
        row.get("title"),
        row.get("author"),
        loopback_port_normalize(row.get("source") or ""),
    )


def _version_key(side: "_Side", row: dict[str, Any]) -> tuple:
    return ("version", _ref(side, "content_items", row.get("content_id")), row.get("ordinal"))


def _block_key(side: "_Side", row: dict[str, Any]) -> tuple:
    return ("block", _ref(side, "content_versions", row.get("version_id")), row.get("block_index"))


def _resource_key(side: "_Side", row: dict[str, Any]) -> tuple:
    raw = row.get("resource_id")
    kind = row.get("kind")
    linked: tuple | None = None
    if kind == "content_item":
        key = side.final_key("content_items", raw)
        linked = ("content_item", key) if key is not None else None
    elif kind == "note":
        note = side.row_by_column("notes", "resource_id", raw)
        if note is not None:
            linked = ("note", side.final_key("notes", note.get("note_id")))
    elif kind == "summary":
        key = side.final_key("summaries", raw)
        linked = ("summary", key) if key is not None else None
    elif kind == "passage":
        key = side.final_key("passages", raw)
        linked = ("passage", key) if key is not None else None
    elif kind == "highlight":
        key = side.final_key("highlights", raw)
        linked = ("highlight", key) if key is not None else None
    if linked is None:
        linked = ("unlinked", raw)
    return ("resource", kind, linked)


def _tag_key(side: "_Side", row: dict[str, Any]) -> tuple:
    merged = row.get("merged_into_tag_id")
    merged_key: Any = ""
    if merged:
        base = side.base_key("tags", merged)
        merged_key = _semantic_id("tags", base) if base is not None else f"<unmapped:tags:{merged}>"
    return ("tag", row.get("canonical_name"), bool(merged), merged_key)


def _task_key(side: "_Side", row: dict[str, Any]) -> tuple:
    raw = row.get("task_id")
    task_input = side.row_by_column("agent_task_inputs", "task_id", raw)
    input_fp: Any = None
    if task_input is not None:
        input_fp = (
            task_input.get("question"),
            _ref(side, "text_blocks", task_input.get("selection_block_id")),
            task_input.get("selection_quote"),
            task_input.get("selection_start"),
            task_input.get("selection_end"),
        )
    return (
        "task",
        row.get("kind"),
        row.get("agent_id"),
        row.get("provider"),
        row.get("model"),
        row.get("language"),
        _ref(side, "content_items", row.get("content_id")),
        _ref(side, "agent_tasks", row.get("parent_task_id")),
        _ref(side, "resources", row.get("result_resource_id")),
        input_fp,
    )


def _fingerprint_key(table: str) -> Callable[..., tuple]:
    label = {
        "chat_messages": "chat_message",
        "reading_events": "reading_event",
        "tag_audit": "tag_audit",
    }.get(table, table)

    def key(side: "_Side", row: dict[str, Any]) -> tuple:
        return (label, _digest(side.prelim_row(table, row)))

    return key


TS = frozenset
REGISTRY: dict[str, TableRule] = {
    "schema_migrations": TableRule(
        columns=("version", "applied_at_ms"), primary_key=("version",),
        key_columns=("version",), timestamps=TS({"applied_at_ms"}),
    ),
    "settings": TableRule(
        columns=("key", "value", "updated_at_ms"), primary_key=("key",),
        key_columns=("key",), timestamps=TS({"updated_at_ms"}),
    ),
    "content_items": TableRule(
        columns=("content_id", "content_type", "title", "author", "source", "canonical_url",
                 "current_version_id", "reading_state", "completion_kind", "progress_bps",
                 "acquired_at_ms", "last_opened_at_ms", "completed_at_ms", "archived_at_ms",
                 "triaged_at_ms", "shortlisted_at_ms", "planned_for_ms", "updated_at_ms"),
        primary_key=("content_id",), entity="content_items", id_column="content_id",
        semantic_key=lambda side, row: _content_key(side, row),
        timestamps=TS({"acquired_at_ms", "last_opened_at_ms", "completed_at_ms", "archived_at_ms",
                       "triaged_at_ms", "shortlisted_at_ms", "updated_at_ms"}),
        ports=TS({"canonical_url", "source"}),
        references={"current_version_id": "content_versions"},
    ),
    "content_versions": TableRule(
        columns=("version_id", "content_id", "ordinal", "extraction_state", "original_hash",
                 "original_size", "original_media_type", "normalized_hash", "normalized_size",
                 "normalized_media_type", "parser", "sanitizer", "retrieval", "failure_code",
                 "failure_message", "created_at_ms", "finalized_at_ms"),
        primary_key=("version_id",), entity="content_versions", id_column="version_id",
        semantic_key=lambda side, row: _version_key(side, row),
        timestamps=TS({"created_at_ms", "finalized_at_ms"}),
        ports=TS({"retrieval"}),
        references={"content_id": "content_items"},
    ),
    "text_blocks": TableRule(
        columns=("block_id", "version_id", "content_id", "block_index", "start_char", "end_char",
                 "page", "anchor", "kind"),
        primary_key=("block_id",), entity="text_blocks", id_column="block_id",
        semantic_key=lambda side, row: _block_key(side, row),
        references={"version_id": "content_versions", "content_id": "content_items"},
    ),
    "search_chunks": TableRule(
        columns=("text", "block_id", "version_id", "content_id", "ordinal"),
        multiset=True,
        references={"block_id": "text_blocks", "version_id": "content_versions",
                    "content_id": "content_items"},
    ),
    "search_chunks_config": TableRule(columns=("k", "v"), primary_key=("k",), derived=True),
    "search_chunks_content": TableRule(
        columns=("id", "c0", "c1", "c2", "c3", "c4"), primary_key=("id",), derived=True),
    "search_chunks_data": TableRule(columns=("id", "block"), primary_key=("id",), derived=True),
    "search_chunks_docsize": TableRule(columns=("id", "sz"), primary_key=("id",), derived=True),
    "search_chunks_idx": TableRule(
        columns=("segid", "term", "pgno"), primary_key=("segid", "term"), derived=True),
    "reading_events": TableRule(
        columns=("event_id", "content_id", "kind", "at_ms", "state", "completion_kind",
                 "progress_bps", "archived", "shortlisted"),
        primary_key=("event_id",), entity="reading_events", id_column="event_id",
        semantic_key=_fingerprint_key("reading_events"), multiset=True,
        timestamps=TS({"at_ms"}), references={"content_id": "content_items"},
    ),
    "today_overrides": TableRule(
        columns=("content_id", "position", "hidden_at_ms", "updated_at_ms"),
        primary_key=("content_id",), key_columns=("content_id",),
        timestamps=TS({"hidden_at_ms", "updated_at_ms"}),
        references={"content_id": "content_items"},
    ),
    "agent_tasks": TableRule(
        columns=("task_id", "kind", "state", "agent_id", "provider", "model", "language",
                 "idempotency_key", "content_id", "parent_task_id", "result_resource_id",
                 "attempts", "error_code", "error_message", "created_at_ms", "updated_at_ms",
                 "started_at_ms", "first_result_ms", "runtime_provider", "runtime_model",
                 "runtime_response_model"),
        primary_key=("task_id",), entity="agent_tasks", id_column="task_id",
        semantic_key=lambda side, row: _task_key(side, row),
        timestamps=TS({"created_at_ms", "updated_at_ms", "started_at_ms"}),
        durations=TS({"first_result_ms"}),
        references={"content_id": "content_items", "parent_task_id": "agent_tasks",
                    "result_resource_id": "resources"},
    ),
    "agent_task_inputs": TableRule(
        columns=("task_id", "question", "selection_block_id", "selection_quote",
                 "selection_start", "selection_end"),
        primary_key=("task_id",), key_columns=("task_id",),
        references={"task_id": "agent_tasks", "selection_block_id": "text_blocks"},
    ),
    "reading_recommendations": TableRule(
        columns=("recommendation_id", "content_id", "task_id", "reason", "status",
                 "created_at_ms", "dismissed_at_ms"),
        primary_key=("recommendation_id",), entity="reading_recommendations",
        id_column="recommendation_id",
        semantic_key=lambda side, row: (
            "recommendation", _ref(side, "agent_tasks", row.get("task_id")),
            _ref(side, "content_items", row.get("content_id"))),
        timestamps=TS({"created_at_ms", "dismissed_at_ms"}),
        references={"content_id": "content_items", "task_id": "agent_tasks"},
    ),
    "relations": TableRule(
        columns=("relation_id", "from_resource_id", "to_resource_id", "relation_type",
                 "from_version_id", "to_version_id", "rationale", "evidence", "origin",
                 "status", "task_id", "created_at_ms", "updated_at_ms"),
        primary_key=("relation_id",), entity="relations", id_column="relation_id",
        semantic_key=lambda side, row: (
            "relation", _ref(side, "resources", row.get("from_resource_id")),
            _ref(side, "resources", row.get("to_resource_id")), row.get("relation_type"),
            _ref(side, "content_versions", row.get("from_version_id")),
            _ref(side, "content_versions", row.get("to_version_id"))),
        timestamps=TS({"created_at_ms", "updated_at_ms"}),
        references={"from_resource_id": "resources", "to_resource_id": "resources",
                    "from_version_id": "content_versions", "to_version_id": "content_versions",
                    "task_id": "agent_tasks"},
    ),
    "relation_dismissals": TableRule(
        columns=("from_resource_id", "to_resource_id", "relation_type", "from_version_id",
                 "to_version_id", "dismissed_at_ms"),
        primary_key=("from_resource_id", "to_resource_id", "relation_type", "from_version_id",
                     "to_version_id"),
        key_columns=("from_resource_id", "to_resource_id", "relation_type", "from_version_id",
                     "to_version_id"),
        timestamps=TS({"dismissed_at_ms"}),
        references={"from_resource_id": "resources", "to_resource_id": "resources",
                    "from_version_id": "content_versions", "to_version_id": "content_versions"},
    ),
    "relation_citations": TableRule(
        columns=("relation_id", "side", "ordinal", "version_id", "block_id", "quote",
                 "start_char", "end_char", "page"),
        primary_key=("relation_id", "side", "ordinal"),
        key_columns=("relation_id", "side", "ordinal"),
        references={"relation_id": "relations", "version_id": "content_versions",
                    "block_id": "text_blocks"},
    ),
    "tags": TableRule(
        columns=("tag_id", "canonical_name", "origin", "created_at_ms", "merged_into_tag_id",
                 "merged_at_ms"),
        primary_key=("tag_id",), entity="tags", id_column="tag_id",
        semantic_key=lambda side, row: _tag_key(side, row),
        timestamps=TS({"created_at_ms", "merged_at_ms"}),
        references={"merged_into_tag_id": "tags"},
    ),
    "tag_aliases": TableRule(
        columns=("name", "tag_id", "origin", "merge_id", "origin_tag_id", "created_at_ms"),
        primary_key=("name",), key_columns=("name",),
        timestamps=TS({"created_at_ms"}),
        references={"tag_id": "tags", "merge_id": "tag_merges", "origin_tag_id": "tags"},
    ),
    "tag_assignments": TableRule(
        columns=("assignment_id", "tag_id", "resource_id", "origin", "reason", "task_id",
                 "merge_id", "merge_role", "created_at_ms"),
        primary_key=("assignment_id",), entity="tag_assignments", id_column="assignment_id",
        semantic_key=lambda side, row: (
            "tag_assignment", _ref(side, "tags", row.get("tag_id")),
            _ref(side, "resources", row.get("resource_id"))),
        timestamps=TS({"created_at_ms"}),
        references={"tag_id": "tags", "resource_id": "resources", "task_id": "agent_tasks",
                    "merge_id": "tag_merges"},
    ),
    "tag_merges": TableRule(
        columns=("merge_id", "source_tag_id", "target_tag_id", "source_name", "target_name",
                 "origin", "moved_count", "duplicate_count", "created_at_ms", "undone_at_ms",
                 "superseded_at_ms"),
        primary_key=("merge_id",), entity="tag_merges", id_column="merge_id",
        semantic_key=lambda side, row: (
            "tag_merge", _ref(side, "tags", row.get("source_tag_id")),
            _ref(side, "tags", row.get("target_tag_id")),
            row.get("source_name"), row.get("target_name")),
        timestamps=TS({"created_at_ms", "undone_at_ms", "superseded_at_ms"}),
        references={"source_tag_id": "tags", "target_tag_id": "tags"},
    ),
    "tag_audit": TableRule(
        columns=("audit_id", "tag_id", "merge_id", "action", "origin", "before", "after",
                 "created_at_ms"),
        primary_key=("audit_id",), entity="tag_audit", id_column="audit_id",
        semantic_key=_fingerprint_key("tag_audit"), multiset=True,
        timestamps=TS({"created_at_ms"}),
        references={"tag_id": "tags", "merge_id": "tag_merges"},
    ),
    "tag_pins": TableRule(
        columns=("tag_id", "pinned_at_ms"), primary_key=("tag_id",),
        key_columns=("tag_id",), timestamps=TS({"pinned_at_ms"}),
        references={"tag_id": "tags"},
    ),
    "tag_delete_proposals": TableRule(
        columns=("proposal_id", "task_id", "tag_id", "tag_name", "reason", "created_at_ms",
                 "resolved_at_ms"),
        primary_key=("proposal_id",), entity="tag_delete_proposals", id_column="proposal_id",
        semantic_key=lambda side, row: (
            "tag_proposal", _ref(side, "agent_tasks", row.get("task_id")),
            _ref(side, "tags", row.get("tag_id"))),
        timestamps=TS({"created_at_ms", "resolved_at_ms"}),
        references={"task_id": "agent_tasks", "tag_id": "tags"},
    ),
    "resources": TableRule(
        columns=("resource_id", "kind", "created_at_ms"),
        primary_key=("resource_id",), entity="resources", id_column="resource_id",
        semantic_key=lambda side, row: _resource_key(side, row),
        timestamps=TS({"created_at_ms"}),
    ),
    "notes": TableRule(
        columns=("note_id", "resource_id", "content_id", "title", "markdown", "revision",
                 "created_at_ms", "updated_at_ms"),
        primary_key=("note_id",), entity="notes", id_column="note_id",
        semantic_key=lambda side, row: (
            "note", _ref(side, "content_items", row.get("content_id")), row.get("title")),
        timestamps=TS({"created_at_ms", "updated_at_ms"}),
        references={"resource_id": "resources", "content_id": "content_items"},
    ),
    "note_links": TableRule(
        columns=("note_id", "resource_id", "created_at_ms"),
        primary_key=("note_id", "resource_id"), key_columns=("note_id", "resource_id"),
        timestamps=TS({"created_at_ms"}),
        references={"note_id": "notes", "resource_id": "resources"},
    ),
    "note_revisions": TableRule(
        columns=("note_id", "revision", "parent_revision", "title", "markdown", "origin",
                 "task_id", "created_at_ms"),
        primary_key=("note_id", "revision"), key_columns=("note_id", "revision"),
        timestamps=TS({"created_at_ms"}),
        references={"note_id": "notes", "task_id": "agent_tasks"},
    ),
    "summaries": TableRule(
        columns=("summary_resource_id", "content_id", "task_id", "version", "agent_id",
                 "model_id", "language", "partial", "coverage", "created_at_ms"),
        primary_key=("summary_resource_id",), entity="summaries",
        id_column="summary_resource_id",
        semantic_key=lambda side, row: (
            "summary", _ref(side, "content_items", row.get("content_id")), row.get("version")),
        timestamps=TS({"created_at_ms"}),
        references={"summary_resource_id": "summaries", "content_id": "content_items",
                    "task_id": "agent_tasks"},
    ),
    "summary_claims": TableRule(
        columns=("summary_resource_id", "ordinal", "text"),
        primary_key=("summary_resource_id", "ordinal"),
        key_columns=("summary_resource_id", "ordinal"),
        references={"summary_resource_id": "summaries"},
    ),
    "summary_citations": TableRule(
        columns=("summary_resource_id", "claim_ordinal", "ordinal", "version_id", "block_id",
                 "quote", "start_char", "end_char", "page"),
        primary_key=("summary_resource_id", "claim_ordinal", "ordinal"),
        key_columns=("summary_resource_id", "claim_ordinal", "ordinal"),
        references={"summary_resource_id": "summaries", "version_id": "content_versions",
                    "block_id": "text_blocks"},
    ),
    "passages": TableRule(
        columns=("resource_id", "content_id", "version_id", "block_id", "quote", "start_char",
                 "end_char", "page", "created_at_ms"),
        primary_key=("resource_id",), entity="passages", id_column="resource_id",
        semantic_key=lambda side, row: (
            "passage", _ref(side, "content_items", row.get("content_id")),
            _ref(side, "content_versions", row.get("version_id")),
            _ref(side, "text_blocks", row.get("block_id")),
            row.get("start_char"), row.get("end_char")),
        timestamps=TS({"created_at_ms"}),
        references={"resource_id": "resources", "content_id": "content_items",
                    "version_id": "content_versions", "block_id": "text_blocks"},
    ),
    "highlights": TableRule(
        columns=("resource_id", "content_id", "version_id", "block_id", "quote", "start_char",
                 "end_char", "page", "created_at_ms"),
        primary_key=("resource_id",), entity="highlights", id_column="resource_id",
        semantic_key=lambda side, row: (
            "highlight", _ref(side, "content_items", row.get("content_id")),
            _ref(side, "content_versions", row.get("version_id")),
            _ref(side, "text_blocks", row.get("block_id")),
            row.get("start_char"), row.get("end_char")),
        timestamps=TS({"created_at_ms"}),
        references={"resource_id": "resources", "content_id": "content_items",
                    "version_id": "content_versions", "block_id": "text_blocks"},
    ),
    "chat_messages": TableRule(
        columns=("message_id", "content_id", "task_id", "role", "text", "agent_id", "model_id",
                 "language", "created_at_ms"),
        primary_key=("message_id",), entity="chat_messages", id_column="message_id",
        semantic_key=_fingerprint_key("chat_messages"), multiset=True,
        timestamps=TS({"created_at_ms"}),
        references={"content_id": "content_items", "task_id": "agent_tasks"},
    ),
    "chat_citations": TableRule(
        columns=("message_id", "ordinal", "version_id", "block_id", "quote", "start_char",
                 "end_char", "page"),
        primary_key=("message_id", "ordinal"), key_columns=("message_id", "ordinal"),
        references={"message_id": "chat_messages", "version_id": "content_versions",
                    "block_id": "text_blocks"},
    ),
    "saved_views": TableRule(
        columns=("view_id", "name", "content_type", "reading_state", "tag_id", "sort",
                 "pinned_at_ms", "created_at_ms", "updated_at_ms"),
        primary_key=("view_id",), entity="saved_views", id_column="view_id",
        semantic_key=lambda side, row: ("saved_view", str(row.get("name") or "").lower()),
        timestamps=TS({"pinned_at_ms", "created_at_ms", "updated_at_ms"}),
        references={"tag_id": "tags"},
    ),
    "content_version_aliases": TableRule(
        columns=("version_id", "alias"), primary_key=("version_id", "alias"),
        key_columns=("version_id", "alias"), ports=TS({"alias"}),
        references={"version_id": "content_versions"},
    ),
}


class _Side:
    def __init__(self, dump: DatabaseDump):
        self.dump = dump
        self.maps: dict[str, dict[str, tuple]] = {}
        self._base: dict[tuple[str, str], tuple] = {}
        self._base_busy: set[tuple[str, str]] = set()
        self._finalizing: set[str] = set()
        self._indexes: dict[tuple[str, str], dict[str, dict[str, Any]]] = {}

    def rows(self, table: str) -> list[dict[str, Any]]:
        dump = self.dump.tables.get(table)
        return dump.rows if dump else []

    def row_by_column(self, table: str, column: str, value: Any) -> dict[str, Any] | None:
        cache_key = (table, column)
        if cache_key not in self._indexes:
            index: dict[str, dict[str, Any]] = {}
            for row in self.rows(table):
                index.setdefault(str(row.get(column)), row)
            self._indexes[cache_key] = index
        return self._indexes[cache_key].get(str(value))

    def _entity_table(self, entity: str) -> str | None:
        for name, rule in REGISTRY.items():
            if rule.entity == entity:
                return name
        return None

    def base_key(self, entity: str, raw_id: Any) -> tuple | None:
        if raw_id in ("", None):
            return None
        cache_key = (entity, str(raw_id))
        if cache_key in self._base:
            return self._base[cache_key]
        table = self._entity_table(entity)
        rule = REGISTRY.get(table) if table else None
        if rule is None or rule.semantic_key is None or rule.id_column is None:
            return None
        row = self.row_by_column(table, rule.id_column, raw_id)
        if row is None:
            return None
        if cache_key in self._base_busy:
            return ("cycle", entity, str(raw_id))
        self._base_busy.add(cache_key)
        try:
            produced = rule.semantic_key(self, row)
        finally:
            self._base_busy.discard(cache_key)
        self._base[cache_key] = produced
        return produced

    def finalize(self, entity: str) -> None:
        if entity in self.maps or entity in self._finalizing:
            return
        table = self._entity_table(entity)
        rule = REGISTRY.get(table) if table else None
        if rule is None or rule.id_column is None:
            self.maps[entity] = {}
            return
        self._finalizing.add(entity)
        try:
            groups: dict[tuple, list[dict[str, Any]]] = {}
            for row in self.rows(table):
                base = self.base_key(entity, row.get(rule.id_column))
                if base is not None:
                    groups.setdefault(base, []).append(row)
            mapping: dict[str, tuple] = {}
            for base, group in groups.items():
                if len(group) == 1:
                    mapping[str(group[0].get(rule.id_column))] = base
                else:
                    ordered = sorted(group, key=lambda r: _canon(self.prelim_row(table, r)))
                    for rank, row in enumerate(ordered):
                        mapping[str(row.get(rule.id_column))] = base + (rank,)
            self.maps[entity] = mapping
        finally:
            self._finalizing.discard(entity)

    def final_key(self, entity: str, raw_id: Any) -> tuple | None:
        if raw_id in ("", None):
            return None
        if entity in self._finalizing:
            return self.base_key(entity, raw_id)
        self.finalize(entity)
        return self.maps.get(entity, {}).get(str(raw_id))

    def _value(self, table: str, rule: TableRule | None, column: str, value: Any) -> Any:
        if rule is not None and column in rule.timestamps:
            return ABSENT if value is None else PRESENT
        if rule is not None and column in rule.durations:
            return ABSENT if value in (None, 0, "", "0") else PRESENT
        entity = rule.references.get(column) if rule else None
        if entity is not None:
            return _ref(self, entity, value)
        if rule is not None and column in rule.ports:
            return loopback_port_normalize(value)
        return value

    def normalize_row(self, table: str, row: dict[str, Any]) -> dict[str, Any]:
        rule = REGISTRY.get(table)
        out: dict[str, Any] = {}
        for column in row:
            if rule is not None and column == rule.id_column and rule.entity:
                key = self.final_key(rule.entity, row.get(column))
                out[column] = _semantic_id(rule.entity, key) if key is not None else row.get(column)
            elif column == "idempotency_key" and table == "agent_tasks":
                raw_idem = row.get(column)
                prefix = str(raw_idem).split(":", 1)[0] if raw_idem and ":" in str(raw_idem) else ""
                key = self.final_key("agent_tasks", row.get("task_id"))
                out[column] = f"{prefix}:{_digest(key)}" if key is not None else f"{prefix}:<unmapped>"
            else:
                out[column] = self._value(table, rule, column, row.get(column))
        return out

    def prelim_row(self, table: str, row: dict[str, Any]) -> dict[str, Any]:
        rule = REGISTRY.get(table)
        out: dict[str, Any] = {}
        for column in row:
            if rule is not None and column == rule.id_column:
                continue
            if rule is not None and rule.references.get(column) == "resources" \
                    and table in ("notes", "summaries", "passages", "highlights"):
                continue
            if column == "idempotency_key" and table == "agent_tasks":
                raw = row.get(column)
                prefix = str(raw).split(":", 1)[0] if raw and ":" in str(raw) else ""
                out[column] = f"{prefix}:<semantic>"
                continue
            out[column] = self._value(table, rule, column, row.get(column))
        return out


def _load_dump(path: Path) -> DatabaseDump:
    uri = "file:" + urllib.parse.quote(str(path)) + "?mode=ro"
    con = sqlite3.connect(uri, uri=True)
    try:
        schema: dict[str, dict[str, Any]] = {}
        for typ, name, tbl_name, sql in con.execute(
            "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name"
        ):
            normalized_sql = " ".join((sql or "").split()).rstrip(";")
            schema[f"{typ}:{name}"] = {
                "type": typ, "name": name, "tbl_name": tbl_name, "sql": normalized_sql,
            }
        tables: dict[str, TableDump] = {}
        names = [r[0] for r in con.execute(
            "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
        for name in names:
            info = con.execute(f"PRAGMA table_info({_quoted(name)})").fetchall()
            columns = [c[1] for c in info]
            pk = [c[1] for c in sorted((c for c in info if c[5]), key=lambda c: c[5])]
            order = ", ".join(_quoted(c) for c in pk) if pk else "rowid"
            rows = []
            for record in con.execute(f"SELECT * FROM {_quoted(name)} ORDER BY {order}"):
                rows.append({col: _jsonable(val) for col, val in zip(columns, record)})
            tables[name] = TableDump(columns=columns, primaryKey=pk, rows=rows)
        return DatabaseDump(tables=tables, schema=schema, label=str(path))
    finally:
        con.close()


def load_database(path: str | Path) -> DatabaseDump:
    return _load_dump(Path(path).resolve())


def _row_key(side: _Side, table: str, rule: TableRule, normalized: dict[str, Any], raw_row: dict[str, Any]) -> tuple:
    if rule.entity and rule.id_column:
        key = side.final_key(rule.entity, raw_row.get(rule.id_column))
        if key is not None:
            return key
    return tuple(normalized.get(col) for col in rule.key_columns) if rule.key_columns else (
        _digest(normalized),
    )


def compare_dumps(before: DatabaseDump, after: DatabaseDump) -> Verdict:
    before_label = before.label
    after_label = after.label
    sides = {"before": _Side(before), "after": _Side(after)}
    for side in sides.values():
        for rule in REGISTRY.values():
            if rule.entity:
                side.finalize(rule.entity)

    differences: list[Difference] = []
    tables_info: dict[str, dict[str, Any]] = {}
    derived_tables: list[str] = []

    for table in sorted(set(before.tables) | set(after.tables)):
        b_dump = before.tables.get(table)
        a_dump = after.tables.get(table)
        info = {
            "rowsBefore": len(b_dump.rows) if b_dump else 0,
            "rowsAfter": len(a_dump.rows) if a_dump else 0,
            "differences": 0,
        }
        tables_info[table] = info

        def add(diff: Difference) -> None:
            differences.append(diff)
            info["differences"] += 1

        if b_dump is None or a_dump is None:
            add(Difference(
                table=table, semanticKey="",
                before={"columns": b_dump.columns, "primaryKey": b_dump.primaryKey} if b_dump else None,
                after={"columns": a_dump.columns, "primaryKey": a_dump.primaryKey} if a_dump else None,
                reason="schema_mismatch",
            ))
            continue
        rule = REGISTRY.get(table)
        if rule is None:
            add(Difference(
                table=table, semanticKey="",
                before={"columns": b_dump.columns, "primaryKey": b_dump.primaryKey, "rows": len(b_dump.rows)},
                after={"columns": a_dump.columns, "primaryKey": a_dump.primaryKey, "rows": len(a_dump.rows)},
                reason="unregistered_table",
            ))
            continue
        if set(b_dump.columns) != set(rule.columns) or list(rule.primary_key) != b_dump.primaryKey \
                or set(a_dump.columns) != set(rule.columns) or list(rule.primary_key) != a_dump.primaryKey:
            add(Difference(
                table=table, semanticKey="",
                before={"columns": b_dump.columns, "primaryKey": b_dump.primaryKey},
                after={"columns": a_dump.columns, "primaryKey": a_dump.primaryKey},
                reason="schema_mismatch",
            ))
            if set(b_dump.columns) != set(a_dump.columns):
                continue
        if rule.derived:
            derived_tables.append(table)
            continue
        if set(b_dump.columns) != set(a_dump.columns):
            continue

        b_side, a_side = sides["before"], sides["after"]
        if rule.multiset:
            b_rows = [b_side.normalize_row(table, r) for r in b_dump.rows]
            a_rows = [a_side.normalize_row(table, r) for r in a_dump.rows]
            b_counts = Counter(_canon(r) for r in b_rows)
            a_counts = Counter(_canon(r) for r in a_rows)
            b_by_canon = {_canon(r): r for r in b_rows}
            a_by_canon = {_canon(r): r for r in a_rows}
            for canon in sorted(set(b_counts) | set(a_counts)):
                delta = b_counts.get(canon, 0) - a_counts.get(canon, 0)
                representative = b_by_canon.get(canon) or a_by_canon.get(canon)
                sem_key = f"{table}:{_digest(representative)}"
                for _ in range(delta):
                    add(Difference(table, sem_key, representative, None, "row_missing_after"))
                for _ in range(-delta):
                    add(Difference(table, sem_key, None, representative, "row_missing_before"))
            continue

        def indexed(side: _Side, dump: TableDump) -> dict[tuple, dict[str, Any]]:
            groups: dict[tuple, list[dict[str, Any]]] = {}
            for raw in dump.rows:
                normalized = side.normalize_row(table, raw)
                key = _row_key(side, table, rule, normalized, raw)
                groups.setdefault(key, []).append(normalized)
            result: dict[tuple, dict[str, Any]] = {}
            for key, group in groups.items():
                if len(group) == 1:
                    result[key] = group[0]
                else:
                    for rank, normalized in enumerate(sorted(group, key=_canon)):
                        result[key + (f"dup{rank}",)] = normalized
            return result

        b_index = indexed(b_side, b_dump)
        a_index = indexed(a_side, a_dump)
        for key in sorted(set(b_index) | set(a_index), key=lambda k: _canon(k)):
            sem_key = f"{table}{_render(key)}"
            if key not in a_index:
                add(Difference(table, sem_key, b_index[key], None, "row_missing_after"))
            elif key not in b_index:
                add(Difference(table, sem_key, None, a_index[key], "row_missing_before"))
            else:
                b_row, a_row = b_index[key], a_index[key]
                changed = [c for c in b_row if b_row.get(c) != a_row.get(c)]
                if changed:
                    add(Difference(
                        table, sem_key,
                        {c: b_row.get(c) for c in changed},
                        {c: a_row.get(c) for c in changed},
                        "row_changed",
                    ))

    schema_keys = set(before.schema) | set(after.schema)
    for key in sorted(schema_keys):
        b_obj = before.schema.get(key)
        a_obj = after.schema.get(key)
        if b_obj != a_obj:
            obj = b_obj or a_obj
            differences.append(Difference(
                table=obj["tbl_name"], semanticKey=f"schema:{key}",
                before=b_obj["sql"] if b_obj else None,
                after=a_obj["sql"] if a_obj else None,
                reason="schema_mismatch",
            ))
            if obj["tbl_name"] in tables_info:
                tables_info[obj["tbl_name"]]["differences"] += 1

    differences.sort(key=lambda d: (d.table, d.semanticKey, d.reason, _canon(d.before), _canon(d.after)))

    entity_map = EntityMap()
    for entity in sorted({r.entity for r in REGISTRY.values() if r.entity}):
        entity_map.before[entity] = {
            raw: _semantic_id(entity, key)
            for raw, key in sorted(sides["before"].maps.get(entity, {}).items())
        }
        entity_map.after[entity] = {
            raw: _semantic_id(entity, key)
            for raw, key in sorted(sides["after"].maps.get(entity, {}).items())
        }

    return Verdict(
        equal=not differences,
        differences=differences,
        before_label=before_label,
        after_label=after_label,
        tables=tables_info,
        derived_tables=sorted(derived_tables),
        entity_map=entity_map,
    )


def compare_databases(before_path: str | Path, after_path: str | Path) -> Verdict:
    return compare_dumps(load_database(before_path), load_database(after_path))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compare two SQLite databases for semantic equivalence.")
    parser.add_argument("before")
    parser.add_argument("after")
    parser.add_argument("--json-only", action="store_true", help="print only the JSON verdict")
    parser.add_argument("--json-out", help="also write the JSON verdict to this file")
    args = parser.parse_args(argv)
    try:
        verdict = compare_databases(args.before, args.after)
    except (OSError, sqlite3.Error) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    payload = json.dumps(verdict.to_dict(), indent=2, sort_keys=True, ensure_ascii=False)
    if not args.json_only:
        print(verdict.summary())
    print(payload)
    if args.json_out:
        Path(args.json_out).write_text(payload + "\n", encoding="utf-8")
    return 0 if verdict.equal else 1


if __name__ == "__main__":
    raise SystemExit(main())
