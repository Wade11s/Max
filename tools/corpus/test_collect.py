import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import collect

TINYFISH_QUOTA_STDERR = (
    '{"error":"You\'ve reached your daily free Fetch limit. Your allowance resets at 00:00 UTC. '
    'View options to increase your limits at https://agent.tinyfish.ai/wallet?utm_source=api&'
    'utm_medium=rate_limit_error&utm_campaign=fetch&section=rate-limits#rate-limits",'
    '"status":429,"code":"RATE_LIMIT_EXCEEDED"}'
)

FIRECRAWL_EXAMPLE_PAYLOAD = {
    "success": True,
    "data": {
        "markdown": (
            "This domain is for use in documentation examples without needing permission. "
            "This is not a service; avoid relying on it for testing and monitoring purposes."
        ),
        "metadata": {
            "viewport": "width=device-width,initial-scale=1",
            "language": "en",
            "title": "Example Domain",
            "favicon": "data:,",
            "sourceURL": "https://example.com/",
            "url": "https://example.com/",
            "statusCode": 200,
            "contentType": "text/html; charset=utf-8",
            "engine": "local-fetch",
            "creditsUsed": 0,
        },
        "source": "local",
    },
}

FIRECRAWL_CONSTRUCTED_ARTICLE_PAYLOAD = {
    "success": True,
    "data": {
        "markdown": "# Web Annotation Data Model\n\n" + "A normative section of the model. " * 20,
        "metadata": {
            "title": "Web Annotation Data Model",
            "language": "en",
            "sourceURL": "https://www.w3.org/TR/annotation-model/",
            "url": "https://www.w3.org/TR/annotation-model/#text-position-selector",
            "statusCode": 200,
            "contentType": "text/html; charset=utf-8",
            "cacheState": "hit",
            "creditsUsed": 1,
        },
        "source": "local",
    },
}

FIRECRAWL_FETCH_FAILED_PAYLOAD = {
    "success": False,
    "url": "https://does-not-exist-xyz.invalid/",
    "code": "FETCH_FAILED",
    "error": "error sending request for url (https://does-not-exist-xyz.invalid/): client error (Connect): tls handshake eof",
}

ARTICLE_TEXT = "# Real body\n\n" + "A paragraph of collected prose. " * 30

FIRECRAWL_DELETED_X_PAYLOAD = {
    "success": True,
    "data": {
        "markdown": (
            "## Post\n\n[Log in](https://x.com/i/jf/onboarding/web?mode=login)"
            "[Sign up](https://x.com/i/jf/onboarding/web?mode=signup)\n\n"
            "![We're unable to show this content](https://pbs.twimg.com/media/GxJIrSUagAAK-ZP)\n\n"
            "## We're unable to show this content\n\n"
            "The content may be private, deleted or only available on the app.\n\n"
            "Hmm...this page doesn\u2019t exist. Try searching for something else.\n\n"
            "[Search](https://x.com/search)\n"
        ),
        "metadata": {
            "title": "Geoffrey Litt on X: \"x\" / X",
            "url": "https://x.com/geoffreylitt/status/1098324572068651010",
            "statusCode": 200,
        },
        "source": "local",
    },
}


def completed(stdout: str, stderr: str, returncode: int) -> subprocess.CompletedProcess:
    return subprocess.CompletedProcess(args=[], returncode=returncode, stdout=stdout, stderr=stderr)


class FakeCLI:
    def __init__(self, tinyfish, firecrawl=None):
        self.tinyfish = tinyfish
        self.firecrawl = firecrawl
        self.commands = []

    def __call__(self, command, **_kwargs):
        self.commands.append(list(command))
        script = self.tinyfish if command[0] == "tinyfish" else self.firecrawl
        if isinstance(script, Exception):
            raise script
        if script is None:
            raise AssertionError(f"unexpected command: {command}")
        return completed(*script)

    def providers(self) -> list[str]:
        return [command[0] for command in self.commands]


def tinyfish_ok(text: str) -> tuple[str, str, int]:
    payload = {"results": [{"text": text, "title": "TinyFish Title", "final_url": "https://example.com/"}], "errors": []}
    return json.dumps(payload), "", 0


