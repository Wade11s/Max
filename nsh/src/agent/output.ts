// The last <final_json> block is the answer; unknown fields fail closed and
// citation coordinates come from locating the copied quote in a supplied block.

import {
  isRelationType,
  isTaskKind,
  normalizeTagName,
  MAX_AGENT_TAG_OPERATIONS,
  MAX_RELATION_RECOMMENDATIONS,
  MAX_RECOMMENDATION_REASON_RUNES,
  MAX_TAG_OPERATION_REASON_RUNES,
  type AgentTagOperation,
  type RelationType,
  type TaskKind,
} from "../core/types";
import { agentError } from "./types";

export const ENVELOPE_OPEN = "<final_json>";
export const ENVELOPE_END = "</final_json>";

export const MAX_CLAIM_RUNES = 600;
export const MAX_REPLY_RUNES = 4000;
export const MAX_QUOTE_RUNES = 1000;
export const MAX_CLAIMS = 8;
export const MAX_CLAIM_QUOTES = 4;
export const MAX_REPLY_QUOTES = 6;
export const MAX_RELATION_QUOTES_PER_SIDE = 3;
export const MAX_RELATION_OUTPUT_PROPOSALS = 5;

export type AgentSourceBlock = {
  id: string;
  versionId: string;
  startRune: number;
  page: number | null;
  text: string;
};

export type AgentCitationAnchor = {
  versionId: string;
  blockId: string;
  startRune: number;
  endRune: number;
  quote: string;
  page: number | null;
};

export type OutputClaim = {
  text: string;
  citations: AgentCitationAnchor[];
};

export type OutputRelationProposal = {
  target: string;
  type: RelationType;
  rationale: string;
  fromCitations: AgentCitationAnchor[];
  toCitations: AgentCitationAnchor[];
};

export type RelationCandidateBlocks = {
  contentId: string;
  blocks: readonly AgentSourceBlock[];
};

export type OutputRecommendation = {
  target: string;
  reason: string;
};

export type ParsedAgentResult = {
  kind: TaskKind;
  claims: OutputClaim[];
  message: string;
  diagnostics: number;
  relations: OutputRelationProposal[];
  recommendations: OutputRecommendation[];
  tagOperations: AgentTagOperation[];
};

type EnvelopeClaim = { text: string; quotes: string[] };

type ParsedEnvelope = {
  claims: EnvelopeClaim[];
  message: string;
  quotes: string[];
  relations: unknown[];
  recommendations: unknown[];
  tagOperations: unknown[];
};

const ENVELOPE_KEYS = new Set([
  "claims",
  "message",
  "quotes",
  "relations",
  "recommendations",
  "tag_operations",
]);

const CLAIM_KEYS = new Set(["text", "quotes"]);

const RELATION_KEYS = new Set([
  "target",
  "type",
  "rationale",
  "from_quotes",
  "to_quotes",
]);

const RECOMMENDATION_KEYS = new Set(["target", "reason"]);

