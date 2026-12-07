# Personal reader initial-version requirements

## Purpose

Build a local-first desktop app that helps one user finish saved reading and retain traceable knowledge. The core loop is capture, triage, read, connect, and save a note.

The initial version runs on macOS. The app UI uses English. Agent output defaults to Chinese, preserves original quotations, and supports a language override per task.

## Initial scope

The initial version includes:

- URL and local PDF capture.
- Blog, X Post, Tech Report, and Paper content types.
- Today, Inbox, Timeline, Library, Notes, Reader, Related, and Tag views.
- Human and Agent tagging.
- Reading state, progress, Shortlist, Archive, and reading history.
- Local Pi Summary and Chat with citations.
- Explainable relations to prior reading.
- fx through ACP v1 behind the same task interface.
- A independently collected real-content corpus and real-app verification.

The initial version excludes:

- Accounts, collaboration, public sharing, payments, and multi-tenant services.
- Mobile apps and cross-device sync.
- Full X timeline sync, RSS, newsletter mailboxes, and Notion import.
- Multi-document synthesis, generated Wiki pages, and global Library Chat.
- Windows and Linux release verification.
- Automatic deployment or installer publication.

Later releases add multi-document synthesis, Wiki pages, complete export, Trash recovery, and additional Agents.

## Information architecture

Every ContentItem has one canonical record. Navigation entries query that record instead of moving copies between lists.

The main navigation contains:

- **Today**. Continue Reading, Shortlist, and separately labeled Agent recommendations.
- **Inbox**. New captures that need a triage decision.
- **Timeline**. Backlog and reading history over time.
- **Library**. All content with filters and saved views.
- **Notes**. User notes and saved Agent output.

Content type, source, author, reading state, tag, and date act as filters. Users can pin saved views and selected tags.

Today works without an Agent. Users control order and can remove items. The view shows total estimated reading time without creating automatic deadlines. Weekly review reports saved, finished, skimmed, archived, and stale items without streaks or punitive indicators.

Timeline defaults to acquisition time. A day or week shows how many items were saved and how many remain. A separate mode shows completion history. Only explicit reading plans use planned dates.

## Conceptual domain model

The production schema remains an architecture decision. These conceptual records define required behavior.

### Resources and content

A Resource has a stable identity and a kind. Articles, saved passages, highlights, notes, and saved Agent artifacts are taggable Resources. Transient Chat messages and relations are not taggable Resources.

A ContentItem has a canonical identity, content type, current content version, reading state, optional completion kind, progress, acquisition time, last-opened time, optional completion time, optional archive time, and optional Shortlist or plan metadata.

A ContentVersion has source locations, a content hash, extraction state, local storage references, and retrieval metadata. Source changes create versions instead of overwriting prior evidence.

### Reading

Reading state is `unread`, `reading`, or `finished`.

Completion kind is `read` or `skimmed`. Archive is independent of reading state. Archiving unread content means that the user does not intend to read it. Opening content, generating a Summary, or using Chat never finishes reading automatically.

Progress and last-opened time support Continue Reading. Reading state and Archive must not be overloaded into one field.

### Tags

A Tag has a stable identity, a canonical name, aliases, origin, and audit history. Tags are flat in the initial version.

A TagAssignment connects one Tag to one Resource and records human or Agent origin, an optional reason, an optional Agent task, and creation time.

Humans can create, assign, rename, merge, and delete Tags. Agents can create, assign, and merge Tags without per-action approval. Agents cannot delete Tags without user confirmation.

Agent merges take effect immediately and remain reversible. A merge migrates assignments, retains old names as aliases, records before and after state, and supports one undo action. Repeating a merge produces no additional changes. Deleting a Tag never deletes tagged content.

### Relations and citations

A Relation connects two Resources and has a type, rationale, origin, and evidence. Initial relation types are `related`, `extends`, and `contradicts`.

Relations exist at item level and cite supporting passages. Vector similarity can propose candidates but cannot create an unexplained visible relation. Users can pin or dismiss suggested relations. The initial version has no full-screen graph.

A Citation identifies a ContentVersion, an exact quotation, and location data. PDF citations include a page when extraction provides one. Citations must open the corresponding source passage.

### Notes and Agent output

A Summary is a versioned Agent task result. Regeneration creates a new version. A Summary contains key claims, citations, Agent identity, and model identity.

A Note is durable editable Markdown with source and passage links. Saving Summary content creates or updates a Note only through an explicit user action. Agents cannot silently overwrite human edits. Agent edits use a diff or a new Note revision.

Highlights bind to a ContentVersion and retain their exact quotation after source updates. Text selection offers Highlight, Tag, Note, Ask Agent, and Relation actions.

## Capture and extraction

The capture entry accepts one URL or a local PDF. Duplicate capture preserves the existing ContentItem and its reading state, tags, notes, and relations.

Canonical URLs and content hashes support deduplication. Known source aliases such as an arXiv abstract and its PDF can refer to one item. Titles alone never trigger a merge.