class QuotaFallbackTests(unittest.TestCase):
    def test_quota_exhaustion_falls_back_to_firecrawl_local(self):
        fake = FakeCLI(("", TINYFISH_QUOTA_STDERR, 1), (json.dumps(FIRECRAWL_EXAMPLE_PAYLOAD), "", 0))
        with mock.patch.object(collect.subprocess, "run", fake):
            result = collect.fetch_with_retries("https://example.com", 30, 40)

        self.assertTrue(result["ok"])
        self.assertEqual(result["provider"], "firecrawl-local")
        self.assertEqual(result["finalUrl"], "https://example.com/")
        self.assertEqual(result["title"], "Example Domain")
        self.assertIn("documentation examples", result["text"])
        self.assertEqual(result["fallback"]["from"], "tinyfish")
        self.assertIn("daily free Fetch limit", result["fallback"]["reason"])
        self.assertEqual(fake.providers(), ["tinyfish", "firecrawl-local"])

        firecrawl_command = fake.commands[1]
        self.assertEqual(
            firecrawl_command,
            [
                "firecrawl-local",
                "scrape",
                "--browser",
                "auto",
                "--format",
                "markdown",
                "--timeout",
                "30000",
                "https://example.com",
            ],
        )

    def test_public_only_is_passed_only_when_requested(self):
        fake = FakeCLI(("", TINYFISH_QUOTA_STDERR, 1), (json.dumps(FIRECRAWL_EXAMPLE_PAYLOAD), "", 0))
        with mock.patch.object(collect.subprocess, "run", fake):
            collect.fetch_with_retries("https://example.com", 30, 40, public_only=True)

        self.assertIn("--public-only", fake.commands[1])
        self.assertEqual(fake.commands[1][-1], "https://example.com")

    def test_non_quota_error_does_not_fall_back(self):
        blocked = {"results": [], "errors": [{"error": "bot_blocked", "status": 403}]}
        fake = FakeCLI((json.dumps(blocked), "", 0), (json.dumps(FIRECRAWL_EXAMPLE_PAYLOAD), "", 0))
        with mock.patch.object(collect.subprocess, "run", fake):
            result = collect.fetch_with_retries("https://example.com", 30, 40)

        self.assertFalse(result["ok"])
        self.assertEqual(result["provider"], "tinyfish")
        self.assertEqual(result["error"], "bot_blocked")
        self.assertNotIn("fallback", result)
        self.assertNotIn("firecrawl-local", fake.providers())

    def test_unparseable_output_does_not_fall_back(self):
        fake = FakeCLI(("not json at all", "boom", 2), (json.dumps(FIRECRAWL_EXAMPLE_PAYLOAD), "", 0))
        with mock.patch.object(collect.subprocess, "run", fake):
            result = collect.fetch_with_retries("https://example.com", 30, 40)

        self.assertFalse(result["ok"])
        self.assertTrue(result["error"].startswith("invalid json from tinyfish (exit 2)"))
        self.assertNotIn("firecrawl-local", fake.providers())

    def test_timeout_does_not_fall_back(self):
        timeout = subprocess.TimeoutExpired(cmd=["tinyfish"], timeout=30)
        fake = FakeCLI(timeout, (json.dumps(FIRECRAWL_EXAMPLE_PAYLOAD), "", 0))
        with mock.patch.object(collect.subprocess, "run", fake):
            result = collect.fetch_with_retries("https://example.com", 30, 40)

        self.assertFalse(result["ok"])
        self.assertEqual(result["error"], "timeout")
        self.assertEqual(fake.providers(), ["tinyfish", "tinyfish"])
        self.assertNotIn("fallback", result)

    def test_quota_error_in_a_parsed_payload_also_falls_back(self):
        quota_payload = json.loads(TINYFISH_QUOTA_STDERR)
        fake = FakeCLI((json.dumps(quota_payload), "", 1), (json.dumps(FIRECRAWL_EXAMPLE_PAYLOAD), "", 0))
        with mock.patch.object(collect.subprocess, "run", fake):
            result = collect.fetch_with_retries("https://example.com", 30, 40)

        self.assertEqual(result["provider"], "firecrawl-local")
        self.assertEqual(fake.providers(), ["tinyfish", "firecrawl-local"])


