import hashlib
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("legacy_sqlite_to_json.py")

SCHEMA = {
    "schema_migrations": "version INTEGER PRIMARY KEY, applied_at_ms INTEGER NOT NULL",
    "content_items": "content_id TEXT PRIMARY KEY, content_type TEXT, title TEXT, author TEXT, source TEXT, canonical_url TEXT, current_version_id TEXT, reading_state TEXT, completion_kind TEXT, progress_bps INTEGER, acquired_at_ms INTEGER, last_opened_at_ms INTEGER, completed_at_ms INTEGER, archived_at_ms INTEGER, triaged_at_ms INTEGER, shortlisted_at_ms INTEGER, planned_for_ms INTEGER, updated_at_ms INTEGER",
    "content_versions": "version_id TEXT PRIMARY KEY, content_id TEXT, ordinal INTEGER, extraction_state TEXT, original_hash TEXT, original_size INTEGER, original_media_type TEXT, normalized_hash TEXT, normalized_size INTEGER, normalized_media_type TEXT, parser TEXT, sanitizer TEXT, retrieval TEXT, failure_code TEXT, failure_message TEXT, created_at_ms INTEGER, finalized_at_ms INTEGER",
    "content_version_aliases": "version_id TEXT, alias TEXT",
    "text_blocks": "block_id TEXT PRIMARY KEY, version_id TEXT, content_id TEXT, block_index INTEGER, start_char INTEGER, end_char INTEGER, page INTEGER, anchor TEXT, kind TEXT",
    "passages": "resource_id TEXT PRIMARY KEY, content_id TEXT, version_id TEXT, block_id TEXT, quote TEXT, start_char INTEGER, end_char INTEGER, page INTEGER, created_at_ms INTEGER",
    "highlights": "resource_id TEXT PRIMARY KEY, content_id TEXT, version_id TEXT, block_id TEXT, quote TEXT, start_char INTEGER, end_char INTEGER, page INTEGER, created_at_ms INTEGER",
    "summary_citations": "summary_resource_id TEXT, claim_ordinal INTEGER, ordinal INTEGER, version_id TEXT, block_id TEXT, quote TEXT, start_char INTEGER, end_char INTEGER, page INTEGER",
    "summary_claims": "summary_resource_id TEXT, ordinal INTEGER, text TEXT",
    "summaries": "summary_resource_id TEXT PRIMARY KEY, content_id TEXT, task_id TEXT, version INTEGER, agent_id TEXT, model_id TEXT, language TEXT, partial INTEGER, coverage TEXT, created_at_ms INTEGER",
    "reading_events": "event_id TEXT PRIMARY KEY, content_id TEXT, kind TEXT, at_ms INTEGER, state TEXT, completion_kind TEXT, progress_bps INTEGER, archived INTEGER, shortlisted INTEGER",
    "today_overrides": "content_id TEXT PRIMARY KEY, position INTEGER, hidden_at_ms INTEGER, updated_at_ms INTEGER",
    "notes": "note_id TEXT PRIMARY KEY, resource_id TEXT, content_id TEXT, title TEXT, markdown TEXT, revision INTEGER, created_at_ms INTEGER, updated_at_ms INTEGER",
    "note_revisions": "note_id TEXT, revision INTEGER, parent_revision INTEGER, title TEXT, markdown TEXT, origin TEXT, task_id TEXT, created_at_ms INTEGER",
    "note_links": "note_id TEXT, resource_id TEXT, created_at_ms INTEGER",
    "tags": "tag_id TEXT PRIMARY KEY, canonical_name TEXT, origin TEXT, created_at_ms INTEGER, merged_into_tag_id TEXT, merged_at_ms INTEGER",
    "tag_aliases": "name TEXT PRIMARY KEY, tag_id TEXT, origin TEXT, merge_id TEXT, origin_tag_id TEXT, created_at_ms INTEGER",
    "tag_assignments": "assignment_id TEXT PRIMARY KEY, tag_id TEXT, resource_id TEXT, origin TEXT, reason TEXT, task_id TEXT, merge_id TEXT, merge_role TEXT, created_at_ms INTEGER",
    "tag_merges": "merge_id TEXT PRIMARY KEY, source_tag_id TEXT, target_tag_id TEXT, source_name TEXT, target_name TEXT, origin TEXT, moved_count INTEGER, duplicate_count INTEGER, created_at_ms INTEGER, undone_at_ms INTEGER, superseded_at_ms INTEGER",
    "tag_audit": "audit_id TEXT PRIMARY KEY, tag_id TEXT, merge_id TEXT, action TEXT, origin TEXT, before TEXT, after TEXT, created_at_ms INTEGER",
    "relations": "relation_id TEXT PRIMARY KEY, from_resource_id TEXT, to_resource_id TEXT, relation_type TEXT, from_version_id TEXT, to_version_id TEXT, rationale TEXT, evidence TEXT, origin TEXT, status TEXT, task_id TEXT, created_at_ms INTEGER, updated_at_ms INTEGER",
    "relation_citations": "relation_id TEXT, side TEXT, ordinal INTEGER, version_id TEXT, block_id TEXT, quote TEXT, start_char INTEGER, end_char INTEGER, page INTEGER",
    "relation_dismissals": "from_resource_id TEXT, to_resource_id TEXT, relation_type TEXT, from_version_id TEXT, to_version_id TEXT, dismissed_at_ms INTEGER",
    "agent_tasks": "task_id TEXT PRIMARY KEY, kind TEXT, state TEXT, agent_id TEXT, provider TEXT, model TEXT, language TEXT, idempotency_key TEXT, content_id TEXT, parent_task_id TEXT, result_resource_id TEXT, attempts INTEGER, error_code TEXT, error_message TEXT, created_at_ms INTEGER, updated_at_ms INTEGER, started_at_ms INTEGER, first_result_ms INTEGER, runtime_provider TEXT, runtime_model TEXT, runtime_response_model TEXT",
    "reading_recommendations": "recommendation_id TEXT PRIMARY KEY, content_id TEXT, task_id TEXT, reason TEXT, status TEXT, created_at_ms INTEGER, dismissed_at_ms INTEGER",
    "tag_delete_proposals": "proposal_id TEXT PRIMARY KEY, task_id TEXT, tag_id TEXT, tag_name TEXT, reason TEXT, created_at_ms INTEGER, resolved_at_ms INTEGER",
    "chat_messages": "message_id TEXT PRIMARY KEY, content_id TEXT, task_id TEXT, role TEXT, text TEXT, agent_id TEXT, model_id TEXT, language TEXT, created_at_ms INTEGER",
    "chat_citations": "message_id TEXT, ordinal INTEGER, version_id TEXT, block_id TEXT, quote TEXT, start_char INTEGER, end_char INTEGER, page INTEGER",
    "saved_views": "view_id TEXT PRIMARY KEY, name TEXT, content_type TEXT, reading_state TEXT, tag_id TEXT, sort TEXT, pinned_at_ms INTEGER, created_at_ms INTEGER, updated_at_ms INTEGER",
    "settings": "key TEXT PRIMARY KEY, value TEXT, updated_at_ms INTEGER",
}

