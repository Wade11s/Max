# Corpus collector

Smallest rerunnable collector for [`../../corpus/manifest.json`](../../corpus/manifest.json). One Python 3 file, standard library only, TinyFish CLI for fetching.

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

## Behavior

- Loads and validates the manifest before any network call. Validates kinds, counts, clusters, IDs, HTTPS URLs, source metadata, license fields, relation targets and qualifiers, all six case types, and that every declared replay fixture exists under `corpus/replays/` and matches its case.
- Fetches each item with `tinyfish fetch content get --format markdown`. No `agent`, `browser`, `curl`, or `wget`.
- Normalizes whitespace while preserving line indentation. X post view counters and trailing `Views` blocks are removed because they change between fetches.
- Writes text to `.cache/corpus/items/<id>.md` and `.cache/corpus/cases/<id>.md`.
- Writes `.cache/corpus/corpus.lock.json` with status, final URL, retrieval time, SHA-256, character count, media type, fixture path, and error.
- Classifies failures as `dead-link`, `restricted`, `missing-body`, or `failed`. A paywall banner inside the page header, the first 600 characters, marks a page `restricted` regardless of length, because the article body is gated. Failed extraction never produces an empty successful fixture. A failed re-fetch of an item that already has content becomes `stale` and keeps the old fixture.
- On rerun, identical content leaves the fixture and lock byte-identical. The second run reports `unchanged` and does not rewrite retrieval times. `--force` rewrites on purpose.
- `--offline` runs no fetch. It validates the manifest and sends every replay-backed case through the same observation and evaluation path as the default run. CI uses it to prove the recorded case without TinyFish credentials.

## Replays and live observation

A dev case may declare `replay: "corpus/replays/<case-id>.json"`. The path is relative to the repository root. The default run reads that recorded response, sends it through the same normalize and classify path a live fetch uses, and never calls the network for that case. Live fetches and replays share `observe_case_result`, so a replay proves the extraction logic rather than restating the expectation.

- `--record-replay <case-id>` fetches the case URL once and writes the recorded payload under `corpus/replays/` with its URL, final URL, recording time, and status. Re-record only on purpose. The lock reports the replay hash.
- A restricted recording is redacted before it is written. Only paragraphs that contain a paywall or restriction marker are kept, so no article body, abstract, reference list, or publisher copyright text is stored. The payload carries `redaction` metadata with the policy, kept and dropped paragraph counts, retained and removed character counts, and the redaction time. `--record-replay` refuses to write when the response has no marker paragraph, and refuses when the redacted text no longer classifies as the expected status.
- `--offline` validates the manifest and runs every replay-backed case from its source fixture. It never calls the network and needs no TinyFish credentials.
- `--observe-live` fetches every replay-backed case live, writes `.cache/corpus/observations/<case-id>.json` with the timestamp and whether it still matches the expectation, and exits `0`. Observations never enter the lock and never gate acceptance.
- A missing replay fails manifest validation with the recording command to run, so a clean checkout cannot silently fall back to the live page.


## Relation enum

The manifest uses the product enum `related`, `extends`, `contradicts`. Detail such as `same-work-as`, `same-author`, `cites`, `references`, `mentions`, and `topic-overlap` is carried in the optional `qualifier` field and validated against a known set. Every relation needs an `evidence` string, and a `contradicts` edge must quote both sides so the disagreement can be checked against the fixtures.

## PDFs

TinyFish returned full markdown text for every PDF in this corpus, including the 150k+ character NIST report. No binary download fallback was needed, so no `curl` or `wget` path exists.