class FirecrawlParserTests(unittest.TestCase):
    def test_real_payload_normalizes_to_the_shared_result_shape(self):
        result = collect.parse_firecrawl_payload(FIRECRAWL_EXAMPLE_PAYLOAD, "https://example.com")

        self.assertEqual(
            set(result),
            {"ok", "provider", "text", "title", "author", "published", "finalUrl", "errors"},
        )
        self.assertTrue(result["ok"])
        self.assertEqual(result["provider"], "firecrawl-local")
        self.assertEqual(result["title"], "Example Domain")
        self.assertEqual(result["finalUrl"], "https://example.com/")
        self.assertEqual(result["errors"], [])
        self.assertIsNone(result["author"])
        self.assertIsNone(result["published"])

    def test_fragment_in_the_resolved_url_is_dropped(self):
        result = collect.parse_firecrawl_payload(FIRECRAWL_CONSTRUCTED_ARTICLE_PAYLOAD, "https://www.w3.org/TR/annotation-model/")

        self.assertEqual(result["finalUrl"], "https://www.w3.org/TR/annotation-model/")
        self.assertEqual(result["title"], "Web Annotation Data Model")

    def test_failure_payload_becomes_a_failed_result(self):
        result = collect.parse_firecrawl_payload(FIRECRAWL_FETCH_FAILED_PAYLOAD, "https://does-not-exist-xyz.invalid/")

        self.assertFalse(result["ok"])
        self.assertEqual(result["provider"], "firecrawl-local")
        self.assertTrue(result["error"].startswith("FETCH_FAILED: "))
        self.assertIn("tls handshake eof", result["error"])

    def test_empty_markdown_is_not_a_success(self):
        payload = {"success": True, "data": {"markdown": "   \n", "metadata": {"url": "https://example.com/"}}}

        result = collect.parse_firecrawl_payload(payload, "https://example.com")

        self.assertFalse(result["ok"])
        self.assertEqual(result["error"], "empty_text")

    def test_404_page_keeps_its_body_for_the_existing_classifier(self):
        payload = {
            "success": True,
            "data": {
                "markdown": "# Page Not Found\n\nThe server returned a \"404 - Not Found\" error.\n",
                "metadata": {"url": "https://www.w3.org/TR/gone/"},
            },
        }

        result = collect.parse_firecrawl_payload(payload, "https://www.w3.org/TR/gone/")

        self.assertTrue(result["ok"])
        self.assertEqual(collect.classify_text(collect.normalize_text(result["text"], False), 400), "dead-link")

    def test_deleted_x_page_classifies_as_dead_link(self):
        result = collect.parse_firecrawl_payload(FIRECRAWL_DELETED_X_PAYLOAD, "https://x.com/geoffreylitt/status/1098324572068651010")
        text = collect.normalize_text(result["text"], True)

        self.assertTrue(result["ok"])
        self.assertEqual(collect.classify_text(text, 400), "dead-link")


class FallbackFailureTests(unittest.TestCase):
    def test_firecrawl_failure_preserves_the_quota_error(self):
        fake = FakeCLI(
            ("", TINYFISH_QUOTA_STDERR, 1),
            (json.dumps(FIRECRAWL_FETCH_FAILED_PAYLOAD), "", 1),
        )
        with mock.patch.object(collect.subprocess, "run", fake):
            result = collect.fetch_with_retries("https://does-not-exist-xyz.invalid/", 30, 40)

        self.assertFalse(result["ok"])
        self.assertEqual(result["provider"], "firecrawl-local")
        self.assertTrue(result["error"].startswith("FETCH_FAILED: "))
        self.assertEqual(result["fallback"]["from"], "tinyfish")
        self.assertIn("daily free Fetch limit", result["fallback"]["reason"])

    def test_missing_firecrawl_binary_preserves_the_quota_error(self):
        fake = FakeCLI(("", TINYFISH_QUOTA_STDERR, 1), FileNotFoundError("firecrawl-local"))
        with mock.patch.object(collect.subprocess, "run", fake):
            result = collect.fetch_with_retries("https://example.com", 30, 40)

        self.assertFalse(result["ok"])
        self.assertEqual(result["error"], "firecrawl-local CLI not found on PATH")
        self.assertIn("daily free Fetch limit", result["fallback"]["reason"])

    def test_unparseable_firecrawl_output_preserves_the_quota_error(self):
        fake = FakeCLI(("", TINYFISH_QUOTA_STDERR, 1), ("garbage", "tls error", 3))
        with mock.patch.object(collect.subprocess, "run", fake):
            result = collect.fetch_with_retries("https://example.com", 30, 40)

        self.assertFalse(result["ok"])
        self.assertTrue(result["error"].startswith("invalid json from firecrawl-local (exit 3)"))
        self.assertIn("daily free Fetch limit", result["fallback"]["reason"])