NORMALIZED = "AB🙂CD\n\nEF"
ORIGINAL = b"<html>fixture</html>"


def write_blob(root, data):
    digest = hashlib.sha256(data).hexdigest()
    path = root / "blobs" / "sha256" / digest[:2] / digest[2:]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return digest, path


def build_fixture(base, schema_version=5):
    base.mkdir(parents=True, exist_ok=True)
    orig_hash, _ = write_blob(base, ORIGINAL)
    norm_hash, norm_path = write_blob(base, NORMALIZED.encode("utf-8"))
    db = base / "reader.db"
    conn = sqlite3.connect(db)
    for table, columns in SCHEMA.items():
        conn.execute(f"CREATE TABLE {table} ({columns})")
    for version in range(1, schema_version + 1):
        conn.execute("INSERT INTO schema_migrations VALUES (?, ?)", (version, 1000 + version))
    conn.execute(
        "INSERT INTO content_items VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        ("ci_1", "blog", "Title", "Author", "fixture", "https://example.com/a", "cv_1", "reading", "", 2500, 100, 200, None, None, None, 0, None, 300),
    )
    conn.execute(
        "INSERT INTO content_versions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        ("cv_1", "ci_1", 1, "succeeded", orig_hash, len(ORIGINAL), "text/html", norm_hash, len(NORMALIZED.encode("utf-8")), "text/plain", "p", "s", "r", "", "", 100, 150),
    )
    conn.execute("INSERT INTO content_version_aliases VALUES (?,?)", ("cv_1", "https://example.com/a"))
    conn.execute("INSERT INTO text_blocks VALUES (?,?,?,?,?,?,?,?,?)", ("tb_1", "cv_1", "ci_1", 0, 0, 5, None, "a", "paragraph"))
    conn.execute("INSERT INTO text_blocks VALUES (?,?,?,?,?,?,?,?,?)", ("tb_2", "cv_1", "ci_1", 1, 7, 9, None, "b", "paragraph"))
    conn.execute("INSERT INTO passages VALUES (?,?,?,?,?,?,?,?,?)", ("rs_pass", "ci_1", "cv_1", "tb_1", "B🙂C", 1, 4, None, 400))
    conn.execute("INSERT INTO highlights VALUES (?,?,?,?,?,?,?,?,?)", ("rs_high", "ci_1", "cv_1", "tb_2", "EF", 7, 9, None, 500))
    conn.execute("INSERT INTO agent_tasks (task_id, kind, state, agent_id, provider, model, language, idempotency_key, content_id, parent_task_id, result_resource_id, attempts, error_code, error_message, created_at_ms, updated_at_ms, started_at_ms, first_result_ms, runtime_provider, runtime_model, runtime_response_model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", ('task_1', 'summarize', 'succeeded', 'agent', 'provider', 'model', 'en', 'key-1', 'ci_1', '', 'rs_sum', 1, '', '', 600, 600, 600, 25, '', '', ''))
    conn.execute("INSERT INTO reading_recommendations VALUES (?,?,?,?,?,?,?)", ("rc_1", "ci_1", "task_1", "Worth reading next", "dismissed", 650, 700))
    conn.execute("INSERT INTO tag_delete_proposals VALUES (?,?,?,?,?,?,?)", ("dp_1", "task_1", "tag_1", "fixture-tag", "Too broad", 655, None))
    conn.execute("INSERT INTO summaries VALUES (?,?,?,?,?,?,?,?,?,?)", ("rs_sum", "ci_1", "task_1", 1, "agent", "model", "en", 0, "full", 600))
    conn.execute("INSERT INTO summary_claims VALUES (?,?,?)", ("rs_sum", 0, "Claim text"))
    conn.execute("INSERT INTO summary_citations VALUES (?,?,?,?,?,?,?,?,?)", ("rs_sum", 0, 0, "cv_1", "tb_1", "AB🙂", 0, 3, None))
    conn.execute("INSERT INTO reading_events VALUES (?,?,?,?,?,?,?,?,?)", ("ev_1", "ci_1", "open", 200, "reading", "", 0, 0, 0))
    conn.execute("INSERT INTO reading_events VALUES (?,?,?,?,?,?,?,?,?)", ("ev_2", "ci_1", "progress", 250, "reading", "", 2500, 0, 1))
    conn.execute("INSERT INTO today_overrides VALUES (?,?,?,?)", ("ci_1", 0, None, 350))
    conn.execute("INSERT INTO notes VALUES (?,?,?,?,?,?,?,?)", ("note_1", "rs_note", "ci_1", "N", "body v2", 2, 700, 900))
    conn.execute("INSERT INTO note_revisions VALUES (?,?,?,?,?,?,?,?)", ("note_1", 1, 0, "N", "body v1", "user", "", 700))
    conn.execute("INSERT INTO note_revisions VALUES (?,?,?,?,?,?,?,?)", ("note_1", 2, 1, "N", "body v2", "user", "", 900))
    conn.execute("INSERT INTO note_links VALUES (?,?,?)", ("note_1", "rs_pass", 950))
    conn.execute("INSERT INTO tags VALUES (?,?,?,?,?,?)", ("tag_1", "fixture-tag", "human", 1000, None, None))
    conn.execute("INSERT INTO tags VALUES (?,?,?,?,?,?)", ("tag_2", "fixture target", "human", 1100, None, None))
    conn.execute("INSERT INTO tag_assignments VALUES (?,?,?,?,?,?,?,?,?)", ("ta_1", "tag_1", "ci_1", "human", "", "", "", "", 1200))
    conn.execute("INSERT INTO relations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", ("rl_1", "ci_1", "ci_other", "related", "cv_1", "", "why", "evidence", "human", "suggested", "", 1300, 1300))
    conn.execute("INSERT INTO relation_citations VALUES (?,?,?,?,?,?,?,?,?)", ("rl_1", "from", 0, "cv_1", "tb_1", "AB🙂", 0, 3, None))
    conn.execute("INSERT INTO saved_views VALUES (?,?,?,?,?,?,?,?,?)", ("sv_1", "Deep reads", "paper", "reading", "tag_1", "newest", 1400, 1350, 1400))
    conn.execute("INSERT INTO settings VALUES (?,?,?)", ("review.stale_days", "45", 1450))
    conn.commit()
    conn.close()
    return db, norm_path