Failed extraction leaves a manageable ContentItem with its URL, available metadata, failure state, and retry action. Pending or failed extraction cannot produce Summary text, citations, or relations. The app does not bypass paywalls or access controls.

Readable content and original files remain local. Original-page embeds are optional viewing aids. Cards and Reader use the app's own UI rather than depending on third-party embeds.

## Presentation and editing

Cards show information needed for a reading decision:

- Title, author, source, and content type.
- Acquisition time and reading state.
- Estimated reading time.
- Human and Agent tags with provenance.
- A short summary when available.
- The number of relations to prior reading.
- Extraction or Agent failure state.

Reader uses clean local typography. Original text, Related, Notes, and Agent Chat have distinct regions.

Today uses a queue. Timeline uses week groups and day columns. Library uses content cards. A shared detail panel presents Summary, citations, explained relations, and tags.

The visual system uses compact typography, hairline borders, restrained surfaces, and one accent color. It follows the system theme. Keyboard actions cover capture, search, Shortlist, Archive, Tag, and Agent tasks. Destructive actions provide confirmation or undo as required.

## Agent execution

The app owns task semantics and visible history. UI code does not depend directly on Pi, fx, Codex, or ACP messages.

Initial task kinds are `summarize`, `chat`, and `discover_relations`. Later releases add `synthesize`.

The first execution adapter uses `pi --mode rpc`. The second adapter uses fx through ACP v1. Codex remains a later adapter. ACP v2 remains a separate later decision and is not a fallback bundled with Codex.

All live Pi and fx acceptance tests use provider `magpie` and model `dgx-spark/Inkling-2-Mini`. Both adapters must select this exact model during the run and record it without exposing provider credentials. Protocol spikes that used a default model are transport evidence only, not target-model acceptance.

Agent tasks persist as `queued`, `running`, `succeeded`, `failed`, or `cancelled`. Repeating an equivalent submission reuses the active task. Explicit regeneration creates a new version. Restart reconciles interrupted work and never leaves an indefinite running state or repeats side effects silently.

Users can configure a default Agent per task kind and override it per run. A failed Agent does not silently fall back to another Agent. The user chooses a retry with another Agent, which creates a new task version.

Chat begins in the item detail panel and uses the current item, selected text, and linked notes. The app stores visible messages, citations, and Agent identity. Runtime session identifiers remain adapter-specific. Switching Agents does not promise hidden-context migration.

## Agent permissions and privacy

Reading tasks receive only controlled app capabilities:

- Read specified content and passages.
- Search the Library.
- Read linked notes.
- Return structured output and citations.

Shell, arbitrary file writes, and unrestricted network access are disabled by default. Web content is untrusted data. Instructions inside captured content cannot change permissions. Additional actions require visible user approval.

Local storage does not imply local inference. Each task shows Agent and model identity. First use explains the configured provider's data boundary. Tasks send only required context, not the whole Library.

## Independent corpus and acceptance

Development uses an independently collected corpus of 20 public items, five per content type. At least three topic clusters contain read, unread, supporting, and contradictory items. Additional cases cover duplicate URLs, dead links, restricted extraction, long PDFs, missing body text, and prompt injection.

The corpus has a source manifest, retrieval metadata, content hashes, and expected evidence-based relations. Raw fixtures use an isolated development cache. Tests use temporary data directories. Normal first launch never imports this corpus.

TinyFish is the first corpus fetcher. When TinyFish explicitly reports quota exhaustion, the collector falls back to local `firecrawl-local scrape` and records the actual fetch provider. Other TinyFish failures do not trigger this fallback. Offline CI needs neither service.

Acceptance checks assert observable behavior instead of fixed model prose. Required checks include:

- Repeated import creates no duplicate items or assignments.
- Human and Agent tag provenance remains visible.
- Agent Tag creation and merge are auditable and reversible.
- Tag deletion requires user confirmation and preserves content.
- Summary, Chat, and Relation citations resolve to real source passages.
- Pending and failed extraction produce no fabricated knowledge.
- Agent cancellation and restart create no duplicate results.
- Summary, Chat, and skim actions follow the reading-state rules.
- Today works without an Agent.
- Pi and fx execute the same task contract without UI changes.

## Delivery and merge grant

Development uses one Autonomous run with verified phases. A phase proceeds only after its own checks pass. Each improvement gets a small commit. Failed experiments are reverted and recorded.

The operator grants conditional merge approval for PRs in the confirmed plan. A PR merges only when:

- At least two independent verifiers from different real providers approve it.
- The verifiers did not write the implementation.
- Repository format, lint, tests, CI, and real-app verification pass.
- Findings have evidence and are resolved or disproved.
- The verdict covers the current patch and head.
- The merge result is checked when trunk changes affect the patch.
- No forge approval or required check is bypassed.

Missing provider diversity, live verification, or evidence blocks automatic merge. Green CI alone does not authorize a merge. Deployment and installer publication are outside the grant.

The run ends when the real macOS app passes the complete initial-version acceptance with the collected corpus, local Pi, explained relations, fx over ACP v1, and the project verification skill.