class XPostCounterTests(unittest.TestCase):
    def test_changing_engagement_counters_normalize_to_the_same_text(self):
        body = "## Post\n\nYour notes website is still in my top 10 favorite websites ever."

        first = collect.normalize_text(body + "\n\n  2\n\n  6\n", True)
        second = collect.normalize_text(body + "\n\n  3\n\n  7\n", True)

        self.assertEqual(first, second)
        self.assertTrue(first.endswith("websites ever.\n"))

    def test_post_text_ending_in_prose_keeps_its_words(self):
        text = collect.normalize_text("## Post\n\nTwo of the six notes survived.\n", True)

        self.assertIn("Two of the six notes survived.", text)


class ProviderMetadataTests(unittest.TestCase):
    def setUp(self):
        self.cache = Path(tempfile.mkdtemp())
        self.item = {"id": "blog-example", "kind": "Blog", "topicCluster": "reading-knowledge", "url": "https://example.com/"}

    def test_item_record_names_the_fallback_provider(self):
        fake = FakeCLI(("", TINYFISH_QUOTA_STDERR, 1), (json.dumps(FIRECRAWL_EXAMPLE_PAYLOAD), "", 0))
        payload = dict(FIRECRAWL_EXAMPLE_PAYLOAD)
        payload["data"] = {**payload["data"], "markdown": ARTICLE_TEXT}
        fake.firecrawl = (json.dumps(payload), "", 0)

        with mock.patch.object(collect.subprocess, "run", fake):
            record, outcome = collect.collect_item(self.item, self.cache, 30, None, False)

        self.assertEqual(outcome, "new")
        self.assertEqual(record["status"], "fetched")
        self.assertEqual(record["fetchProvider"], "firecrawl-local")
        self.assertIn("daily free Fetch limit", record["fetchFallback"]["reason"])
        self.assertTrue((self.cache / record["fixture"]).is_file())

    def test_item_record_names_tinyfish_when_no_fallback_ran(self):
        fake = FakeCLI(tinyfish_ok(ARTICLE_TEXT), None)

        with mock.patch.object(collect.subprocess, "run", fake):
            record, _ = collect.collect_item(self.item, self.cache, 30, None, False)

        self.assertEqual(record["status"], "fetched")
        self.assertEqual(record["fetchProvider"], "tinyfish")
        self.assertNotIn("fetchFallback", record)

    def test_live_case_record_names_the_provider(self):
        case = {"id": "case-dead-link-x", "type": "dead-link", "url": "https://x.com/geoffreylitt/status/1098324572068651010"}
        result = {
            "ok": False,
            "provider": "firecrawl-local",
            "error": "page_not_found",
            "finalUrl": case["url"],
            "fallback": {"from": "tinyfish", "reason": "RATE_LIMIT_EXCEEDED"},
        }

        observed = collect.observe_case_result(case, result, self.cache, {}, None, write_fixtures=False)

        self.assertEqual(observed["status"], "dead-link")
        self.assertEqual(observed["fetchProvider"], "firecrawl-local")
        self.assertEqual(observed["fetchFallback"]["reason"], "RATE_LIMIT_EXCEEDED")

    def test_replay_case_record_gains_no_provider(self):
        case = {"id": "case-restricted-acm", "type": "restricted-extraction", "url": "https://dl.acm.org/doi/10.1145/3359591.3359737"}
        replay_result = {
            "ok": True,
            "text": "Several features on this page require Premium Access.",
            "finalUrl": case["url"],
            "title": None,
            "errors": [],
            "error": None,
        }

        observed = collect.observe_case_result(case, replay_result, self.cache, {}, None, write_fixtures=False)

        self.assertEqual(observed["status"], "restricted")
        self.assertNotIn("fetchProvider", observed)