// Per-kind field sets. A field that belongs to another kind is unknown
// here, so cross-kind fields fail closed instead of being ignored.
const TAG_OPERATION_KEYS: Record<string, Set<string>> = {
  create: new Set(["op", "tag", "reason"]),
  assign: new Set(["op", "tag", "resource", "reason"]),
  merge: new Set(["op", "from", "into", "reason"]),
  delete: new Set(["op", "tag", "reason"]),
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidOutput(message: string): never {
  throw agentError("invalid_output", message);
}

function invalidJson(): never {
  return invalidOutput("the final_json envelope is not valid JSON");
}

// The last complete envelope is the answer. Anything outside it is
// diagnostics, never answer text.
export function extractEnvelope(text: string): { body: string; diagnostics: number } {
  const end = text.lastIndexOf(ENVELOPE_END);
  if (end < 0) invalidOutput("the answer has no final_json envelope");
  const start = text.lastIndexOf(ENVELOPE_OPEN, end);
  if (start < 0) invalidOutput("the answer has no final_json envelope");
  const body = text.slice(start + ENVELOPE_OPEN.length, end);
  if (body.trim() === "") invalidOutput("the final_json envelope is empty");
  const outside = text.slice(0, start) + text.slice(end + ENVELOPE_END.length);
  return { body, diagnostics: outside.length };
}

// The first JSON value in the envelope body, and whatever follows it; callers
// reject trailing data.
function scanFirstJsonValue(text: string): { value: string; rest: string } | null {
  const begin = text.search(/\S/);
  if (begin < 0) return null;
  const first = text[begin];
  if (first !== "{" && first !== "[") return { value: text.slice(begin), rest: "" };
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = begin; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{" || char === "[") {
      depth += 1;
      continue;
    }
    if (char === "}" || char === "]") {
      depth -= 1;
      if (depth === 0) {
        return { value: text.slice(begin, index + 1), rest: text.slice(index + 1) };
      }
      if (depth < 0) return null;
    }
  }
  return null;
}

function readString(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") invalidJson();
  return value;
}

function readStringArray(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) invalidJson();
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") invalidJson();
    out.push(entry);
  }
  return out;
}

function readRecords(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) invalidJson();
  for (const entry of value) {
    if (!isRecord(entry)) invalidJson();
  }
  return value;
}

// One envelope, decoded strictly. Unknown fields and wrong types fail
// closed instead of being ignored.
export function parseEnvelope(body: string): ParsedEnvelope {
  const scanned = scanFirstJsonValue(body);
  if (scanned === null) invalidJson();
  let decoded: unknown;
  try {
    decoded = JSON.parse(scanned.value);
  } catch {
    invalidJson();
  }
  if (scanned.rest.trim() !== "") {
    invalidOutput("the final_json envelope has trailing data");
  }
  if (!isRecord(decoded)) invalidJson();
  for (const key of Object.keys(decoded)) {
    if (!ENVELOPE_KEYS.has(key)) invalidJson();
  }
  const claims: EnvelopeClaim[] = [];
  const rawClaims = decoded.claims;
  if (rawClaims !== undefined && rawClaims !== null) {
    if (!Array.isArray(rawClaims)) invalidJson();
    for (const entry of rawClaims) {
      if (!isRecord(entry)) invalidJson();
      for (const key of Object.keys(entry)) {
        if (!CLAIM_KEYS.has(key)) invalidJson();
      }
      claims.push({ text: readString(entry.text), quotes: readStringArray(entry.quotes) });
    }
  }
  return {
    claims,
    message: readString(decoded.message),
    quotes: readStringArray(decoded.quotes),
    relations: readRecords(decoded.relations),
    recommendations: readRecords(decoded.recommendations),
    tagOperations: readRecords(decoded.tag_operations),
  };
}

function runeLength(text: string): number {
  return [...text].length;
}

function hasHan(text: string): boolean {
  for (const char of text) {
    const point = char.codePointAt(0) ?? 0;
    if (
      (point >= 0x2e80 && point <= 0x2eff) ||
      (point >= 0x2f00 && point <= 0x2fdf) ||
      point === 0x3005 ||
      point === 0x3007 ||
      (point >= 0x3021 && point <= 0x3029) ||
      (point >= 0x3038 && point <= 0x303b) ||
      (point >= 0x3400 && point <= 0x4dbf) ||
      (point >= 0x4e00 && point <= 0x9fff) ||
      (point >= 0xf900 && point <= 0xfaff) ||
      (point >= 0x20000 && point <= 0x3ffff)
    ) {
      return true;
    }
  }
  return false;
}

function answerText(value: string, limit: number, language: string): string {
  const trimmed = value.trim();
  if (trimmed === "") throw agentError("invalid_output", "is empty");
  if (runeLength(trimmed) > limit) {
    throw agentError("invalid_output", `is longer than ${limit} characters`);
  }
  if (language === "zh-Hans" && !hasHan(trimmed)) {
    throw agentError("invalid_output", "is not written in Simplified Chinese");
  }
  return trimmed;
}

