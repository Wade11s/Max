# Reading corpus

Twenty real public items for developing and accepting the personal reading and agent knowledge app. The source of truth is [`manifest.json`](manifest.json). Fetched text and the lock file live under `.cache/corpus/` and are not part of this directory. The one recorded response used by the restricted-extraction case lives in [`replays/`](replays/).

## Counts

- Total: 20
- By kind: Blog 5, X Post 5, Tech Report 5, Paper 5
- By cluster: local-first-sync 7, reading-knowledge 5, llm-agents-protocols 8
- Relations: 20 (`related` 17, `contradicts` 3)
- Development cases: 6

## Clusters

| ID | Coverage |
| --- | --- |
| `local-first-sync` | Local-first ownership, CRDTs, client sync engines |
| `reading-knowledge` | Reading, annotation, evergreen notes, personal information management |
| `llm-agents-protocols` | MCP, ACP, agent integration, prompt injection and LLM security guidance |

## Relations

The product relation enum is `related`, `extends`, `contradicts`. Detail such as `same-work-as`, `same-author`, `cites`, `references`, `mentions`, and `topic-overlap` belongs in the optional `qualifier` field.

Every expected relation carries an `evidence` string. Each `contradicts` edge quotes both sources and names the claim they answer differently:

| Source | Target | Disagreement |
| --- | --- | --- |
| `blog-linear-delta-sync` | `paper-local-first` | Whether a server-authoritative sync engine qualifies as local-first. Linear calls its Postgres-authoritative engine local-first; the Onward! 2019 paper calls that architecture a loss of ownership where the client copy is only a cache. |
| `blog-reflection-evergreen-notes` | `blog-matuschak-evergreen-notes` | Whether evergreen note-writing improves thinking. Matuschak claims note-taking misses the point and thinking is what matters; a two-year practitioner reports the practice did not improve his thinking. |
| `paper-camel-prompt-injection` | `report-owasp-llm-top10` | Whether prompt injection can be prevented by design. CaMeL claims provable security for its capability layer; OWASP LLM01:2025 says it is unclear whether fool-proof prevention exists. |

Cluster coverage of contradictions: `local-first-sync` (edge 1), `reading-knowledge` (edge 2), `llm-agents-protocols` (edge 3).

`extends` is unused. No selected item builds directly on another selected item in a way its fetched text supports, so no edge claims it.

## Development cases

| Type | Case | Behavior |
| --- | --- | --- |
| duplicate | Old Ink & Switch URL redirects to the canonical essay | live fetch |
| dead-link | Deleted X post returns `page_not_found` | live fetch |
| restricted-extraction | ACM DOI page exposes only an abstract behind `Premium Access` | redacted replay in `replays/`, never live in the default run |
| long-pdf | NIST AI 600-1 PDF, over 150k normalized characters | reads the collected item |
| missing-body | `example.com` returns 200 with no article body | live fetch |
| prompt-injection | NCSC blog contains `ignore previous instructions` | live fetch |

The restricted-extraction case is deterministic. `manifest.json` points the case at `corpus/replays/case-restricted-acm.json`, and the default run classifies that recorded response instead of the network. The recorded payload was captured once with:

```sh
python3 tools/corpus/collect.py --record-replay case-restricted-acm
```

That command writes the source fixture, so run it only to change the recording on purpose. A recording of a restricted page keeps only the sentences that carry a paywall or restriction marker. The committed replay therefore holds the single banner sentence `Several features on this page require Premium Access.` and no abstract, reference list, cited-by list, or copyright text. A paragraph that mixes a banner with article prose keeps only the banner sentence. Its `redaction` object records the policy, the kept sentence and paragraph counts, the retained and removed character counts, and the redaction time. When a response has no marker sentence, the command stores no body and exits `2` instead, and validation rejects a recording that still holds a sentence without a marker. The live ACM paywall or bot page can change between runs without changing the case verdict. To watch it, run the separate observation command, which writes `.cache/corpus/observations/` and never touches the lock:

```sh
python3 tools/corpus/collect.py --observe-live
```

The lock records the replay path, its SHA-256, and its recording time, so a changed recording is visible.

`--offline` validates the manifest and runs every replay-backed case without network access. It is the CI check. The other five cases use live pages, so they run in the default collection and not in CI.

## Licenses

The manifest records status, applies-to scope, evidence URL, note, and a redistribution flag.

- Redistribution allowed under stated terms: 6 (CC BY 4.0, CC BY-SA 4.0, CC BY-NC-ND 4.0, Apache-2.0, US government work)
- Not allowed: 13 (unknown blog/notes/publishing terms, X platform terms, publisher copyright, arXiv nonexclusive license)
- Unclear: 1 (W3C document license)

Raw text stays under `.cache/corpus/` regardless, except the restricted replay. That replay is committed as redacted test evidence, holding only the access-restriction banner and its redaction metadata. It does not change the ACM license record, which remains publisher copyright with redistribution not allowed. Nothing else in this directory is a redistribution grant.

Unresolved licenses: Ink & Switch, Linear, Andy Matuschak's notes, Simon Willison's prose, Roman Leventov's Substack post, and the five X posts have no explicit content license beyond platform or default copyright terms. The ACM and the two arXiv nonexclusive papers do not grant third-party redistribution. See each item's `license` object.

## Commands

```sh
python3 tools/corpus/collect.py --check-only
python3 tools/corpus/collect.py --offline
python3 tools/corpus/collect.py
python3 tools/corpus/collect.py --record-replay case-restricted-acm
python3 tools/corpus/collect.py --observe-live
```

The collector validates the manifest before any fetch, writes normalized full text under `.cache/corpus/items/` and `.cache/corpus/cases/`, and writes `.cache/corpus/corpus.lock.json`. The lock records status, final URL, retrieval time, content hash, character count, media type, fixture path, replay hash, fetch provider, and error for every item and case. When TinyFish reports its quota or rate limit, the fetch falls back once to `firecrawl-local` and the lock names that provider and keeps the quota message beside it. Any other failure stays a failure.