class ItemFixtureRetentionTests(unittest.TestCase):
    def setUp(self):
        self.cache = Path(tempfile.mkdtemp())
        self.item = {"id": "blog-example", "kind": "Blog", "topicCluster": "reading-knowledge", "url": "https://example.com/"}
        self.fake = FakeCLI(tinyfish_ok(ARTICLE_TEXT), None)
        self.patch = mock.patch.object(collect.subprocess, "run", self.fake)
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def run_item(self, existing):
        return collect.collect_item(self.item, self.cache, 30, existing, False)

    def test_two_different_errors_and_a_short_body_all_converge_to_one_stale_record(self):
        fetched, outcome = self.run_item(None)
        self.assertEqual(outcome, "new")
        self.assertEqual(fetched["status"], "fetched")
        fixture = self.cache / fetched["fixture"]
        self.assertTrue(fixture.is_file())

        self.fake.tinyfish = (json.dumps({"results": [], "errors": [{"error": "target_unreachable"}]}), "", 0)
        first_error, outcome = self.run_item(fetched)
        self.assertEqual(outcome, "stale")
        self.assertEqual(first_error["status"], "stale")
        self.assertEqual(first_error["error"], "target_unreachable")
        self.assertEqual(first_error["lastAttemptProvider"], "tinyfish")

        self.fake.tinyfish = (json.dumps({"results": [], "errors": [{"error": "connection reset"}]}), "", 0)
        second_error, outcome = self.run_item(first_error)
        self.assertEqual(outcome, "stale")
        self.assertEqual(second_error["status"], "stale")
        self.assertEqual(second_error["error"], "connection reset")

        self.fake.tinyfish = tinyfish_ok("too short to be a body")
        short_body, outcome = self.run_item(second_error)
        self.assertEqual(outcome, "stale")
        self.assertEqual(short_body["status"], "stale")
        self.assertEqual(short_body["error"], "classified missing-body")

        for retained in (first_error, second_error, short_body):
            self.assertEqual(retained["fixture"], fetched["fixture"])
            self.assertEqual(retained["contentSha256"], fetched["contentSha256"])
            self.assertEqual(retained["contentChars"], fetched["contentChars"])
            self.assertEqual(retained["mediaType"], fetched["mediaType"])
            self.assertEqual(retained["retrievedAt"], fetched["retrievedAt"])
            self.assertEqual(retained["fetchProvider"], "tinyfish")

        self.assertEqual(short_body["contentSha256"], collect.sha256_file(fixture))
        self.assertTrue(fixture.is_file())

    def test_stale_record_keeps_the_quota_fallback_when_the_fallback_fails(self):
        fetched, _ = self.run_item(None)
        self.assertEqual(fetched["status"], "fetched")
        self.assertNotIn("fetchFallback", fetched)

        self.fake.tinyfish = ("", TINYFISH_QUOTA_STDERR, 1)
        self.fake.firecrawl = (json.dumps(FIRECRAWL_FETCH_FAILED_PAYLOAD), "", 1)

        stale, outcome = self.run_item(fetched)

        self.assertEqual(outcome, "stale")
        self.assertEqual(stale["status"], "stale")
        self.assertEqual(stale["fetchProvider"], "tinyfish")
        self.assertEqual(stale["lastAttemptProvider"], "firecrawl-local")
        self.assertEqual(stale["fetchFallback"]["from"], "tinyfish")
        self.assertIn("daily free Fetch limit", stale["fetchFallback"]["reason"])
        self.assertTrue(stale["error"].startswith("FETCH_FAILED: "))
        self.assertEqual(stale["fixture"], fetched["fixture"])
        self.assertEqual(stale["contentSha256"], fetched["contentSha256"])

        repeated, outcome = self.run_item(stale)

        self.assertEqual(outcome, "unchanged")
        self.assertEqual(repeated, stale)

    def test_repeated_identical_failure_rewrites_nothing(self):
        fetched, _ = self.run_item(None)
        self.fake.tinyfish = (json.dumps({"results": [], "errors": [{"error": "target_unreachable"}]}), "", 0)
        stale, _ = self.run_item(fetched)

        repeated, outcome = self.run_item(stale)

        self.assertEqual(outcome, "unchanged")
        self.assertEqual(repeated, stale)

    def test_duplicate_and_long_pdf_cases_still_read_the_retained_fixture(self):
        fetched, _ = self.run_item(None)
        self.fake.tinyfish = (json.dumps({"results": [], "errors": [{"error": "target_unreachable"}]}), "", 0)
        stale, _ = self.run_item(fetched)

        self.fake.tinyfish = tinyfish_ok(ARTICLE_TEXT)
        duplicate = {
            "id": "case-duplicate",
            "type": "duplicate",
            "url": "https://example.com/",
            "targetItemId": self.item["id"],
            "expect": {"status": "fetched"},
        }
        observed = collect.observe_case_result(
            duplicate,
            collect.fetch_with_retries(duplicate["url"], 30),
            self.cache,
            {self.item["id"]: stale},
            None,
            write_fixtures=False,
        )
        status, failures = collect.evaluate_case(duplicate, observed, {self.item["id"]: stale})

        self.assertEqual((status, failures), ("pass", []))

        long_pdf = {
            "id": "case-long-pdf",
            "type": "long-pdf",
            "targetItemId": self.item["id"],
            "expect": {"status": "fetched", "mediaType": "text/markdown", "minChars": 400},
        }
        _, long_pdf_failures = collect.evaluate_case(long_pdf, {}, {self.item["id"]: stale})

        self.assertEqual(long_pdf_failures, ["status stale != fetched"])


