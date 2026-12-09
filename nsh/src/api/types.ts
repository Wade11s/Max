export type SourceKind = "html" | "pdf";

export type OpenReport = {
  dataDir: string;
  schemaVersion: number;
  integrity: string;
  foreignKeysClean: boolean;
};

export type ItemSummary = {
  id: string;
  title: string;
  canonicalUrl: string;
  contentType: string;
  currentVersionId: string;
  updatedAtMs: number;
};

export type CaptureOutcome = {
  item: ItemSummary;
  versionId: string;
  ordinal: number;
  duplicate: boolean;
  normalizedHash: string;
  normalizedChars: number;
  invalidations: string[];
};

export type TextBlock = {
  id: string;
  versionId: string;
  ordinal: number;
  kind: "paragraph" | "heading" | "quote" | "code" | "list_item";
  text: string;
  startRune: number;
  endRune: number;
  page: number | null;
  anchor: string;
};

export type CitationAnchor = {
  versionId: string;
  blockId: string;
  startRune: number;
  endRune: number;
  quote: string;
  page: number | null;
};

export type ReaderSnapshot = {
  item: ItemSummary;
  versionId: string;
  ordinal: number;
  normalizedHash: string;
  blocks: TextBlock[];
  passages: CitationAnchor[];
  agentCitations: CitationAnchor[];
  hasMoreBlocks: boolean;
};

export type SelectionInput = {
  itemId: string;
  versionId: string;
  blockId: string;
  startRune: number;
  endRune: number;
};

export type AgentCitationInput = SelectionInput & {
  claimText: string;
};

export type SelectionOutcome = {
  resourceId: string;
  anchor: CitationAnchor;
  revision: number;
  invalidations: string[];
};
