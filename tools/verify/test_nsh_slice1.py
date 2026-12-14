#!/usr/bin/env python3
from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import io
import json
import plistlib
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
DRIVER = ROOT / "tools" / "verify" / "nsh_slice1.py"

spec = importlib.util.spec_from_file_location("nsh_slice1", DRIVER)
nsh = importlib.util.module_from_spec(spec)
sys.modules["nsh_slice1"] = nsh
spec.loader.exec_module(nsh)


def make_bundle(base: Path, *, legacy: bool = False, executable: bool = True) -> Path:
    bundle = base / "Max Reader.app"
    macos = bundle / "Contents" / "MacOS"
    resources = bundle / "Contents" / "Resources"
    macos.mkdir(parents=True)
    resources.mkdir(parents=True)
    exe = macos / "Max Reader"
    exe.write_bytes(b"fake-nsh-executable")
    if not executable:
        exe.chmod(0o644)
    else:
        exe.chmod(0o755)
    if legacy:
        (resources / "pdfium.wasm").write_bytes(b"legacy")
        (resources / "libSqlitecore.dylib").write_bytes(b"legacy")
    with (bundle / "Contents" / "Info.plist").open("wb") as handle:
        plistlib.dump(
            {
                "CFBundleExecutable": "Max Reader",
                "CFBundleIdentifier": "com.max.reader",
                "CFBundleName": "Max Reader",
            },
            handle,
        )
    return bundle


BLOB_TEXT = "Alpha héllo 😀 世界 tail"
QUOTE = "héllo 😀"
QSTART = BLOB_TEXT.index(QUOTE)
QEND = QSTART + len(QUOTE)


def make_database(data_dir: Path) -> Path:
    data_dir.mkdir(parents=True, exist_ok=True)
    db = data_dir / "reader.db"
    conn = sqlite3.connect(db)
    conn.executescript(
        """
        CREATE TABLE content_items(
            content_id TEXT PRIMARY KEY, canonical_url TEXT, current_version_id TEXT, content_type TEXT);
        CREATE TABLE content_versions(
            version_id TEXT PRIMARY KEY, content_id TEXT, ordinal INTEGER, extraction_state TEXT,
            normalized_hash TEXT, normalized_size INTEGER, finalized_at_ms INTEGER);
        CREATE TABLE text_blocks(
            block_id TEXT PRIMARY KEY, version_id TEXT, content_id TEXT, block_index INTEGER,
            start_char INTEGER, end_char INTEGER, page INTEGER, kind TEXT);
        CREATE TABLE passages(
            resource_id TEXT PRIMARY KEY, content_id TEXT, version_id TEXT, block_id TEXT,
            quote TEXT, start_char INTEGER, end_char INTEGER, page INTEGER);
        CREATE TABLE summary_citations(
            summary_resource_id TEXT, claim_ordinal INTEGER, ordinal INTEGER,
            version_id TEXT, block_id TEXT, quote TEXT, start_char INTEGER, end_char INTEGER, page INTEGER);
        """
    )
    blob_hash = hashlib.sha256(BLOB_TEXT.encode("utf-8")).hexdigest()
    conn.execute("INSERT INTO content_items VALUES('item-1','https://example.invalid/a','ver-1','article')")
    conn.execute(
        "INSERT INTO content_versions VALUES('ver-1','item-1',1,'succeeded',?, ?, 123)",
        (blob_hash, len(BLOB_TEXT.encode("utf-8"))),
    )
    conn.execute("INSERT INTO text_blocks VALUES('blk-1','ver-1','item-1',0,0,21,NULL,'paragraph')")
    conn.execute(
        "INSERT INTO passages VALUES('pass-1','item-1','ver-1','blk-1',?,?,?,NULL)",
        (QUOTE, QSTART, QEND),
    )
    conn.execute(
        "INSERT INTO summary_citations VALUES('sum-1',0,0,'ver-1','blk-1',?,?,?,NULL)",
        (QUOTE, QSTART, QEND),
    )
    conn.commit()
    conn.close()
    blob_path = data_dir / "blobs" / "sha256" / blob_hash[:2] / blob_hash[2:]
    blob_path.parent.mkdir(parents=True, exist_ok=True)
    blob_path.write_bytes(BLOB_TEXT.encode("utf-8"))
    return db