function locateQuote(
  block: AgentSourceBlock,
  quote: string,
): { start: number; end: number } | null {
  const haystack = [...block.text];
  const needle = [...quote];
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[start + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return { start, end: start + needle.length };
  }
  return null;
}

// Quotes are the only evidence a model returns. Their coordinates always
// come from locating the copied text in a supplied block, never from a
// number the model wrote.
export function resolveQuotes(
  blocks: readonly AgentSourceBlock[],
  quotes: readonly string[],
): AgentCitationAnchor[] {
  const citations: AgentCitationAnchor[] = [];
  const seen = new Set<string>();
  for (const raw of quotes) {
    const quote = raw.trim();
    if (quote === "") {
      throw agentError("invalid_output", "has an empty quote");
    }
    if (runeLength(quote) > MAX_QUOTE_RUNES) {
      throw agentError(
        "invalid_output",
        `has a quote longer than ${MAX_QUOTE_RUNES} characters`,
      );
    }
    let found = false;
    for (const block of blocks) {
      const located = locateQuote(block, quote);
      if (located === null) continue;
      found = true;
      const key = `${block.id}:${located.start}`;
      if (seen.has(key)) break;
      seen.add(key);
      citations.push({
        versionId: block.versionId,
        blockId: block.id,
        quote,
        startRune: block.startRune + located.start,
        endRune: block.startRune + located.end,
        page: block.page,
      });
      break;
    }
    if (!found) {
      throw agentError(
        "invalid_output",
        "quotes text that is not in the supplied blocks",
      );
    }
  }
  return citations;
}

function wrap(message: string, cause: unknown): never {
  const detail = cause instanceof Error ? cause.message : String(cause);
  const prefix = "invalid_output: ";
  const text = detail.startsWith(prefix) ? detail.slice(prefix.length) : detail;
  throw agentError("invalid_output", `${message}: ${text}`);
}

function resolveSideQuotes(
  blocks: readonly AgentSourceBlock[],
  quotes: readonly string[],
  label: string,
): AgentCitationAnchor[] {
  if (quotes.length === 0 || quotes.length > MAX_RELATION_QUOTES_PER_SIDE) {
    invalidOutput(
      `${label} needs 1 to ${MAX_RELATION_QUOTES_PER_SIDE} quotes`,
    );
  }
  const trimmed = quotes.map((quote) => quote.trim());
  if (new Set(trimmed).size !== trimmed.length) {
    invalidOutput(`${label} repeats a quote`);
  }
  let citations: AgentCitationAnchor[];
  try {
    citations = resolveQuotes(blocks, quotes);
  } catch (error) {
    wrap(label, error);
  }
  if (citations.length !== quotes.length) {
    invalidOutput(`${label} quotes must each resolve exactly once`);
  }
  return citations;
}

function operationName(value: unknown, label: string): string {
  const raw = readString(value);
  try {
    return normalizeTagName(raw);
  } catch (error) {
    const detail =
      error instanceof Error
        ? error.message.replace(/^invalid: /, "")
        : String(error);
    return invalidOutput(`${label}: ${detail}`);
  }
}

function rejectUnknownOperationFields(
  record: Record<string, unknown>,
  allowed: Set<string>,
  label: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) invalidOutput(`${label} has an unknown field`);
  }
}

