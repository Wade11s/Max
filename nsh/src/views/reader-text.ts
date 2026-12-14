import type {
  TextViewBlock,
  TextViewDocument,
  TextViewInline,
} from "nsh/base";
import type { CitationAnchor, TextBlock } from "../api/types";


export type PendingSegment = {
  blockId: string;
  startRune: number;
  endRune: number;
};

const LIST_PREFIX = "• ";
const JOIN_CANDIDATES = ["\n\n", "\n"];

const presentationPrefix = (block: TextBlock): string =>
  block.kind === "list_item" ? LIST_PREFIX : "";

const runeCount = (text: string): number => Array.from(text).length;

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(value, max));

function utf16OffsetToRune(text: string, utf16Offset: number): number {
  const clamped = clamp(Math.round(utf16Offset), 0, text.length);
  return Array.from(text.slice(0, clamped)).length;
}

type Segment = { text: string; highlighted: boolean };

function segmentsFor(block: TextBlock, anchors: CitationAnchor[]): Segment[] {
  const runes = Array.from(block.text);
  const length = runes.length;
  const cuts = new Set<number>([0, length]);
  const spans: { start: number; end: number }[] = [];
  for (const anchor of anchors) {
    const start = clamp(anchor.startRune - block.startRune, 0, length);
    const end = clamp(anchor.endRune - block.startRune, 0, length);
    if (end > start) {
      spans.push({ start, end });
      cuts.add(start);
      cuts.add(end);
    }
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const segments: Segment[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const start = sorted[i];
    const end = sorted[i + 1];
    const text = runes.slice(start, end).join("");
    if (text.length === 0) continue;
    segments.push({
      text,
      highlighted: spans.some((span) => start >= span.start && end <= span.end),
    });
  }
  return segments;
}

function inlinesFor(
  block: TextBlock,
  anchors: CitationAnchor[],
  code: boolean,
): TextViewInline[] {
  const inlines: TextViewInline[] = [];
  const prefix = presentationPrefix(block);
  if (prefix.length > 0) inlines.push({ type: "text", text: prefix });
  for (const segment of segmentsFor(block, anchors)) {
    const inner: TextViewInline = code
      ? { type: "code", code: segment.text }
      : { type: "text", text: segment.text };
    inlines.push(
      segment.highlighted
        ? { type: "highlight", content: [inner] }
        : inner,
    );
  }
  return inlines;
}

export function buildBlockDocument(
  block: TextBlock,
  anchors: CitationAnchor[],
): TextViewDocument {
  const code = block.kind === "code";
  const content = inlinesFor(block, anchors, code);
  let node: TextViewBlock;
  if (block.kind === "heading") {
    node = {
      type: "heading",
      level: block.ordinal === 0 ? 1 : 2,
      content,
    };
  } else if (block.kind === "quote") {
    node = { type: "blockquote", children: [{ type: "paragraph", content }] };
  } else {
    node = { type: "paragraph", content };
  }
  return { blocks: [node] };
}

function joinedCopy(blocks: TextBlock[], join: string): string {
  return blocks.map((block) => presentationPrefix(block) + block.text).join(join);
}

export function segmentsForSelection(
  blocks: TextBlock[],
  selectedText: string,
  startUtf16: number | null | undefined,
): PendingSegment[] | null {
  if (selectedText.length === 0 || blocks.length === 0) return null;
  for (const join of JOIN_CANDIDATES) {
    const copy = joinedCopy(blocks, join);
    let start = startUtf16 !== undefined && startUtf16 !== null ? startUtf16 : copy.indexOf(selectedText);
    if (start < 0 || start + selectedText.length > copy.length) continue;
    if (copy.slice(start, start + selectedText.length) !== selectedText) continue;
    const selectedStartRune = utf16OffsetToRune(copy, start);
    const selectedEndRune = selectedStartRune + runeCount(selectedText);
    const joinRunes = runeCount(join);
    const segments: PendingSegment[] = [];
    let copyCursor = 0;
    for (const block of blocks) {
      const prefixRunes = runeCount(presentationPrefix(block));
      const blockRunes = runeCount(block.text);
      const segmentStart = copyCursor;
      const segmentEnd = segmentStart + prefixRunes + blockRunes;
      const overlapStart = Math.max(selectedStartRune, segmentStart);
      const overlapEnd = Math.min(selectedEndRune, segmentEnd);
      if (overlapEnd > overlapStart) {
        const localStart = clamp(overlapStart - segmentStart - prefixRunes, 0, blockRunes);
        const localEnd = clamp(overlapEnd - segmentStart - prefixRunes, 0, blockRunes);
        if (localEnd > localStart) {
          segments.push({
            blockId: block.id,
            startRune: block.startRune + localStart,
            endRune: block.startRune + localEnd,
          });
        }
      }
      copyCursor = segmentEnd + joinRunes;
    }
    if (segments.length > 0) return segments;
  }
  return null;
}