def make_json_store(data_dir: Path) -> Path:
    data_dir.mkdir(parents=True, exist_ok=True)
    blob_hash = hashlib.sha256(BLOB_TEXT.encode("utf-8")).hexdigest()
    blob_path = data_dir / "blobs" / "sha256" / blob_hash[:2] / blob_hash[2:]
    blob_path.parent.mkdir(parents=True, exist_ok=True)
    blob_path.write_bytes(BLOB_TEXT.encode("utf-8"))
    state = {
        "schemaVersion": 1,
        "generation": 1,
        "items": [{
            "id": "item-1", "canonicalUrl": "https://example.invalid/a",
            "currentVersionId": "ver-1", "contentType": "article",
        }],
        "versions": [{
            "id": "ver-1", "contentId": "item-1", "ordinal": 1,
            "state": "succeeded", "normalizedHash": blob_hash,
            "normalizedSize": len(BLOB_TEXT.encode("utf-8")),
            "finalizedAtMs": 123,
        }],
        "blocks": [{
            "id": "blk-1", "versionId": "ver-1", "contentId": "item-1",
            "ordinal": 0, "startRune": 0, "endRune": len(BLOB_TEXT),
            "page": None, "kind": "paragraph",
        }],
        "passages": [{
            "resourceId": "pass-1", "contentId": "item-1", "versionId": "ver-1",
            "blockId": "blk-1", "quote": QUOTE, "startRune": QSTART,
            "endRune": QEND, "page": None, "createdAtMs": 123,
        }],
        "agentCitations": [{
            "resourceId": "sum-1", "contentId": "item-1", "versionId": "ver-1",
            "blockId": "blk-1", "quote": QUOTE, "startRune": QSTART,
            "endRune": QEND, "page": None, "createdAtMs": 123,
        }],
        "readingEvents": [], "todayOverrides": [], "notes": [],
        "noteRevisions": [], "noteLinks": [],
    }
    generation = data_dir / "generations" / "00000001"
    generation.mkdir(parents=True)
    (generation / "state.json").write_text(json.dumps(state), encoding="utf-8")
    (data_dir / "current.json").write_text(
        json.dumps({"schemaVersion": 1, "generation": 1}), encoding="utf-8"
    )
    return generation / "state.json"


def rows_by_id(rows):
    return {r["id"]: r for r in rows}


class PathBindingTests(unittest.TestCase):
    def test_expected_data_dir_is_exact(self):
        paths = nsh.expected_paths(Path("/tmp/runs/run-1"))
        self.assertEqual(paths["homeDir"], Path("/tmp/runs/run-1/home"))
        self.assertEqual(
            paths["dataDir"],
            Path("/tmp/runs/run-1/home/Library/Application Support/Max Reader"),
        )

    def test_run_id_validation(self):
        self.assertTrue(nsh.run_id_ok("slice1-120000-1"))
        self.assertFalse(nsh.run_id_ok("../escape"))
        self.assertFalse(nsh.run_id_ok("a/b"))
        self.assertFalse(nsh.run_id_ok(""))

    def test_root_outside_scratch_and_temp_refused(self):
        with self.assertRaises(nsh.CliError):
            nsh.validate_root(Path("/Users/someone/elsewhere/runs"))

    def test_env_proof_requires_exact_spaced_path(self):
        home = Path("/tmp/runs/run-1/home")
        data = home / nsh.DATA_REL
        good = f"HOME={home} MAX_READER_DATA_DIR={data} OTHER=1"
        self.assertTrue(nsh.env_proves_paths(good, home, data))
        longer = f"HOME={home} MAX_READER_DATA_DIR={data}2 OTHER=1"
        self.assertFalse(nsh.env_proves_paths(longer, home, data))
        wrong_home = f"HOME={home}2 MAX_READER_DATA_DIR={data}"
        self.assertFalse(nsh.env_proves_paths(wrong_home, home, data))