// One raw Tag operation decoded strictly by kind. The raw `op` value
// becomes the discriminated internal `kind`; cross-kind fields reject.
function parseTagOperation(
  raw: unknown,
  index: number,
  allowedTargets: ReadonlySet<string>,
  mergedPairs: Set<string>,
): AgentTagOperation {
  const label = `tag operation ${index + 1}`;
  const record = raw as Record<string, unknown>;
  const op = typeof record.op === "string" ? record.op.trim() : "";
  const allowed = TAG_OPERATION_KEYS[op];
  if (allowed === undefined) {
    invalidOutput(`${label} has an unknown operation`);
  }
  rejectUnknownOperationFields(record, allowed, label);
  const reason = readString(record.reason);
  if (runeLength(reason) > MAX_TAG_OPERATION_REASON_RUNES) {
    invalidOutput(
      `${label} reason exceeds ${MAX_TAG_OPERATION_REASON_RUNES} runes`,
    );
  }
  switch (op) {
    case "create":
      return { kind: "create", name: operationName(record.tag, label), reason };
    case "assign": {
      const resourceId =
        typeof record.resource === "string" ? record.resource.trim() : "";
      if (resourceId === "" || !allowedTargets.has(resourceId)) {
        invalidOutput(`${label} targets a resource outside the context pack`);
      }
      return {
        kind: "assign",
        name: operationName(record.tag, label),
        resourceId,
        reason,
      };
    }
    case "merge": {
      const source = operationName(record.from, label);
      const target = operationName(record.into, label);
      if (source === target) {
        invalidOutput(`${label} cannot merge a tag into itself`);
      }
      const pair = `${source}\0${target}`;
      if (mergedPairs.has(pair)) {
        invalidOutput(`${label} repeats a merge`);
      }
      mergedPairs.add(pair);
      return { kind: "merge", source, target, reason };
    }
    case "delete":
      return {
        kind: "delete-proposal",
        name: operationName(record.tag, label),
        reason,
      };
    default:
      return invalidOutput(`${label} has an unknown operation`);
  }
}

// Strict discovery envelope: relations, recommendations, and Tag
// operations only. Every target and resource must come from the context
// pack the prompt carried.
export function parseRelationResult(
  language: string,
  text: string,
  blocks: readonly AgentSourceBlock[],
  candidates: readonly RelationCandidateBlocks[],
  tagTargets: readonly string[] = [],
): {
  relations: OutputRelationProposal[];
  recommendations: OutputRecommendation[];
  tagOperations: AgentTagOperation[];
  diagnostics: number;
} {
  const { body, diagnostics } = extractEnvelope(text);
  const envelope = parseEnvelope(body);
  if (
    envelope.claims.length !== 0 ||
    envelope.message !== "" ||
    envelope.quotes.length !== 0
  ) {
    invalidOutput(
      "a relation answer may only contain relations, recommendations, or tag operations",
    );
  }
  if (candidates.length === 0) {
    invalidOutput("the relation context has no candidates");
  }
  if (envelope.relations.length > MAX_RELATION_OUTPUT_PROPOSALS) {
    invalidOutput(`at most ${MAX_RELATION_OUTPUT_PROPOSALS} relations are allowed`);
  }
  const byTarget = new Map<string, RelationCandidateBlocks>();
  for (const candidate of candidates) byTarget.set(candidate.contentId, candidate);
  const relations: OutputRelationProposal[] = [];
  const seen = new Set<string>();
  envelope.relations.forEach((raw, index) => {
    const label = `relation ${index + 1}`;
    const record = raw as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!RELATION_KEYS.has(key)) invalidOutput(`${label} has an unknown field`);
    }
    const target = typeof record.target === "string" ? record.target.trim() : "";
    const candidate = byTarget.get(target);
    if (candidate === undefined) {
      invalidOutput(`${label} names a target that is not in the context pack`);
    }
    const type = record.type;
    if (typeof type !== "string" || !isRelationType(type)) {
      invalidOutput(`${label} has an invalid type`);
    }
    const seenKey = `${target}\0${type}`;
    if (seen.has(seenKey)) {
      invalidOutput(`${label} repeats a target and type`);
    }
    seen.add(seenKey);
    let rationale: string;
    try {
      rationale = answerText(readString(record.rationale), MAX_CLAIM_RUNES, language);
    } catch (error) {
      wrap(`${label} rationale`, error);
    }
    const fromCitations = resolveSideQuotes(
      blocks,
      readStringArray(record.from_quotes),
      `${label} item evidence`,
    );
    const toCitations = resolveSideQuotes(
      candidate.blocks,
      readStringArray(record.to_quotes),
      `${label} target evidence`,
    );
    relations.push({ target, type, rationale, fromCitations, toCitations });
  });
  if (envelope.recommendations.length > MAX_RELATION_RECOMMENDATIONS) {
    invalidOutput(
      `at most ${MAX_RELATION_RECOMMENDATIONS} recommendations are allowed`,
    );
  }
  const recommendations: OutputRecommendation[] = [];
  const recommended = new Set<string>();
  envelope.recommendations.forEach((raw, index) => {
    const label = `recommendation ${index + 1}`;
    const record = raw as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!RECOMMENDATION_KEYS.has(key)) {
        invalidOutput(`${label} has an unknown field`);
      }
    }
    const target = typeof record.target === "string" ? record.target.trim() : "";
    if (!byTarget.has(target)) {
      invalidOutput(`${label} names a target that is not in the context pack`);
    }
    let reason: string;
    try {
      reason = answerText(
        readString(record.reason),
        MAX_RECOMMENDATION_REASON_RUNES,
        language,
      );
    } catch (error) {
      wrap(`${label} reason`, error);
    }
    if (recommended.has(target)) {
      invalidOutput(`${label} repeats a target`);
    }
    recommended.add(target);
    recommendations.push({ target, reason });
  });
  const allowedTargets = new Set(tagTargets);
  const mergedPairs = new Set<string>();
  const tagOperations = envelope.tagOperations.map((raw, index) =>
    parseTagOperation(raw, index, allowedTargets, mergedPairs),
  );
  if (tagOperations.length > MAX_AGENT_TAG_OPERATIONS) {
    invalidOutput(
      `at most ${MAX_AGENT_TAG_OPERATIONS} tag operations are allowed`,
    );
  }
  return { relations, recommendations, tagOperations, diagnostics };
}

