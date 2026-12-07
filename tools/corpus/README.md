# Corpus collector

Smallest rerunnable collector for [`../../corpus/manifest.json`](../../corpus/manifest.json). One Python 3 file, standard library only, TinyFish CLI for fetching with a `firecrawl-local` quota fallback.

## Usage

```sh
python3 tools/corpus/collect.py --check-only
python3 tools/corpus/collect.py --offline
python3 tools/corpus/collect.py
python3 tools/corpus/collect.py --force
python3 tools/corpus/collect.py --record-replay case-restricted-acm
python3 tools/corpus/collect.py --observe-live
```

Exit codes: `0` pass, `1` manifest or tool error, `2` item or case acceptance failure.

Tests: `python3 -m unittest discover -s tools/corpus -t tools/corpus`. They stub the CLI boundary, so they make no network call.

## Behavior

- Loads and validates the manifest before any network call. Validates kinds, counts, clusters, IDs, HTTPS URLs, source metadata, license fields, relation targets and qualifiers, all six case types, and that every declared replay fixture exists under `corpus/replays/` and matches its case.
- Fetches each item with `tinyfish fetch content get --format markdown`. No `agent`, `browser`, `curl`, or `wget`.
- When TinyFish answers with a quota or rate-limit signal, one `firecrawl-local scrape --browser auto --format markdown --timeout <ms>` runs instead and the result re-enters the same normalize and classify path. A quota signal is an HTTP `429` or a quota error code (`RATE_LIMIT_EXCEEDED`, `QUOTA_EXCEEDED`, `INSUFFICIENT_CREDITS`, `TOO_MANY_REQUESTS`), read from stdout or, when TinyFish writes its error there, stderr. Nothing else falls back: a missing TinyFish binary, a timeout, an unparseable payload, or a content-quality verdict stays a TinyFish verdict.
- Every fetch result carries one normalized shape at that boundary: `ok`, `provider`, `text`, `title`, `author`, `published`, `finalUrl`, `errors`, plus `error` and `quotaLimited` on failure and `fallback` when the fallback ran. The Firecrawl parser reads the real envelope (`success`, `data.markdown`, `data.metadata.title`, `data.metadata.url`) and drops the in-page fragment from the final URL.
- The lock records `fetchProvider` (`tinyfish` or `firecrawl-local`) on every item and on every live case, and `fetchFallback` with the primary quota error. These fields identify the attempt that produced the stored evidence. An equivalent later case success leaves that record unchanged when only provider or provider-specific error details differ. The command output is the latest-attempt log. A failed fallback keeps that quota error in `fetchFallback.reason` beside the Firecrawl error. A failed refetch that keeps a fixture moves the fallback onto the stale record too, so the quota signal and `lastAttemptProvider` survive next to the retained content.
- `--firecrawl-public-only` adds `--public-only` to the Firecrawl command. It is off by default because a proxy resolver hands back non-public addresses for public hosts (measured here: every host resolved to `198.18.0.0/15`, so the CLI refused all of them with `BLOCKED_TARGET`). `BLOCKED_TARGET` classifies as `failed`, while `bot_blocked`, `403`/`401`, and explicit `access denied` responses stay `restricted`.
- A failed refetch of an item that already has a usable fixture converges to `stale` and keeps the fixture, the content hash, the character count, the media type, and the original retrieval time. That holds for a second, different error and for an `ok` response that now classifies as `missing-body`, `restricted`, or `dead-link`. A repeated identical failure returns the stored record unchanged, so no timestamp and no lock byte moves.
- Normalizes whitespace while preserving line indentation. X post view counters and trailing `Views` blocks are removed because they change between fetches, and so is a trailing block of bare engagement counts.
- Writes text to `.cache/corpus/items/<id>.md` and `.cache/corpus/cases/<id>.md`.
- Writes `.cache/corpus/corpus.lock.json` with status, final URL, retrieval time, SHA-256, character count, media type, fixture path, and error.
- Classifies failures as `dead-link`, `restricted`, `missing-body`, or `failed`. A paywall banner inside the page header, the first 600 characters, marks a page `restricted` regardless of length, because the article body is gated. Failed extraction never produces an empty successful fixture. A failed re-fetch of an item that already has content becomes `stale` and keeps the old fixture.
- On rerun, identical content leaves the fixture and lock byte-identical. The second run reports `unchanged` and does not rewrite retrieval times. `--force` rewrites on purpose.
- `--offline` runs no fetch. It validates the manifest and sends every replay-backed case through the same observation and evaluation path as the default run. CI uses it to prove the recorded case without TinyFish credentials.

## Replays and live observation

A dev case may declare `replay: "corpus/replays/<case-id>.json"`. The path is relative to the repository root. The default run reads that recorded response, sends it through the same normalize and classify path a live fetch uses, and never calls the network for that case. Live fetches and replays share `observe_case_result`, so a replay proves the extraction logic rather than restating the expectation. Validation rejects any recorded text that is not a restriction marker, so a re-recording cannot smuggle article prose past the redaction, including prose that follows a marker line without punctuation.

- `--record-replay <case-id>` fetches the case URL once and writes the recorded payload under `corpus/replays/` with its URL, final URL, recording time, and status. Re-record only on purpose. The lock reports the replay hash.
- A restricted recording is redacted before it is written. Only the exact matched paywall or restriction marker substrings are kept, so no article body, abstract, reference list, or publisher copyright text is stored. A paragraph that mixes a banner with article prose keeps only the marker text, and so does a marker line with no punctuation followed by prose. The payload carries `redaction` metadata with the policy, the kept markers, the retained and removed character counts, and the redaction time. `removedChars` counts original characters left out of the record, so joining markers never makes it negative. `--record-replay` validates the record against the same replay checks `--check-only` runs before it writes, and refuses when the response has no marker, when the response has no textual evidence, when the redacted text no longer classifies as the expected status, when the record would fail validation, and when the case has no URL to fetch (a `long-pdf` case reads a collected item).
- `--offline` validates the manifest and runs every replay-backed case from its source fixture. It never calls the network and needs no TinyFish credentials.
- `--observe-live` fetches every replay-backed case live, writes `.cache/corpus/observations/<case-id>.json` with the timestamp and whether it still matches the expectation, and exits `0`. Observations never enter the lock and never gate acceptance.
- A missing replay fails manifest validation with the recording command to run, so a clean checkout cannot silently fall back to the live page.


## Relation enum

The manifest uses the product enum `related`, `extends`, `contradicts`. Detail such as `same-work-as`, `same-author`, `cites`, `references`, `mentions`, and `topic-overlap` is carried in the optional `qualifier` field and validated against a known set. Every relation needs an `evidence` string, and a `contradicts` edge must quote both sides so the disagreement can be checked against the fixtures.

## PDFs

TinyFish returned full markdown text for every PDF in this corpus, including the 150k+ character NIST report. No binary download fallback was needed, so no `curl` or `wget` path exists.