class BundleTests(unittest.TestCase):
    def test_resolve_synthetic_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            bundle = make_bundle(Path(tmp))
            info = nsh.resolve_bundle(bundle)
            self.assertEqual(info["bundleId"], "com.max.reader")
            self.assertTrue(Path(info["executable"]).is_file())

    def test_missing_bundle_is_missing_kind(self):
        with self.assertRaises(nsh.BundleError) as ctx:
            nsh.resolve_bundle(Path("/definitely/not/here/Max Reader.app"))
        self.assertEqual(ctx.exception.kind, "missing")

    def test_legacy_signature_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            bundle = make_bundle(Path(tmp), legacy=True)
            with self.assertRaises(nsh.BundleError) as ctx:
                nsh.resolve_bundle(bundle)
            self.assertEqual(ctx.exception.kind, "legacy")

    def test_non_executable_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            bundle = make_bundle(Path(tmp), executable=False)
            with self.assertRaises(nsh.BundleError) as ctx:
                nsh.resolve_bundle(bundle)
            self.assertEqual(ctx.exception.kind, "invalid")


class ProcessParsingTests(unittest.TestCase):
    def test_parse_ps_ax_matches_exact_executable_only(self):
        exe = Path("/tmp/Max Reader.app/Contents/MacOS/Max Reader")
        text = "\n".join(
            [
                f"  101 {exe} --flag",
                f"  102 {exe}Extra",
                "  103 /usr/bin/open -a Max Reader",
                f"  104 {exe}",
            ]
        )
        self.assertEqual(nsh.parse_ps_ax(text, exe), [101, 104])

    def test_verify_recorded_process(self):
        recorded = {"pid": 7, "psLstart": "Wed Dec 10 2026", "psCommand": "/x/Max Reader"}
        self.assertTrue(nsh.verify_recorded_process(
            recorded, {"lstart": "Wed Dec 10 2026", "command": "/x/Max Reader"}))
        self.assertFalse(
            nsh.verify_recorded_process(recorded, {"lstart": "other", "command": "/x/Max Reader"})
        )
        self.assertFalse(
            nsh.verify_recorded_process(recorded, {"lstart": "Wed Dec 10 2026", "command": "/x/other"})
        )
        self.assertFalse(nsh.verify_recorded_process({"pid": None}, {"lstart": "", "command": ""}))

    def test_envelope_pid(self):
        self.assertEqual(nsh.envelope_pid({"ok": True, "data": {"pid": 4242}}), 4242)
        self.assertIsNone(nsh.envelope_pid({"ok": True, "data": {}}))