export function parseResult(
  kind: TaskKind,
  language: string,
  text: string,
  blocks: readonly AgentSourceBlock[],
  candidates: readonly RelationCandidateBlocks[] = [],
  tagTargets: readonly string[] = [],
): ParsedAgentResult {
  if (!isTaskKind(kind)) {
    throw agentError("invalid_output", `task kind "${kind}" has no output contract`);
  }
  if (kind === "discover_relations") {
    const parsed = parseRelationResult(
      language,
      text,
      blocks,
      candidates,
      tagTargets,
    );
    return {
      kind,
      claims: [],
      message: "",
      diagnostics: parsed.diagnostics,
      relations: parsed.relations,
      recommendations: parsed.recommendations,
      tagOperations: parsed.tagOperations,
    };
  }
  const { body, diagnostics } = extractEnvelope(text);
  const envelope = parseEnvelope(body);
  if (
    envelope.relations.length !== 0 ||
    envelope.recommendations.length !== 0 ||
    envelope.tagOperations.length !== 0
  ) {
    invalidOutput(
      "only a relation task may return relations, recommendations, or tag operations",
    );
  }
  if (kind === "summarize") {
    if (envelope.message !== "" || envelope.quotes.length !== 0) {
      invalidOutput("a summary answer may only contain claims");
    }
    if (envelope.claims.length === 0 || envelope.claims.length > MAX_CLAIMS) {
      invalidOutput(`a summary needs 1 to ${MAX_CLAIMS} claims`);
    }
    const claims: OutputClaim[] = [];
    envelope.claims.forEach((raw, index) => {
      let claimText: string;
      try {
        claimText = answerText(raw.text, MAX_CLAIM_RUNES, language);
      } catch (error) {
        wrap(`claim ${index + 1}`, error);
      }
      if (raw.quotes.length === 0 || raw.quotes.length > MAX_CLAIM_QUOTES) {
        invalidOutput(
          `claim ${index + 1} needs 1 to ${MAX_CLAIM_QUOTES} quotes`,
        );
      }
      let citations: AgentCitationAnchor[];
      try {
        citations = resolveQuotes(blocks, raw.quotes);
      } catch (error) {
        wrap(`claim ${index + 1}`, error);
      }
      claims.push({ text: claimText, citations });
    });
    return {
      kind,
      claims,
      message: "",
      diagnostics,
      relations: [],
      recommendations: [],
      tagOperations: [],
    };
  }
  if (kind === "chat") {
    if (envelope.claims.length !== 0) {
      invalidOutput("a chat answer may not contain claims");
    }
    let message: string;
    try {
      message = answerText(envelope.message, MAX_REPLY_RUNES, language);
    } catch (error) {
      wrap("reply", error);
    }
    if (envelope.quotes.length > MAX_REPLY_QUOTES) {
      invalidOutput(`a reply allows at most ${MAX_REPLY_QUOTES} quotes`);
    }
    let citations: AgentCitationAnchor[];
    try {
      citations = resolveQuotes(blocks, envelope.quotes);
    } catch (error) {
      wrap("reply", error);
    }
    return {
      kind,
      claims: citations.length > 0 ? [{ text: message, citations }] : [],
      message,
      diagnostics,
      relations: [],
      recommendations: [],
      tagOperations: [],
    };
  }
  invalidOutput("a relation answer needs its own parser");
}

