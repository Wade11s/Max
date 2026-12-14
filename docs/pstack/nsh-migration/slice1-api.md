# Slice 1 bridge contract

> Status: superseded by the pure TypeScript implementation. The Rust `reader-core` and SQLite runtime were removed at a12bfab; this contract is kept as history.

The production native module is named `reader-core`. TypeScript imports `ReaderCore` from that module. These are boundary DTOs, not a second domain model. Rust parses and validates them before use.

## Calls

```ts
ReaderCore.open(dataDir: string): Promise<OpenReport>
ReaderCore.captureUrl(rawUrl: string): Promise<CaptureOutcome>
ReaderCore.capturePdf(bytes: Uint8Array, fileName: string): Promise<CaptureOutcome>
ReaderCore.listItems(): Promise<ItemSummary[]>
ReaderCore.readerSnapshot(itemId: string): Promise<ReaderSnapshot>
ReaderCore.saveSelection(input: SelectionInput): Promise<SelectionOutcome>
ReaderCore.saveAgentCitation(input: AgentCitationInput): Promise<SelectionOutcome>
ReaderCore.retryVersion(itemId: string): Promise<CaptureOutcome>
```

Calls reject with a stable error code and human-readable message. Long work runs off the engine thread. List and Reader results are bounded at 30 items and 120 blocks.

## DTOs

```ts
type SourceKind = "html" | "pdf"

type OpenReport = {
  dataDir: string
  schemaVersion: number
  integrity: string
  foreignKeysClean: boolean
}

type ItemSummary = {
  id: string
  title: string
  canonicalUrl: string
  contentType: string
  currentVersionId: string
  updatedAtMs: number
}

type CaptureOutcome = {
  item: ItemSummary
  versionId: string
  ordinal: number
  duplicate: boolean
  normalizedHash: string
  normalizedChars: number
  invalidations: string[]
}

type TextBlock = {
  id: string
  versionId: string
  ordinal: number
  kind: "paragraph" | "heading" | "quote" | "code" | "list_item"
  text: string
  startRune: number
  endRune: number
  page: number | null
  anchor: string
}

type CitationAnchor = {
  versionId: string
  blockId: string
  startRune: number
  endRune: number
  quote: string
  page: number | null
}

type ReaderSnapshot = {
  item: ItemSummary
  versionId: string
  ordinal: number
  normalizedHash: string
  blocks: TextBlock[]
  passages: CitationAnchor[]
  agentCitations: CitationAnchor[]
  hasMoreBlocks: boolean
}

type SelectionInput = {
  itemId: string
  versionId: string
  blockId: string
  startRune: number
  endRune: number
}

type AgentCitationInput = SelectionInput & {
  claimText: string
}

type SelectionOutcome = {
  resourceId: string
  anchor: CitationAnchor
  revision: number
  invalidations: string[]
}
```

`SelectionInput` contains no quote. Rust loads the immutable version and block, checks that the range is inside that block, slices the normalized blob at the rune range, and stores the resulting quote. `saveAgentCitation` creates the schema-3 task/message or summary records needed by the existing citation table. It is a persistence fixture, not evidence of a live Agent run.

A retry fetches the item's canonical source into `ordinal+1`; it never mutates a terminal version. A duplicate canonical URL returns the existing item with `duplicate: true` and creates no version. A version-6 database is refused. Every guarded write and citation check runs before commit.