class AgentDesktopTests(unittest.TestCase):
    def run_fake(self, stdout, returncode=0):
        def runner(args, **kwargs):
            completed = mock.Mock(stdout=stdout, stderr="", returncode=returncode)
            return completed

        return runner

    def test_success_envelope(self):
        env = nsh._agent_desktop(["status"], runner=self.run_fake('{"ok": true, "data": {"x": 1}}'))
        self.assertEqual(env["data"]["x"], 1)

    def test_headed_mode_is_explicit_opt_in(self):
        seen = []

        def runner(args, **kwargs):
            seen.append(args)
            return mock.Mock(stdout='{"ok": true, "data": {}}', stderr="", returncode=0)

        with mock.patch.dict(nsh.os.environ, {"MAX_NSH_VERIFY_HEADED": "1"}):
            nsh._agent_desktop(["status"], runner=runner, headed=True)
            nsh._agent_desktop(["status"], runner=runner)
        nsh.os.environ.pop("MAX_NSH_VERIFY_HEADED", None)
        nsh._agent_desktop(["status"], runner=runner, headed=True)
        self.assertEqual(seen[0][:3], ["agent-desktop", "--headed", "status"])
        self.assertEqual(seen[1][:2], ["agent-desktop", "status"])
        self.assertEqual(seen[2][:2], ["agent-desktop", "status"])

    def test_failure_envelope_raises_with_code(self):
        bad = '{"ok": false, "error": {"code": "POLICY_DENIED", "message": "nope", "disposition": {"retry": "never"}}}'
        with self.assertRaises(nsh.AgentError) as ctx:
            nsh._agent_desktop(["snapshot"], runner=self.run_fake(bad, returncode=1))
        self.assertEqual(ctx.exception.code, "POLICY_DENIED")

    def test_non_json_raises(self):
        with self.assertRaises(nsh.AgentError):
            nsh._agent_desktop(["status"], runner=self.run_fake("hello"))

    def test_find_ax_ref(self):
        tree = {
            "role": "window",
            "children": [
                {"role": "AXButton", "name": "Capture", "ref": "@s1:e2"},
                {"role": "AXStaticText", "name": "Capture", "ref": "@s1:e3"},
            ],
        }
        self.assertEqual(nsh.find_ax_ref(tree, role="button", name="Capture"), "@s1:e2")
        self.assertIsNone(nsh.find_ax_ref(tree, role="textfield", name="URL"))
        self.assertGreater(nsh.count_ax_nodes(tree), 0)

    def test_native_ax_identifier_and_ref_id(self):
        tree = {
            "children": [
                {
                    "role": "button",
                    "name": "Capture",
                    "native_id": {"kind": "ax_identifier", "value": "capture-button"},
                    "ref_id": "@s1:e9",
                }
            ]
        }
        self.assertTrue(nsh.has_ax_native_id(tree, "capture-button"))
        self.assertEqual(nsh.find_ax_native_ref(tree, "capture-button"), "@s1:e9")
        self.assertEqual(nsh.find_ax_ref(tree, role="button", name="Capture"), "@s1:e9")
        self.assertTrue(nsh.has_ax_text(tree, "Capt"))


class FactsAndRowsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.data_dir = Path(self.tmp.name) / "home" / nsh.DATA_REL
        self.db = make_database(self.data_dir)
        self.facts = nsh.read_sqlite_facts(self.db, self.data_dir)

    def launch_pass(self):
        return {"status": "PASS", "detail": "verified"}

    def test_facts_and_redaction(self):
        self.assertEqual(self.facts["integrity"], "ok")
        self.assertEqual(len(self.facts["items"]), 1)
        self.assertEqual(self.facts["blobTexts"]["ver-1"], BLOB_TEXT)
        redacted = nsh.redact_facts(self.facts)
        blob = json.dumps(redacted, ensure_ascii=False)
        self.assertNotIn("héllo", blob)
        self.assertNotIn("example.invalid", blob)
        self.assertNotIn("pass-1", blob)
        self.assertEqual(redacted["blocks"][0]["startRune"], 0)

    def test_rows_pass_when_driven(self):
        rows = nsh.evaluate_rows(
            launch=self.launch_pass(), facts=self.facts, reopen_facts=self.facts,
            ui_actions_driven={row_id: True for row_id, _ in nsh.ROWS},
        )
        by_id = rows_by_id(rows)
        for row_id in nsh.ROW_IDS:
            self.assertEqual(by_id[row_id]["status"], "PASS", by_id[row_id])
        self.assertEqual(nsh.verdict_of(rows), "PASS")

    def test_rows_blocked_when_not_driven(self):
        rows = nsh.evaluate_rows(
            launch=self.launch_pass(), facts=self.facts, reopen_facts=self.facts,
            ui_actions_driven={},
        )
        by_id = rows_by_id(rows)
        self.assertEqual(by_id["capture-immutable-version"]["status"], "BLOCKED")
        self.assertEqual(by_id["saved-selection"]["status"], "BLOCKED")
        self.assertEqual(by_id["citation-same-rune-range"]["status"], "BLOCKED")
        self.assertEqual(by_id["schema5-integrity"]["status"], "PASS")
        self.assertEqual(nsh.verdict_of(rows), "BLOCKED")
        self.assertEqual(nsh.exit_code_for("BLOCKED", True), 3)

    def test_no_facts_all_blocked_except_launch(self):
        rows = nsh.evaluate_rows(launch=None, facts=None, reopen_facts=None, ui_actions_driven={row_id: True for row_id, _ in nsh.ROWS})
        self.assertTrue(all(r["status"] == "BLOCKED" for r in rows))

    def test_citation_range_mismatch_fails(self):
        self.facts["citations"][0]["end_char"] = QEND + 1
        rows = nsh.evaluate_rows(
            launch=self.launch_pass(), facts=self.facts, reopen_facts=None, ui_actions_driven={row_id: True for row_id, _ in nsh.ROWS}
        )
        self.assertEqual(rows_by_id(rows)["citation-same-rune-range"]["status"], "FAIL")

    def test_quote_mismatch_fails_selection(self):
        self.facts["passages"][0]["quote"] = "different"
        rows = nsh.evaluate_rows(
            launch=self.launch_pass(), facts=self.facts, reopen_facts=None, ui_actions_driven={row_id: True for row_id, _ in nsh.ROWS}
        )
        by_id = rows_by_id(rows)
        self.assertEqual(by_id["saved-selection"]["status"], "FAIL")
        self.assertEqual(by_id["citation-same-rune-range"]["status"], "BLOCKED")

    def test_overlapping_blocks_fail(self):
        extra = dict(self.facts["blocks"][0], block_id="blk-2", start_char=10, end_char=12)
        self.facts["blocks"].append(extra)
        rows = nsh.evaluate_rows(
            launch=self.launch_pass(), facts=self.facts, reopen_facts=None, ui_actions_driven={row_id: True for row_id, _ in nsh.ROWS}
        )
        self.assertEqual(rows_by_id(rows)["reader-blocks"]["status"], "FAIL")

    def test_reopen_digest_mismatch_fails(self):
        other = json.loads(json.dumps({k: v for k, v in self.facts.items() if k != "blobTexts"}))
        other["blobTexts"] = dict(self.facts["blobTexts"])
        other["passages"] = []
        rows = nsh.evaluate_rows(
            launch=self.launch_pass(), facts=self.facts, reopen_facts=other, ui_actions_driven={row_id: True for row_id, _ in nsh.ROWS}
        )
        self.assertEqual(rows_by_id(rows)["reopen-persistence"]["status"], "FAIL")