export function replyCitations(result: ParsedAgentResult): AgentCitationAnchor[] {
  return result.claims.length === 0 ? [] : result.claims[0].citations;
}

const SIMPLE_ESCAPES: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  n: "\n",
  t: "\t",
  r: "\r",
  b: "\b",
  f: "\f",
};

const HEX4 = /^[0-9a-fA-F]{4}$/;

// Streamed deltas are raw model output ending in a JSON envelope. Only the
// open "message" string is display text; an incomplete escape or surrogate
// stops the decode instead of showing half a character or JSON syntax.
export function streamedMessage(text: string): string {
  const start = text.lastIndexOf(ENVELOPE_OPEN);
  if (start < 0) return "";
  let rest = text.slice(start + ENVELOPE_OPEN.length);
  const key = rest.indexOf('"message"');
  if (key < 0) return "";
  rest = rest.slice(key + '"message"'.length).replace(/^[ \t\r\n]+/, "");
  if (!rest.startsWith(":")) return "";
  rest = rest.slice(1).replace(/^[ \t\r\n]+/, "");
  if (!rest.startsWith('"')) return "";
  rest = rest.slice(1);
  let out = "";
  let index = 0;
  while (index < rest.length) {
    const char = rest[index];
    if (char === '"') break;
    if (char !== "\\") {
      const code = rest.charCodeAt(index);
      if (code >= 0xd800 && code <= 0xdbff) {
        if (index + 1 >= rest.length) break;
        const low = rest.charCodeAt(index + 1);
        if (low < 0xdc00 || low > 0xdfff) break;
        out += rest.slice(index, index + 2);
        index += 2;
        continue;
      }
      if (code >= 0xdc00 && code <= 0xdfff) break;
      out += char;
      index += 1;
      continue;
    }
    if (index + 1 >= rest.length) break;
    const escape = rest[index + 1];
    if (SIMPLE_ESCAPES[escape] !== undefined) {
      out += SIMPLE_ESCAPES[escape];
      index += 2;
      continue;
    }
    if (escape !== "u") break;
    if (index + 6 > rest.length) break;
    const hex = rest.slice(index + 2, index + 6);
    if (!HEX4.test(hex)) break;
    const high = Number.parseInt(hex, 16);
    if (high >= 0xd800 && high <= 0xdbff) {
      if (index + 12 > rest.length || rest.slice(index + 6, index + 8) !== "\\u") break;
      const lowHex = rest.slice(index + 8, index + 12);
      if (!HEX4.test(lowHex)) break;
      const low = Number.parseInt(lowHex, 16);
      if (low < 0xdc00 || low > 0xdfff) break;
      out += String.fromCodePoint(0x10000 + ((high - 0xd800) << 10) + (low - 0xdc00));
      index += 12;
      continue;
    }
    if (high >= 0xdc00 && high <= 0xdfff) break;
    out += String.fromCharCode(high);
    index += 6;
  }
  return out;
}