class RedactionTests(unittest.TestCase):
    def test_mixed_paragraph_keeps_only_the_marker_substring(self):
        abstract = "We present a new system for local-first software that stores data on the client."
        text = (
            "Several features on this page require Premium Access. "
            f"{abstract}\n\n{abstract}"
        )

        stored, metadata = collect.redact_restricted_text(text)

        self.assertEqual(stored, "require Premium Access\n")
        self.assertNotIn("local-first", stored)
        self.assertEqual(metadata["markers"], ["require Premium Access"])
        self.assertEqual(metadata["retainedChars"], len(stored))
        self.assertEqual(metadata["removedChars"], len(text) - len("require Premium Access"))

    def test_marker_line_without_punctuation_drops_the_following_prose(self):
        prose = "We present a local-first system that stores data on the client and syncs it."
        text = f"Several features on this page require Premium Access\n{prose}"

        stored, metadata = collect.redact_restricted_text(text)

        self.assertEqual(stored, "require Premium Access\n")
        self.assertNotIn("local-first", stored)
        self.assertEqual(collect.non_marker_words(stored), "")
        self.assertEqual(metadata["removedChars"], len(text) - len("require Premium Access"))

    def test_multiple_markers_keep_a_non_negative_removed_count(self):
        text = "captcha. captcha. captcha. captcha. captcha."

        stored, metadata = collect.redact_restricted_text(text)

        self.assertEqual(stored, "captcha\ncaptcha\ncaptcha\ncaptcha\ncaptcha\n")
        self.assertEqual(metadata["removedChars"], len(text) - 5 * len("captcha"))
        self.assertGreaterEqual(metadata["removedChars"], 0)
        self.assertEqual(collect.non_marker_words(stored), "")

    def test_replay_with_article_text_is_rejected_by_validation(self):
        manifest = json.loads((collect.ROOT / "corpus" / "manifest.json").read_text(encoding="utf-8"))
        root = Path(tempfile.mkdtemp())
        case = next(case for case in manifest["devCases"] if case["id"] == "case-restricted-acm")
        body = "Several features on this page require Premium Access. We present a local-first system stored on the client."
        payload = self.replay_payload(case, body + "\n")
        replay = root / case["replay"]
        replay.parent.mkdir(parents=True)
        replay.write_text(json.dumps(payload), encoding="utf-8")

        with self.assertRaises(collect.ValidationError) as caught:
            collect.validate_manifest(manifest, root)

        self.assertIn("not a restriction marker", str(caught.exception))
        self.assertIn("local-first system", str(caught.exception))

    def test_replay_with_newline_separated_prose_is_rejected_by_validation(self):
        manifest = json.loads((collect.ROOT / "corpus" / "manifest.json").read_text(encoding="utf-8"))
        root = Path(tempfile.mkdtemp())
        case = next(case for case in manifest["devCases"] if case["id"] == "case-restricted-acm")
        body = "Several features on this page require Premium Access\nWe present a local-first system stored on the client."
        payload = self.replay_payload(case, body + "\n")
        replay = root / case["replay"]
        replay.parent.mkdir(parents=True)
        replay.write_text(json.dumps(payload), encoding="utf-8")

        with self.assertRaises(collect.ValidationError) as caught:
            collect.validate_manifest(manifest, root)

        self.assertIn("not a restriction marker", str(caught.exception))
        self.assertIn("local-first system", str(caught.exception))

    def replay_payload(self, case: dict, text: str) -> dict:
        return {
            "schema": collect.REPLAY_SCHEMA,
            "caseId": case["id"],
            "url": case["url"],
            "recordedAt": "2026-01-01T00:00:00Z",
            "expectedStatus": case["expect"]["status"],
            "redaction": {
                "policy": "restricted-markers-only",
                "retainedChars": len(text),
                "removedChars": 0,
            },
            "recorded": {"ok": True, "finalUrl": case["url"], "text": text},
        }

    def test_record_replay_refuses_a_case_without_a_url(self):
        manifest = json.loads((collect.ROOT / "corpus" / "manifest.json").read_text(encoding="utf-8"))
        args = collect.parse_args([])

        with mock.patch.object(collect.subprocess, "run", side_effect=AssertionError("network call")):
            code = collect.record_replay(manifest, Path(tempfile.mkdtemp()), args, "case-long-pdf-nist")

        self.assertEqual(code, 2)

    def test_record_replay_refuses_a_record_that_validation_rejects(self):
        root = Path(tempfile.mkdtemp())
        case = {
            "id": "case-restricted-example",
            "type": "restricted-extraction",
            "url": "https://example.com/",
            "expect": {"status": "restricted"},
            "replay": "corpus/replays/case-restricted-example.json",
        }
        leaked = "require Premium Access but the abstract body follows here.\n"
        fake = FakeCLI(tinyfish_ok("Several features on this page require Premium Access."), None)

        def leaky_redaction(_text):
            return leaked, {
                "policy": "restricted-markers-only",
                "markers": ["require Premium Access"],
                "retainedChars": len(leaked),
                "removedChars": 0,
            }

        with mock.patch.object(collect, "ROOT", root), mock.patch.object(collect.subprocess, "run", fake), mock.patch.object(
            collect, "redact_restricted_text", leaky_redaction
        ), mock.patch("sys.stderr") as stderr:
            code = collect.record_replay({"devCases": [case]}, root, collect.parse_args([]), case["id"])

        self.assertEqual(code, 2)
        self.assertFalse((root / case["replay"]).exists())
        self.assertIn("not a restriction marker", "".join(str(call) for call in stderr.write.call_args_list))

    def test_record_replay_accepts_a_multi_marker_response(self):
        root = Path(tempfile.mkdtemp())
        case = {
            "id": "case-restricted-banner",
            "type": "restricted-extraction",
            "url": "https://example.com/",
            "expect": {"status": "restricted"},
            "replay": "corpus/replays/case-restricted-banner.json",
        }
        source = "captcha. captcha. captcha. captcha."
        fake = FakeCLI(tinyfish_ok(source), None)

        with mock.patch.object(collect, "ROOT", root), mock.patch.object(collect.subprocess, "run", fake):
            code = collect.record_replay({"devCases": [case]}, root, collect.parse_args([]), case["id"])

        payload = json.loads((root / case["replay"]).read_text(encoding="utf-8"))
        self.assertEqual(code, 0)
        self.assertEqual(payload["recorded"]["text"], "captcha\ncaptcha\ncaptcha\ncaptcha\n")
        self.assertEqual(payload["redaction"]["removedChars"], len(source) - 4 * len("captcha"))
        self.assertEqual(payload["redaction"]["retainedChars"], len(payload["recorded"]["text"]))
        self.assertEqual(collect.replay_payload_errors(payload, case, case["id"]), [])
    def test_record_replay_refuses_an_empty_error_response(self):
        root = Path(tempfile.mkdtemp())
        case = {
            "id": "case-restricted-empty",
            "type": "restricted-extraction",
            "url": "https://example.com/",
            "expect": {"status": "restricted"},
            "replay": "corpus/replays/case-restricted-empty.json",
        }
        replay = root / case["replay"]
        replay.parent.mkdir(parents=True)
        replay.write_text("keep existing evidence", encoding="utf-8")
        fake = FakeCLI((json.dumps({"results": [], "errors": [{"error": "bot_blocked"}]}), "", 0), None)

        with mock.patch.object(collect, "ROOT", root), mock.patch.object(collect.subprocess, "run", fake):
            code = collect.record_replay({"devCases": [case]}, root, collect.parse_args([]), case["id"])

        self.assertEqual(code, 2)
        self.assertEqual(replay.read_text(encoding="utf-8"), "keep existing evidence")

    def test_failure_reuse_compares_fallback_metadata(self):
        item = {"id": "blog-example", "kind": "Blog", "topicCluster": "reading-knowledge", "url": "https://example.com/"}
        existing = {
            "status": "failed",
            "finalUrl": "https://example.com/",
            "error": "timeout",
            "contentChars": 0,
            "fixture": None,
            "fetchProvider": "tinyfish",
        }
        result = {
            "provider": "firecrawl-local",
            "fallback": {"from": "tinyfish", "reason": "quota exhausted"},
            "error": "timeout",
        }

        record, outcome = collect.failed_item_record(
            item,
            Path(tempfile.mkdtemp()),
            existing,
            result,
            "failed",
            "timeout",
            "https://example.com/",
            0,
            "2026-01-01T00:00:00Z",
        )

        self.assertEqual(outcome, "failed")
        self.assertEqual(record["fetchFallback"]["reason"], "quota exhausted")
        self.assertEqual(record["fetchProvider"], "firecrawl-local")
    def test_equivalent_case_success_keeps_evidence_provider(self):
        case = {
            "id": "case-missing-body",
            "type": "missing-body",
            "url": "https://example.com/",
            "expect": {"status": "missing-body"},
        }
        first = {"ok": True, "provider": "tinyfish", "text": "tiny", "finalUrl": "https://example.com/"}
        second = {
            "ok": True,
            "provider": "firecrawl-local",
            "fallback": {"from": "tinyfish", "reason": "quota"},
            "text": "tiny",
            "finalUrl": "https://example.com/",
        }
        third = {
            "ok": True,
            "provider": "firecrawl-local",
            "text": "a different short body",
            "finalUrl": "https://example.com/",
        }

        with mock.patch.object(collect, "fetch_with_retries", side_effect=[first, second, third]):
            original, first_outcome = collect.collect_case(case, Path(tempfile.mkdtemp()), 30, {}, None)
            reused, second_outcome = collect.collect_case(case, Path(tempfile.mkdtemp()), 30, {}, original)
            changed, third_outcome = collect.collect_case(case, Path(tempfile.mkdtemp()), 30, {}, original)

        self.assertEqual(first_outcome, "new")
        self.assertEqual(second_outcome, "unchanged")
        self.assertEqual(reused, original)
        self.assertEqual(reused["observed"]["fetchProvider"], "tinyfish")
        self.assertEqual(third_outcome, "updated")
        self.assertNotEqual(changed["observed"]["contentChars"], original["observed"]["contentChars"])


