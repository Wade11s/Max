#!/usr/bin/env python3
import hashlib
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from tools.migration import prepare_ts_vendors as prep


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class PatchTest(unittest.TestCase):
    def test_patches_apply_once_and_remove_quickjs_writes(self):
        text = (
            "module.exports = function (O, key, value, options) {\n"
            "  if (!options) options = {};\n"
            "  } return O;\n"
            "};\n"
            "  /* eslint-disable no-self-assign -- prototype methods protection */\n"
            "  store.get = store.get;\n"
            "  store.has = store.has;\n"
            "  store.set = store.set;\n"
            "  /* eslint-enable no-self-assign -- prototype methods protection */\n"
            "Function.prototype.toString = makeBuiltIn(function toString() {\n"
            "  return isCallable(this) && getInternalState(this).source || inspectSource(this);\n"
            "}, 'toString');\n"
            "      viewBox: this.view,\n"
        )
        patched = prep.patch_pdfjs(text, is_worker=True)
        self.assertIn("try {\n  if (!options)", patched)
        self.assertIn("} catch (error) { /* Native QuickJS built-ins can be read-only. */ }", patched)
        self.assertNotIn("store.get = store.get;", patched)
        self.assertNotIn("Function.prototype.toString = makeBuiltIn", patched)
        self.assertNotIn("viewBox: this.view,", patched)
        self.assertIn("viewBox: [-1000000000, -1000000000, 1000000000, 1000000000],", patched)

    def test_api_bundle_keeps_viewbox(self):
        text = "      viewBox: this.view,\n"
        with self.assertRaises(ValueError):
            prep.patch_pdfjs(text, is_worker=False)

    def test_missing_patch_fails_loudly(self):
        with self.assertRaises(ValueError):
            prep.patch_pdfjs("no anchors here\n", is_worker=False)


class GenerateTest(unittest.TestCase):
    def test_committed_vendor_matches_generator(self):
        if not prep.DEFAULT_SOURCE_DIR.is_dir():
            self.skipTest("vendor source install is missing (run --bootstrap)")
        with tempfile.TemporaryDirectory() as tmp:
            outputs = prep.generate(prep.DEFAULT_SOURCE_DIR, Path(tmp) / "vendor")
        committed = prep.DEFAULT_OUT_DIR
        for name, data in sorted(outputs.items()):
            current = committed / name
            self.assertTrue(current.is_file(), f"missing committed vendor file {name}")
            self.assertEqual(digest(current.read_bytes()), digest(data), f"vendor file {name} differs")

    def test_generation_is_deterministic(self):
        if not prep.DEFAULT_SOURCE_DIR.is_dir():
            self.skipTest("vendor source install is missing (run --bootstrap)")
        with tempfile.TemporaryDirectory() as one, tempfile.TemporaryDirectory() as two:
            first = prep.generate(prep.DEFAULT_SOURCE_DIR, Path(one) / "vendor")
            second = prep.generate(prep.DEFAULT_SOURCE_DIR, Path(two) / "vendor")
        self.assertEqual(sorted(first), sorted(second))
        for name in first:
            self.assertEqual(digest(first[name]), digest(second[name]), name)

    def test_patched_pdf_matches_measured_probe(self):
        probe = prep.PROBE_VENDOR_DIR
        if not (probe / "pdf.mjs").is_file() or not prep.DEFAULT_SOURCE_DIR.is_dir():
            self.skipTest("measured probe vendor is not present")
        with tempfile.TemporaryDirectory() as tmp:
            outputs = prep.generate(prep.DEFAULT_SOURCE_DIR, Path(tmp) / "vendor")
        for name in ("pdf.mjs", "pdf.worker.mjs", "PDFJS-LICENSE"):
            self.assertEqual(
                digest(outputs[name]),
                digest((probe / name).read_bytes()),
                name,
            )

    def test_no_corpus_or_pdf_fixture_bytes_in_vendor(self):
        committed = prep.DEFAULT_OUT_DIR
        for path in committed.iterdir():
            self.assertFalse(path.name.endswith(".pdf"), path)
            head = path.read_bytes()[:5]
            self.assertNotEqual(head, b"%PDF-", path)


if __name__ == "__main__":
    unittest.main(verbosity=2)