def run_converter(db, out):
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--db", str(db), "--out", str(out)],
        capture_output=True, text=True, check=False,
    )


def snapshot(root):
    return {
        str(path.relative_to(root)): path.read_bytes()
        for path in sorted(root.rglob("*")) if path.is_file()
    }


class LegacySqliteToJsonTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name) / "src"
        self.out = Path(self.tmp.name) / "out"

    def tearDown(self):
        self.tmp.cleanup()

    def test_converts_schema5_to_state_blobs_and_pointer(self):
        db, norm_path = build_fixture(self.base)
        source_before = db.read_bytes()
        result = run_converter(db, self.out)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(db.read_bytes(), source_before)

        pointer = json.loads((self.out / "current.json").read_text())
        self.assertEqual(pointer, {"schemaVersion": 1, "generation": 1})
        state = json.loads((self.out / "generations" / "00000001" / "state.json").read_text())
        self.assertEqual(state["schemaVersion"], 1)
        self.assertEqual(state["generation"], 1)
        self.assertEqual([item["id"] for item in state["items"]], ["ci_1"])
        self.assertEqual(state["items"][0]["readingState"], "reading")
        self.assertEqual(state["versions"][0]["aliases"], ["https://example.com/a"])
        self.assertEqual(state["versions"][0]["normalizedHash"], hashlib.sha256(NORMALIZED.encode()).hexdigest())
        self.assertEqual(state["savedViews"], [{"id": "sv_1", "name": "Deep reads", "contentType": "paper", "readingState": "reading", "tagId": "tag_1", "sort": "newest", "pinnedAtMs": 1400, "createdAtMs": 1350, "updatedAtMs": 1400}])
        self.assertEqual(state["settings"], [{"key": "review.stale_days", "value": "45", "updatedAtMs": 1450}])
        self.assertEqual(state["agentTasks"][0]["firstResultAtMs"], 625)
        self.assertEqual([(b["id"], b["ordinal"], b["startRune"], b["endRune"]) for b in state["blocks"]], [("tb_1", 0, 0, 5), ("tb_2", 1, 7, 9)])
        self.assertEqual(
            [(p["resourceId"], p["kind"], p["quote"], p["startRune"], p["endRune"]) for p in state["passages"]],
            [("rs_pass", "passage", "B🙂C", 1, 4), ("rs_high", "highlight", "EF", 7, 9)],
        )
        self.assertEqual(len(state["agentCitations"]), 1)
        citation = state["agentCitations"][0]
        self.assertEqual(citation["claimText"], "Claim text")
        self.assertEqual(citation["contentId"], "ci_1")
        self.assertEqual((citation["startRune"], citation["endRune"], citation["quote"]), (0, 3, "AB🙂"))
        self.assertEqual(citation["resourceId"], "rs_sum")
        self.assertEqual(citation["createdAtMs"], 600)
        self.assertEqual(
            [(e["id"], e["archived"], e["shortlisted"]) for e in state["readingEvents"]],
            [("ev_1", False, False), ("ev_2", False, True)],
        )
        self.assertEqual(state["todayOverrides"], [{"contentId": "ci_1", "position": 0, "hiddenAtMs": None, "updatedAtMs": 350}])
        self.assertEqual(state["versions"][0]["failureCode"], "")
        self.assertEqual(state["versions"][0]["failureMessage"], "")
        self.assertEqual([n["id"] for n in state["notes"]], ["note_1"])
        self.assertEqual([(r["revision"], r["parentRevision"]) for r in state["noteRevisions"]], [(1, 0), (2, 1)])
        self.assertEqual(state["noteLinks"], [{
            "noteId": "note_1", "resourceId": "rs_pass", "kind": "passage", "contentId": "ci_1",
            "versionId": "cv_1", "blockId": "tb_1", "quote": "B🙂C", "startRune": 1, "endRune": 4,
            "page": None, "createdAtMs": 950,
        }])

        for version in state["versions"]:
            for hash_value in (version["originalHash"], version["normalizedHash"]):
                copied = self.out / "blobs" / "sha256" / hash_value[:2] / hash_value[2:]
                self.assertEqual(hashlib.sha256(copied.read_bytes()).hexdigest(), hash_value)
        self.assertTrue(norm_path.is_file())

        report = json.loads((self.out / "migration-report.json").read_text())
        self.assertEqual(report["counts"]["items"], 1)
        self.assertEqual(report["counts"]["passages"], 2)
        self.assertEqual(report["counts"]["blobs"], 2)
        self.assertEqual(len(state["tags"]), 2)
        self.assertEqual(state["tags"][0]["mergedInto"], "")
        self.assertEqual(len(state["tagAssignments"]), 1)
        self.assertEqual(state["tagAssignments"][0]["origin"], "human")
        self.assertEqual(len(state["relations"]), 1)
        self.assertEqual(state["relations"][0]["relationType"], "related")
        self.assertEqual(state["relations"][0]["fromResourceId"], "ci_1")
        self.assertEqual(state["relations"][0]["toResourceId"], "ci_other")
        self.assertEqual(len(state["relationCitations"]), 1)
        self.assertEqual(state["relationCitations"][0]["quote"], "AB🙂")
        self.assertEqual(state["relationCitations"][0]["side"], "from")
        self.assertEqual(state["relationDismissals"], [])
        self.assertEqual(len(state["tags"]), 2)
        self.assertEqual(state["tagAuditRows"], [])
        self.assertEqual(report["counts"]["relations"], 1)
        self.assertEqual(report["counts"]["relationCitations"], 1)
        self.assertEqual(report["counts"]["relationDismissals"], 0)
        self.assertEqual(report["unknownTables"], [])
        stdout = json.loads(result.stdout)
        self.assertEqual(stdout["counts"]["notes"], 1)
        self.assertNotIn("tags", stdout["unconvertedTables"])
        self.assertEqual(stdout["counts"]["tags"], 2)
        self.assertEqual(stdout["counts"]["relations"], 1)

    def test_rerun_is_byte_identical(self):
        db, _ = build_fixture(self.base)
        self.assertEqual(run_converter(db, self.out).returncode, 0)
        first = snapshot(self.out)
        self.assertEqual(run_converter(db, self.out).returncode, 0)
        self.assertEqual(snapshot(self.out), first)

    def test_unknown_table_is_reported_not_dropped(self):
        db, _ = build_fixture(self.base)
        conn = sqlite3.connect(db)
        conn.execute("CREATE TABLE mystery_table (note TEXT)")
        conn.execute("INSERT INTO mystery_table VALUES ('x')")
        conn.commit()
        conn.close()
        result = run_converter(db, self.out)
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads((self.out / "migration-report.json").read_text())
        self.assertEqual(report["unknownTables"], ["mystery_table"])
        entry = [item for item in report["unconverted"] if item["table"] == "mystery_table"][0]
        self.assertEqual(entry["rows"], 1)
        self.assertIn("unknown", entry["reason"])

    def test_newer_schema_fails_closed_and_keeps_previous_output(self):
        db, _ = build_fixture(self.base)
        self.assertEqual(run_converter(db, self.out).returncode, 0)
        before = snapshot(self.out)
        conn = sqlite3.connect(db)
        conn.execute("INSERT INTO schema_migrations VALUES (6, 2000)")
        conn.commit()
        conn.close()
        result = run_converter(db, self.out)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("unsupported schema", result.stderr)
        self.assertEqual(snapshot(self.out), before)

    def test_tampered_blob_fails_closed_and_keeps_previous_output(self):
        db, norm_path = build_fixture(self.base)
        self.assertEqual(run_converter(db, self.out).returncode, 0)
        before = snapshot(self.out)
        norm_path.write_bytes(b"tampered")
        result = run_converter(db, self.out)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("hash mismatch", result.stderr)
        self.assertEqual(snapshot(self.out), before)

    def test_null_failure_fields_are_omitted_not_null(self):
        db, _ = build_fixture(self.base)
        conn = sqlite3.connect(db)
        conn.execute("UPDATE content_versions SET failure_code=NULL, failure_message=NULL")
        conn.commit()
        conn.close()
        result = run_converter(db, self.out)
        self.assertEqual(result.returncode, 0, result.stderr)
        state = json.loads((self.out / "generations" / "00000001" / "state.json").read_text())
        version = state["versions"][0]
        self.assertNotIn("failureCode", version)
        self.assertNotIn("failureMessage", version)

    def test_dangling_version_references_fail_closed(self):
        db, _ = build_fixture(self.base)
        conn = sqlite3.connect(db)
        conn.execute("UPDATE text_blocks SET version_id='cv_missing'")
        conn.commit()
        conn.close()
        result = run_converter(db, self.out)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("invalid version", result.stderr)
        self.assertFalse((self.out / "current.json").exists())

        conn = sqlite3.connect(db)
        conn.execute("UPDATE text_blocks SET version_id='cv_1'")
        conn.execute("UPDATE content_items SET current_version_id='cv_missing'")
        conn.commit()
        conn.close()
        result = run_converter(db, self.out)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("invalid currentVersionId", result.stderr)
        self.assertFalse((self.out / "current.json").exists())

    def test_quote_mismatch_fails_closed(self):
        db, _ = build_fixture(self.base)
        conn = sqlite3.connect(db)
        conn.execute("UPDATE passages SET quote='ZZZ'")
        conn.commit()
        conn.close()
        result = run_converter(db, self.out)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("quote does not match", result.stderr)
        self.assertFalse((self.out / "current.json").exists())


if __name__ == "__main__":
    unittest.main()