class ErrorClassificationTests(unittest.TestCase):
    def test_blocked_target_is_a_failure_not_a_restriction(self):
        self.assertEqual(collect.classify_error("BLOCKED_TARGET"), "failed")
        self.assertEqual(collect.classify_error("firecrawl-local: BLOCKED_TARGET: resolver refused"), "failed")

    def test_bot_blocked_and_explicit_access_denied_stay_restricted(self):
        self.assertEqual(collect.classify_error("bot_blocked"), "restricted")
        self.assertEqual(collect.classify_error("access_denied"), "restricted")
        self.assertEqual(collect.classify_error("403 Forbidden"), "restricted")

    def test_auth_login_hint_is_a_failure_not_a_restriction(self):
        self.assertEqual(collect.classify_error("login_required"), "failed")
        self.assertEqual(collect.classify_error("You must login to continue"), "failed")

    def test_explicit_login_wall_text_still_classifies_as_restricted(self):
        self.assertEqual(collect.classify_error("403 forbidden"), "restricted")
        self.assertEqual(collect.classify_text("Please log in to continue reading.", 400), "restricted")

    def test_auth_error_payload_does_not_become_a_restricted_item(self):
        fake = FakeCLI((json.dumps({"results": [], "errors": [{"error": "login_required"}]}), "", 0), None)

        with mock.patch.object(collect.subprocess, "run", fake):
            record, outcome = collect.collect_item(
                {"id": "blog-example", "kind": "Blog", "topicCluster": "reading-knowledge", "url": "https://example.com/"},
                Path(tempfile.mkdtemp()),
                30,
                None,
                False,
            )

        self.assertEqual((record["status"], outcome), ("failed", "failed"))


if __name__ == "__main__":
    unittest.main()
