import hashlib
import json
import sqlite3
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

from tools.migration import compare_sqlite as cmp

INT_COLUMNS = {
    "ordinal", "page", "version", "revision", "parent_revision", "block_index",
    "position", "attempts", "partial", "archived", "shortlisted", "selection_start",
    "selection_end", "progress_bps", "moved_count", "duplicate_count", "start_char",
    "end_char", "claim_ordinal", "id", "k", "sz", "segid", "pgno",
}


def _is_int(column: str) -> bool:
    return (
        column in INT_COLUMNS
        or column.endswith("_ms")
        or column.endswith("_bps")
        or column.endswith("_count")
        or column.endswith("_char")
    )


def _defaults(table: str) -> dict:
    row = {}
    for column in cmp.REGISTRY[table].columns:
        if column.endswith("_ms"):
            row[column] = 1000
        elif _is_int(column):
            row[column] = 0
        else:
            row[column] = ""
    return row


def make_db(path: Path, tables: list[str], rows: dict[str, list[dict]], extra_sql: list[str] | None = None) -> Path:
    path.unlink(missing_ok=True)
    con = sqlite3.connect(str(path))
    try:
        for table in tables:
            rule = cmp.REGISTRY[table]
            if table == "search_chunks":
                con.execute(
                    "CREATE VIRTUAL TABLE search_chunks USING fts5("
                    "text, block_id UNINDEXED, version_id UNINDEXED, "
                    "content_id UNINDEXED, ordinal UNINDEXED)"
                )
                continue
            cols = ", ".join(
                f'"{c}" {"INTEGER" if _is_int(c) else "TEXT"}' for c in rule.columns
            )
            pk = f", PRIMARY KEY ({', '.join(rule.primary_key)})" if rule.primary_key else ""
            con.execute(f'CREATE TABLE "{table}" ({cols}{pk})')
        for table, table_rows in rows.items():
            rule = cmp.REGISTRY[table]
            for overrides in table_rows:
                row = {**_defaults(table), **overrides}
                cols = list(rule.columns)
                con.execute(
                    f'INSERT INTO "{table}" ({", ".join(cols)}) VALUES ({", ".join("?" * len(cols))})',
                    [row[c] for c in cols],
                )
        for stmt in extra_sql or []:
            con.execute(stmt)
        con.commit()
    finally:
        con.close()
    return path


def content(cid="c1", url="http://127.0.0.1:1111/a", **kw):
    return {"content_id": cid, "content_type": "blog", "title": "Title A",
            "canonical_url": url, "source": url, **kw}


def version(vid="v1", cid="c1", **kw):
    return {"version_id": vid, "content_id": cid, "ordinal": 1,
            "extraction_state": "succeeded", "retrieval": '{"fetch_url": "http://127.0.0.1:1111/a"}', **kw}


def block(bid="b1", vid="v1", cid="c1", **kw):
    return {"block_id": bid, "version_id": vid, "content_id": cid, "block_index": 0,
            "start_char": 0, "end_char": 10, "anchor": "quoted", **kw}


class CompareSqliteTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def db(self, name, tables, rows, extra_sql=None):
        return make_db(self.dir / name, tables, rows, extra_sql)

    def test_identical_databases_compare_equal(self):
        tables = ["content_items", "content_versions", "text_blocks"]
        rows = {"content_items": [content()], "content_versions": [version()],
                "text_blocks": [block()]}
        before = self.db("before.db", tables, rows)
        after = self.db("after.db", tables, rows)
        verdict = cmp.compare_databases(before, after)
        self.assertTrue(verdict.equal, verdict.summary())
        self.assertEqual(verdict.differences, [])
        self.assertTrue(cmp.compare_databases(before, before).equal)

    def test_different_generated_ids_map_consistently(self):
        tables = ["content_items", "content_versions", "text_blocks", "resources",
                  "tags", "tag_assignments"]
        before_rows = {
            "content_items": [content("c1")],
            "content_versions": [version("v1", "c1")],
            "text_blocks": [block("b1", "v1", "c1")],
            "resources": [{"resource_id": "c1", "kind": "content_item"}],
            "tags": [{"tag_id": "t1", "canonical_name": "python"}],
            "tag_assignments": [{"assignment_id": "a1", "tag_id": "t1", "resource_id": "c1",
                                 "origin": "human", "merge_role": ""}],
        }
        after_rows = {
            "content_items": [content("zz9", url="http://127.0.0.1:2222/a")],
            "content_versions": [version("vv9", "zz9", retrieval='{"fetch_url": "http://127.0.0.1:2222/a"}')],
            "text_blocks": [block("bb9", "vv9", "zz9")],
            "resources": [{"resource_id": "zz9", "kind": "content_item"}],
            "tags": [{"tag_id": "tt9", "canonical_name": "python"}],
            "tag_assignments": [{"assignment_id": "aa9", "tag_id": "tt9", "resource_id": "zz9",
                                 "origin": "human", "merge_role": ""}],
        }
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, after_rows))
        self.assertTrue(verdict.equal, verdict.summary())
        mapping = verdict.entity_map
        self.assertIsNotNone(mapping)
        self.assertEqual(mapping.lookup("content_items", "c1", "before"),
                         mapping.lookup("content_items", "zz9", "after"))
        self.assertEqual(mapping.lookup("tags", "t1", "before"),
                         mapping.lookup("tags", "tt9", "after"))

    def test_inconsistent_id_mapping_is_detected(self):
        tables = ["content_items", "content_versions", "text_blocks"]
        before_rows = {
            "content_items": [content("c1", url="http://example.com/a"),
                              content("c2", url="http://example.com/b", title="Title B")],
            "content_versions": [version("v1", "c1", retrieval="{}"), version("v2", "c2", retrieval="{}")],
            "text_blocks": [block("b1", "v1", "c1"), block("b2", "v2", "c2", block_index=0)],
        }
        after_rows = {
            "content_items": [content("c1", url="http://example.com/a"),
                              content("c2", url="http://example.com/b", title="Title B")],
            "content_versions": [version("v1", "c2", retrieval="{}"), version("v2", "c1", retrieval="{}")],
            "text_blocks": [block("b1", "v1", "c1"), block("b2", "v2", "c2")],
        }
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, after_rows))
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.table == "text_blocks" for d in verdict.differences))

    def test_timestamps_and_durations_use_allowlist(self):
        tables = ["content_items", "agent_tasks"]
        before_rows = {
            "content_items": [content(last_opened_at_ms=5000, planned_for_ms=777)],
            "agent_tasks": [{"task_id": "tk1", "kind": "summarize", "state": "succeeded",
                             "content_id": "c1", "idempotency_key": "summary:aaaa",
                             "created_at_ms": 1000, "updated_at_ms": 2000,
                             "started_at_ms": 1500, "first_result_ms": 500}],
        }
        after_rows = {
            "content_items": [content(last_opened_at_ms=9999, planned_for_ms=777)],
            "agent_tasks": [{"task_id": "tk1", "kind": "summarize", "state": "succeeded",
                             "content_id": "c1", "idempotency_key": "summary:bbbb",
                             "created_at_ms": 9000, "updated_at_ms": 9500,
                             "started_at_ms": 9100, "first_result_ms": 9000}],
        }
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, after_rows))
        self.assertTrue(verdict.equal, verdict.summary())

        opened_rows = {
            "content_items": [content(last_opened_at_ms=None, planned_for_ms=777)],
            "agent_tasks": before_rows["agent_tasks"],
        }
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, opened_rows))
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.table == "content_items" and "last_opened_at_ms" in (d.before or {})
                            for d in verdict.differences))

        planned_rows = {
            "content_items": [content(last_opened_at_ms=5000, planned_for_ms=888)],
            "agent_tasks": before_rows["agent_tasks"],
        }
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, planned_rows))
        self.assertFalse(verdict.equal)
        self.assertTrue(any("planned_for_ms" in (d.before or {}) for d in verdict.differences))

    def test_loopback_ports_normalized_public_ports_not(self):
        tables = ["content_items", "content_versions", "content_version_aliases"]
        before_rows = {
            "content_items": [content()],
            "content_versions": [version()],
            "content_version_aliases": [{"version_id": "v1", "alias": "http://127.0.0.1:1111/a"}],
        }
        after_rows = {
            "content_items": [content(url="http://127.0.0.1:9999/a")],
            "content_versions": [version(retrieval='{"fetch_url": "http://localhost:9999/a"}')],
            "content_version_aliases": [{"version_id": "v1", "alias": "http://localhost:9999/a"}],
        }
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, after_rows))
        self.assertTrue(verdict.equal, verdict.summary())

        public_before = {"content_items": [content(url="http://example.com:8080/a")]}
        public_after = {"content_items": [content(url="http://example.com:9090/a")]}
        verdict = cmp.compare_databases(
            self.db("pb.db", ["content_items"], public_before),
            self.db("pa.db", ["content_items"], public_after))
        self.assertFalse(verdict.equal)

    def test_relation_direction_is_never_sorted(self):
        tables = ["content_items", "resources", "relations", "relation_citations"]
        base = {
            "content_items": [content("c1", url="http://example.com/a"),
                              content("c2", url="http://example.com/b", title="B")],
            "resources": [{"resource_id": "c1", "kind": "content_item"},
                          {"resource_id": "c2", "kind": "content_item"}],
        }
        before_rows = {**base,
                       "relations": [{"relation_id": "r1", "from_resource_id": "c1",
                                      "to_resource_id": "c2", "relation_type": "related",
                                      "rationale": "same topic", "evidence": "both cite x",
                                      "origin": "agent", "status": "pinned"}],
                       "relation_citations": [{"relation_id": "r1", "side": "from", "ordinal": 0,
                                               "version_id": "v1", "block_id": "b1",
                                               "quote": "q", "start_char": 0, "end_char": 2}]}
        swapped_rows = {**base,
                        "relations": [{"relation_id": "r1", "from_resource_id": "c2",
                                       "to_resource_id": "c1", "relation_type": "related",
                                       "rationale": "same topic", "evidence": "both cite x",
                                       "origin": "agent", "status": "pinned"}],
                        "relation_citations": before_rows["relation_citations"]}
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, swapped_rows))
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.table == "relations" for d in verdict.differences))

        side_rows = {**base, "relations": before_rows["relations"],
                     "relation_citations": [{"relation_id": "r1", "side": "to", "ordinal": 0,
                                             "version_id": "v1", "block_id": "b1",
                                             "quote": "q", "start_char": 0, "end_char": 2}]}
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, side_rows))
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.table == "relation_citations" for d in verdict.differences))

    def test_tag_merge_roles_and_audit_rows_are_preserved(self):
        tables = ["content_items", "resources", "tags", "tag_assignments", "tag_merges", "tag_audit"]
        base = {
            "content_items": [content()],
            "resources": [{"resource_id": "c1", "kind": "content_item"}],
            "tags": [{"tag_id": "src", "canonical_name": "old name", "merged_into_tag_id": "dst",
                      "merged_at_ms": 3000},
                     {"tag_id": "dst", "canonical_name": "new name"}],
            "tag_merges": [{"merge_id": "m1", "source_tag_id": "src", "target_tag_id": "dst",
                            "source_name": "old name", "target_name": "new name",
                            "origin": "human", "moved_count": 1, "duplicate_count": 1}],
        }
        before_rows = {**base,
                       "tag_assignments": [{"assignment_id": "a1", "tag_id": "dst",
                                            "resource_id": "c1", "origin": "human",
                                            "merge_id": "m1", "merge_role": "moved"}],
                       "tag_audit": [{"audit_id": "au1", "tag_id": "src", "merge_id": "m1",
                                      "action": "merge", "origin": "human",
                                      "before": "old name", "after": "new name"}]}
        role_rows = {**before_rows,
                     "tag_assignments": [{"assignment_id": "a1", "tag_id": "dst",
                                          "resource_id": "c1", "origin": "human",
                                          "merge_id": "m1", "merge_role": "duplicate"}]}
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, role_rows))
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.table == "tag_assignments" and (d.before or {}).get("merge_role") == "moved"
                            for d in verdict.differences))

        audit_rows = {**before_rows, "tag_audit": []}
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, audit_rows))
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.table == "tag_audit" and d.reason == "row_missing_after"
                            for d in verdict.differences))

    def test_note_revisions_chain_is_preserved(self):
        tables = ["content_items", "resources", "notes", "note_revisions", "note_links"]
        base = {
            "content_items": [content()],
            "resources": [{"resource_id": "c1", "kind": "content_item"},
                          {"resource_id": "n1", "kind": "note"}],
            "notes": [{"note_id": "n1", "resource_id": "n1", "content_id": "c1",
                       "title": "My note", "markdown": "v2 text", "revision": 2}],
            "note_links": [{"note_id": "n1", "resource_id": "c1"}],
        }
        before_rows = {**base, "note_revisions": [
            {"note_id": "n1", "revision": 1, "parent_revision": 0, "title": "My note",
             "markdown": "v1 text", "origin": "human"},
            {"note_id": "n1", "revision": 2, "parent_revision": 1, "title": "My note",
             "markdown": "v2 text", "origin": "human"}]}
        broken_rows = {**base, "note_revisions": [
            {"note_id": "n1", "revision": 1, "parent_revision": 0, "title": "My note",
             "markdown": "v1 text", "origin": "human"},
            {"note_id": "n1", "revision": 2, "parent_revision": 0, "title": "My note",
             "markdown": "v2 edited", "origin": "human"}]}
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, broken_rows))
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.table == "note_revisions" for d in verdict.differences))

        short_rows = {**base, "note_revisions": before_rows["note_revisions"][:1]}
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, short_rows))
        self.assertFalse(verdict.equal)

    def test_citation_offsets_are_preserved(self):
        tables = ["content_items", "resources", "agent_tasks", "summaries",
                  "summary_claims", "summary_citations", "passages"]
        base = {
            "content_items": [content()],
            "resources": [{"resource_id": "c1", "kind": "content_item"},
                          {"resource_id": "s1", "kind": "summary"},
                          {"resource_id": "p1", "kind": "passage"}],
            "agent_tasks": [{"task_id": "tk1", "kind": "summarize", "state": "succeeded",
                             "content_id": "c1", "result_resource_id": "s1"}],
            "summaries": [{"summary_resource_id": "s1", "content_id": "c1", "task_id": "tk1",
                           "version": 1, "agent_id": "pi", "model_id": "m", "language": "en"}],
            "summary_claims": [{"summary_resource_id": "s1", "ordinal": 0, "text": "claim"}],
            "passages": [{"resource_id": "p1", "content_id": "c1", "version_id": "v1",
                          "block_id": "b1", "quote": "quoted", "start_char": 3, "end_char": 9}],
        }
        before_rows = {**base, "summary_citations": [
            {"summary_resource_id": "s1", "claim_ordinal": 0, "ordinal": 0, "version_id": "v1",
             "block_id": "b1", "quote": "quoted", "start_char": 3, "end_char": 9}]}
        shifted_rows = {**base, "summary_citations": [
            {"summary_resource_id": "s1", "claim_ordinal": 0, "ordinal": 0, "version_id": "v1",
             "block_id": "b1", "quote": "quoted", "start_char": 3, "end_char": 10}]}
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, shifted_rows))
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.table == "summary_citations" and (d.before or {}).get("end_char") == 9
                            for d in verdict.differences))

    def test_unexpected_schema_differences_are_reported(self):
        tables = ["content_items", "tags"]
        rows = {"content_items": [content()], "tags": [{"tag_id": "t1", "canonical_name": "x"}]}
        before = self.db("b.db", tables, rows)
        extra_col = self.db("a.db", tables, rows,
                            extra_sql=["ALTER TABLE content_items ADD COLUMN surprise TEXT"])
        verdict = cmp.compare_databases(before, extra_col)
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.reason == "schema_mismatch" for d in verdict.differences))

        extra_table = self.db("a2.db", tables, rows,
                              extra_sql=["CREATE TABLE mystery (id TEXT)"])
        verdict = cmp.compare_databases(before, extra_table)
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.reason == "schema_mismatch" and d.table == "mystery"
                            for d in verdict.differences))

        mystery_before = self.db("mb.db", tables, rows,
                                 extra_sql=["CREATE TABLE mystery (id TEXT)",
                                            "INSERT INTO mystery VALUES ('one')"])
        mystery_after = self.db("ma.db", tables, rows,
                                extra_sql=["CREATE TABLE mystery (id TEXT)",
                                           "INSERT INTO mystery VALUES ('two')"])
        verdict = cmp.compare_databases(mystery_before, mystery_after)
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.reason == "unregistered_table" and d.table == "mystery"
                            for d in verdict.differences))

        missing = self.db("a3.db", ["content_items"], {"content_items": [content()]})
        verdict = cmp.compare_databases(before, missing)
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.table == "tags" and d.reason == "schema_mismatch"
                            for d in verdict.differences))

        extra_index = self.db("a4.db", tables, rows,
                              extra_sql=["CREATE INDEX extra_idx ON content_items(title)"])
        verdict = cmp.compare_databases(before, extra_index)
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.semanticKey.startswith("schema:") for d in verdict.differences))

    def test_semantic_content_difference_is_precise(self):
        tables = ["content_items"]
        before = self.db("b.db", tables, {"content_items": [content(title="Alpha")]})
        after = self.db("a.db", tables, {"content_items": [content(title="Beta")]})
        verdict = cmp.compare_databases(before, after)
        self.assertFalse(verdict.equal)
        self.assertEqual(len(verdict.differences), 1)
        diff = verdict.differences[0]
        self.assertEqual(diff.table, "content_items")
        self.assertEqual(diff.reason, "row_changed")
        self.assertEqual(diff.before, {"title": "Alpha"})
        self.assertEqual(diff.after, {"title": "Beta"})
        self.assertIn("127.0.0.1:<loopback-port>", diff.semanticKey)

    def test_missing_version_row_is_not_hidden(self):
        tables = ["content_items", "content_versions"]
        before = self.db("b.db", tables, {"content_items": [content()],
                                          "content_versions": [version()]})
        after = self.db("a.db", tables, {"content_items": [content()], "content_versions": []})
        verdict = cmp.compare_databases(before, after)
        self.assertFalse(verdict.equal)
        self.assertTrue(any(d.table == "content_versions" and d.reason == "row_missing_after"
                            for d in verdict.differences))

    def test_chat_task_question_is_semantic(self):
        tables = ["content_items", "agent_tasks", "agent_task_inputs"]
        base = {"content_items": [content()]}
        before_rows = {**base,
                       "agent_tasks": [{"task_id": "tk1", "kind": "chat", "state": "succeeded",
                                        "content_id": "c1", "idempotency_key": "chat:aaaa"}],
                       "agent_task_inputs": [{"task_id": "tk1", "question": "why?"}]}
        same_rows = {**base,
                     "agent_tasks": [{"task_id": "tk9", "kind": "chat", "state": "succeeded",
                                      "content_id": "c1", "idempotency_key": "chat:zzzz"}],
                     "agent_task_inputs": [{"task_id": "tk9", "question": "why?"}]}
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, same_rows))
        self.assertTrue(verdict.equal, verdict.summary())

        other_rows = {**base,
                      "agent_tasks": [{"task_id": "tk9", "kind": "chat", "state": "succeeded",
                                       "content_id": "c1", "idempotency_key": "chat:zzzz"}],
                      "agent_task_inputs": [{"task_id": "tk9", "question": "different?"}]}
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, other_rows))
        self.assertFalse(verdict.equal)

    def test_regenerated_tasks_distinguished_by_result(self):
        tables = ["content_items", "resources", "agent_tasks", "summaries"]
        base = {"content_items": [content()],
                "resources": [{"resource_id": "c1", "kind": "content_item"},
                              {"resource_id": "s1", "kind": "summary"},
                              {"resource_id": "s2", "kind": "summary"}]}
        before_rows = {**base,
                       "agent_tasks": [
                           {"task_id": "tk-a", "kind": "summarize", "state": "succeeded",
                            "content_id": "c1", "result_resource_id": "s1",
                            "idempotency_key": "summary:same"},
                           {"task_id": "tk-b", "kind": "summarize", "state": "succeeded",
                            "content_id": "c1", "result_resource_id": "s2",
                            "idempotency_key": "summary:same"}],
                       "summaries": [
                           {"summary_resource_id": "s1", "content_id": "c1", "task_id": "tk-a",
                            "version": 1, "agent_id": "pi", "model_id": "m", "language": "en"},
                           {"summary_resource_id": "s2", "content_id": "c1", "task_id": "tk-b",
                            "version": 2, "agent_id": "pi", "model_id": "m", "language": "en"}]}
        after_rows = {
            "content_items": [content()],
            "resources": [{"resource_id": "c1", "kind": "content_item"},
                          {"resource_id": "z1", "kind": "summary"},
                          {"resource_id": "z2", "kind": "summary"}],
            "agent_tasks": [
                {"task_id": "tk-z", "kind": "summarize", "state": "succeeded",
                 "content_id": "c1", "result_resource_id": "z2",
                 "idempotency_key": "summary:other"},
                {"task_id": "tk-y", "kind": "summarize", "state": "succeeded",
                 "content_id": "c1", "result_resource_id": "z1",
                 "idempotency_key": "summary:other"}],
            "summaries": [
                {"summary_resource_id": "z1", "content_id": "c1", "task_id": "tk-y",
                 "version": 1, "agent_id": "pi", "model_id": "m", "language": "en"},
                {"summary_resource_id": "z2", "content_id": "c1", "task_id": "tk-z",
                 "version": 2, "agent_id": "pi", "model_id": "m", "language": "en"}],
        }
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, after_rows))
        self.assertTrue(verdict.equal, verdict.summary())

    def test_search_chunks_compared_as_multiset(self):
        tables = ["content_items", "content_versions", "text_blocks", "search_chunks"]
        before_rows = {
            "content_items": [content()], "content_versions": [version()],
            "text_blocks": [block()],
            "search_chunks": [{"text": "hello world", "block_id": "b1", "version_id": "v1",
                               "content_id": "c1", "ordinal": 0}],
        }
        after_rows = {
            "content_items": [content("c9")], "content_versions": [version("v9", "c9")],
            "text_blocks": [block("b9", "v9", "c9")],
            "search_chunks": [{"text": "hello world", "block_id": "b9", "version_id": "v9",
                               "content_id": "c9", "ordinal": 0}],
        }
        verdict = cmp.compare_databases(self.db("b.db", tables, before_rows),
                                        self.db("a.db", tables, after_rows))
        self.assertTrue(verdict.equal, verdict.summary())

    def test_same_input_unchanged_and_ro(self):
        path = self.db("same.db", ["content_items"], {"content_items": [content()]})
        digest_before = hashlib.sha256(path.read_bytes()).hexdigest()
        verdict = cmp.compare_databases(path, path)
        self.assertTrue(verdict.equal)
        self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), digest_before)

    def test_in_memory_dumps(self):
        cols = list(cmp.REGISTRY["settings"].columns)
        before = cmp.DatabaseDump(
            tables={"settings": cmp.TableDump(cols, ["key"],
                                              [{"key": "theme", "value": "dark", "updated_at_ms": 1}])},
            label="before")
        after = cmp.DatabaseDump(
            tables={"settings": cmp.TableDump(cols, ["key"],
                                              [{"key": "theme", "value": "dark", "updated_at_ms": 2}])},
            label="after")
        self.assertTrue(cmp.compare_dumps(before, after).equal)

    def test_cli_json_verdict_and_exit_codes(self):
        tables = ["content_items"]
        before = self.db("b.db", tables, {"content_items": [content(title="Alpha")]})
        same = self.db("a.db", tables, {"content_items": [content(title="Alpha")]})
        out = StringIO()
        with redirect_stdout(out):
            code = cmp.main([str(before), str(same), "--json-only"])
        self.assertEqual(code, 0)
        payload = json.loads(out.getvalue())
        self.assertTrue(payload["equal"])
        self.assertEqual(payload["differenceCount"], 0)

        changed = self.db("a2.db", tables, {"content_items": [content(title="Beta")]})
        out = StringIO()
        with redirect_stdout(out):
            code = cmp.main([str(before), str(changed)])
        self.assertEqual(code, 1)
        text = out.getvalue()
        self.assertIn("DIFFER:", text)
        self.assertIn("content_items: 1", text)
        payload = json.loads(text[text.index("{"):])
        self.assertEqual(payload["differences"][0]["before"], {"title": "Alpha"})


if __name__ == "__main__":
    unittest.main()