class CycleAndCleanupTests(unittest.TestCase):
    def run_cycle_no_app(self, tmp: Path):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return self._run_cycle(tmp)

    def _run_cycle(self, tmp: Path):
        return nsh.main([
            "cycle",
            "--app", str(tmp / "missing" / "Max Reader.app"),
            "--root", str(tmp / "runs"),
            "--run-id", "slice1-test-run",
        ])

    def test_cycle_without_app_is_blocked_and_clean(self):
        with tempfile.TemporaryDirectory() as tmp:
            code = self.run_cycle_no_app(Path(tmp))
            self.assertEqual(code, 3)
            run_dir = Path(tmp) / "runs" / "slice1-test-run"
            paths = nsh.expected_paths(run_dir)
            evidence = json.loads((paths["sliceDir"] / "evidence.json").read_text())
            self.assertEqual(evidence["verdict"], "BLOCKED")
            self.assertFalse(evidence["ok"])
            self.assertTrue(all(r["status"] == "BLOCKED" for r in evidence["rows"]))
            self.assertFalse(paths["homeDir"].exists())
            validation = nsh.validate_evidence(run_dir)
            self.assertTrue(validation["evidenceValid"], validation["problems"])
            self.assertEqual(validation["verdict"], "BLOCKED")
            session = json.loads(paths["session"].read_text())
            self.assertEqual(session["state"], "cleaned")
            self.assertIsNone(session["pid"])

    def test_cleanup_idempotent(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.run_cycle_no_app(Path(tmp))
            run_dir = Path(tmp) / "runs" / "slice1-test-run"
            again = nsh.cleanup_run(run_dir)
            self.assertTrue(again["alreadyCleaned"])
            self.assertTrue(nsh.validate_evidence(run_dir)["evidenceValid"])

    def test_cleanup_refuses_foreign_session_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.run_cycle_no_app(Path(tmp))
            run_dir = Path(tmp) / "runs" / "slice1-test-run"
            paths = nsh.expected_paths(run_dir)
            sentinel = Path(tmp) / "sentinel"
            sentinel.mkdir()
            (sentinel / "keep.txt").write_text("keep")
            session = json.loads(paths["session"].read_text())
            session["dataDir"] = str(sentinel)
            session["state"] = "running"
            paths["session"].write_text(json.dumps(session))
            with self.assertRaises(nsh.CliError):
                nsh.cleanup_run(run_dir)
            self.assertTrue((sentinel / "keep.txt").is_file())

    def test_evidence_validation_fails_without_cleanup(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.run_cycle_no_app(Path(tmp))
            run_dir = Path(tmp) / "runs" / "slice1-test-run"
            cleanup = nsh.expected_paths(run_dir)["evidenceDir"] / "cleanup.json"
            cleanup.unlink()
            validation = nsh.validate_evidence(run_dir)
            self.assertFalse(validation["evidenceValid"])

    def test_record_ui_persists_each_row(self):
        with tempfile.TemporaryDirectory() as tmp:
            paths = nsh.expected_paths(Path(tmp))
            nsh.save_session(paths, nsh.fresh_session(paths, "slice1-test", None))
            payload, code = nsh.command_record_ui(type("Args", (), {
                "run_dir": str(tmp),
                "row_id": "citation-same-rune-range",
                "detail": "citation activated and highlighted",
            })())
            self.assertEqual(code, 0)
            self.assertTrue(payload["ok"])
            session = nsh.load_session(Path(tmp))
            self.assertTrue(session["uiRows"]["citation-same-rune-range"])
            self.assertNotIn("saved-selection", session["uiRows"])
            self.assertEqual(
                session["uiEvidence"]["citation-same-rune-range"]["detail"],
                "citation activated and highlighted",
            )

    def test_fake_launch_records_process_without_real_app(self):
        with tempfile.TemporaryDirectory() as tmp:
            bundle = make_bundle(Path(tmp))
            root = Path(tmp) / "runs"
            paths, session = nsh._prepare_run(root, "slice1-fake")
            bundle_info = nsh.resolve_bundle(bundle)
            home, data = paths["homeDir"], paths["dataDir"]
            suffix = nsh.digest_id(str(paths["runDir"]))[:12]
            launch_executable = (
                home
                / ".verification-app"
                / f"{suffix}-{bundle.name}"
                / "Contents"
                / "MacOS"
                / "Max Reader"
            )
            run_calls = []

            def fake_run(args, **kwargs):
                run_calls.append((args, kwargs))
                return mock.Mock(returncode=0, stdout="", stderr="")

            def fake_ps_info(pid):
                return {
                    "lstart": "Wed Dec 10 01:00:00 2026",
                    "command": f"{launch_executable} ",
                }

            def fake_env(pid):
                return f"HOME={home} MAX_READER_DATA_DIR={data} PATH=/usr/bin"

            with (
                mock.patch.object(nsh.subprocess, "run", fake_run),
                mock.patch.object(nsh, "find_pids_by_executable", lambda executable: [4242]),
                mock.patch.object(nsh, "ps_info", fake_ps_info),
                mock.patch.object(nsh, "ps_env_text", fake_env),
                mock.patch.object(nsh, "open_files", lambda pid: []),
            ):
                process = nsh.launch_run(paths, bundle_info, timeout_s=5)
            self.assertEqual(process["pid"], 4242)
            self.assertEqual(run_calls[1][0][:2], ["/usr/bin/open", "-n"])
            self.assertEqual(run_calls[1][0][2], str(launch_executable.parents[2]))
            self.assertTrue(process["executableMatch"])
            self.assertTrue(process["pathProven"])
            plist_path = launch_executable.parent.parent / "Info.plist"
            with plist_path.open("rb") as handle:
                plist = plistlib.load(handle)
            self.assertEqual(plist["CFBundleIdentifier"], bundle_info["launchBundleId"])
            self.assertEqual(plist["LSEnvironment"]["HOME"], str(home))
            self.assertEqual(
                plist["LSEnvironment"]["MAX_READER_DATA_DIR"], str(data)
            )
            row = nsh._launch_row_from_process(
                {**process, "dataDirProof": str(data)}, ax_present=True, screenshot_present=True
            )
            self.assertEqual(row["status"], "PASS")
            no_shot = nsh._launch_row_from_process(
                {**process, "dataDirProof": str(data)}, ax_present=True, screenshot_present=False
            )
            self.assertEqual(no_shot["status"], "FAIL")


class JsonFactsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.data_dir = Path(self.tmp.name) / "home" / nsh.DATA_REL
        make_json_store(self.data_dir)

    def test_json_facts_support_all_rows(self):
        facts = nsh.read_json_facts(self.data_dir)
        self.assertEqual(facts["storeKind"], "json")
        self.assertEqual(facts["generation"], 1)
        rows = nsh.evaluate_rows(
            launch=self.launch_pass(), facts=facts, reopen_facts=facts,
            ui_actions_driven={row_id: True for row_id, _ in nsh.ROWS},
        )
        self.assertTrue(all(row["status"] == "PASS" for row in rows), rows)

    def launch_pass(self):
        return {"status": "PASS", "detail": "verified"}

    def test_json_quote_mismatch_fails_closed(self):
        state_path = self.data_dir / "generations" / "00000001" / "state.json"
        state = json.loads(state_path.read_text())
        state["passages"][0]["quote"] = "wrong"
        state_path.write_text(json.dumps(state), encoding="utf-8")
        with self.assertRaises(nsh.FactsError):
            nsh.read_json_facts(self.data_dir)

    def test_malformed_json_shapes_always_raise_facts_error(self):
        state_path = self.data_dir / "generations" / "00000001" / "state.json"
        original = json.loads(state_path.read_text())
        cases = []
        cases.append([])
        missing_hash = json.loads(json.dumps(original))
        del missing_hash["versions"][0]["normalizedHash"]
        cases.append(missing_hash)
        bad_range = json.loads(json.dumps(original))
        bad_range["passages"][0]["startRune"] = "6"
        cases.append(bad_range)
        bad_ordinal = json.loads(json.dumps(original))
        bad_ordinal["versions"][0]["ordinal"] = "1"
        second_version = json.loads(json.dumps(original["versions"][0]))
        second_version["id"] = "ver-2"
        second_version["ordinal"] = 2
        bad_ordinal["versions"].append(second_version)
        cases.append(bad_ordinal)
        for state in cases:
            with self.subTest(shape=type(state).__name__):
                state_path.write_text(json.dumps(state), encoding="utf-8")
                with self.assertRaises(nsh.FactsError):
                    nsh.read_json_facts(self.data_dir)

    def test_newer_json_schema_fails_closed(self):
        (self.data_dir / "current.json").write_text(
            json.dumps({"schemaVersion": 2, "generation": 1}), encoding="utf-8"
        )
        with self.assertRaises(nsh.FactsError):
            nsh.read_json_facts(self.data_dir)


class VerificationEdgeTests(unittest.TestCase):
    def test_override_probe_uses_same_home_and_alternate_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            paths, _ = nsh._prepare_run(Path(tmp) / "runs", "override-test")
            seen = []

            def fake_launch(run_paths, bundle, timeout_s, prove_override):
                seen.append((run_paths, prove_override))
                bundle["appName"] = "Alternate"
                make_database(run_paths["dataDir"])
                return {"pid": 42, "psLstart": "now", "psCommand": "/clone"}

            with (
                mock.patch.object(nsh, "launch_run", fake_launch),
                mock.patch.object(
                    nsh, "terminate_owned", lambda process: [{"ok": True}]
                ),
            ):
                bundle = {"appName": "Probe"}
                self.assertTrue(nsh.prove_data_dir_override(paths, bundle, 1))
                self.assertEqual(bundle["appName"], "Probe")
            alternate, prove = seen[0]
            self.assertFalse(prove)
            self.assertEqual(alternate["homeDir"], paths["homeDir"])
            self.assertNotEqual(alternate["dataDir"], paths["dataDir"])
            self.assertTrue((alternate["dataDir"] / "reader.db").is_file())

    def test_ax_bounds_requires_target_ref_and_numeric_values(self):
        good = {
            "data": {
                "ref": "@s1:e1",
                "value": {"x": 1, "y": 2, "width": 30, "height": 40},
            }
        }
        with mock.patch.object(nsh, "_agent_desktop", return_value=good):
            self.assertEqual(
                nsh.ax_bounds("@s1:e1"),
                {"x": 1.0, "y": 2.0, "width": 30.0, "height": 40.0},
            )
        with mock.patch.object(
            nsh,
            "_agent_desktop",
            return_value={"data": {"ref": "@other", "value": good["data"]["value"]}},
        ):
            with self.assertRaises(nsh.AgentError):
                nsh.ax_bounds("@s1:e1")
        with mock.patch.object(
            nsh,
            "_agent_desktop",
            return_value={"data": {"ref": "@s1:e1", "value": {"x": None}}},
        ):
            with self.assertRaises(nsh.AgentError):
                nsh.ax_bounds("@s1:e1")

    def test_poll_ax_retries_transient_snapshot_errors(self):
        tree = {
            "children": [
                {
                    "native_id": {"value": "reader-scroll"},
                    "ref_id": "@s1:e1",
                }
            ]
        }
        with (
            mock.patch.object(
                nsh,
                "_agent_desktop",
                side_effect=[nsh.AgentError("temporary"), tree],
            ),
            mock.patch.object(nsh, "find_window_id", return_value="w-1"),
            mock.patch.object(nsh.time, "sleep", lambda seconds: None),
        ):
            self.assertEqual(
                nsh.wait_ax_native("App", "reader-scroll", timeout_s=1), tree
            )

    def test_ax_bounds_rejects_nonfinite_and_negative_sizes(self):
        nonfinite = {"data": {"ref": "@s1:e1", "value": {"x": float("inf"), "y": 2, "width": 30, "height": 40}}}
        with mock.patch.object(nsh, "_agent_desktop", return_value=nonfinite):
            with self.assertRaises(nsh.AgentError):
                nsh.ax_bounds("@s1:e1")
        negative = {"data": {"ref": "@s1:e1", "value": {"x": 1, "y": 2, "width": -30, "height": 40}}}
        with mock.patch.object(nsh, "_agent_desktop", return_value=negative):
            with self.assertRaises(nsh.AgentError):
                nsh.ax_bounds("@s1:e1")

    def test_json_storage_proof_uses_created_directories(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            self.assertFalse(nsh.storage_path_proven(data, "json"))
            (data / "generations").mkdir()
            (data / "blobs" / "tmp").mkdir(parents=True)
            self.assertTrue(nsh.storage_path_proven(data, "json"))
            self.assertFalse(nsh.database_file_present(data))

    def test_process_and_database_failures_are_cli_errors(self):
        with mock.patch.object(
            nsh.subprocess,
            "run",
            side_effect=nsh.subprocess.TimeoutExpired("codesign", 1),
        ):
            with self.assertRaises(nsh.CliError):
                nsh.checked_process(["codesign"], 1, "codesign")
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            (data / "one.db").write_bytes(b"one")
            (data / "two.db").write_bytes(b"two")
            with self.assertRaises(nsh.CliError):
                nsh.database_file_present(data)


if __name__ == "__main__":
    unittest.main()
