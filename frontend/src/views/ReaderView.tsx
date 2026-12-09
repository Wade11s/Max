import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentCitation,
  Assignment,
  Note,
  NoteEditResult,
  NoteFromSelection,
  NoteRevision,
  ReaderPage,
  Relation,
  Selection,
  Tag,
} from "../mygo";
import {
  hostLabel,
  readingTime,
  relativeTime,
  typeLabel,
} from "../format";
import { NotesPanel } from "../components/NotesPanel";
import { ReadingControls } from "../components/ReadingControls";
import { TagChips } from "../components/TagChips";

type SelectionKind = "passage" | "highlight";

type PendingSelection = {
  blockId: string;
  quote: string;
  start: number;
  end: number;
  x: number;
  y: number;
  mode: "menu" | "tag" | "note" | "relation";
};

type Props = {
  reader: ReaderPage | null;
  loading: boolean;
  busy: boolean;
  onBack: () => void;
  onRetry: (id: string) => void;
  onLoadMore: () => void;
  retrying: boolean;
  onShortlist: (on: boolean) => void;
  onArchive: (archived: boolean) => void;
  onProgress: (bps: number) => void;
  onFinish: (kind: "read" | "skimmed") => void;
  onReopen: () => void;
  tags: Tag[];
  assignments: Assignment[];
  onAssignTag: (tagID: string) => void;
  onRemoveTag: (assignmentID: string) => void;
  onManageTags: () => void;
  notes: Note[];
  onCreateNote: (title: string, markdown: string) => Promise<void>;
  onUpdateNote: (note: Note, title: string, markdown: string) => Promise<NoteEditResult>;
  onNoteRevisions: (noteID: string) => Promise<NoteRevision[]>;
  selections: Selection[];
  onSaveSelection: (
    kind: SelectionKind,
    blockId: string,
    quote: string,
    start: number,
    end: number,
  ) => Promise<Selection>;
  onAssignSelectionTag: (tagID: string, resourceID: string) => Promise<void>;
  onNoteFromSelection: (
    blockId: string,
    quote: string,
    start: number,
    end: number,
    title: string,
    markdown: string,
  ) => Promise<NoteFromSelection>;
  relations: Relation[];
  relationTargets: { id: string; title: string }[];
  onCreateRelation: (
    targetID: string,
    type: string,
    rationale: string,
    evidence: string,
  ) => Promise<Relation>;
  onOpenItem: (id: string) => void;
  onPinRelation: (id: string) => void;
  onDismissRelation: (id: string) => void;
  onOpenRelationCitation: (contentID: string, citation: AgentCitation) => void;
  onOpenSource: (contentID: string, blockID?: string) => void;
  onAskAgent: (selection: { blockId: string; quote: string; start: number; end: number }) => void;
  focusRange: { blockId: string; start: number; end: number } | null;
};

export function ReaderView({
  reader,
  loading,
  busy,
  onBack,
  onRetry,
  onLoadMore,
  retrying,
  onShortlist,
  onArchive,
  onProgress,
  onFinish,
  onReopen,
  tags,
  assignments,
  onAssignTag,
  onRemoveTag,
  onManageTags,
  notes,
  onCreateNote,
  onUpdateNote,
  onNoteRevisions,
  selections,
  onSaveSelection,
  onAssignSelectionTag,
  onNoteFromSelection,
  relations,
  relationTargets,
  onCreateRelation,
  onOpenItem,
  onPinRelation,
  onDismissRelation,
  onOpenRelationCitation,
  onOpenSource,
  onAskAgent,
  focusRange,
}: Props) {
  const columnRef = useRef<HTMLDivElement | null>(null);
  const [citedBlock, setCitedBlock] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [working, setWorking] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteMarkdown, setNoteMarkdown] = useState("");
  const [relationTarget, setRelationTarget] = useState("");
  const [relationType, setRelationType] = useState("related");
  const [relationRationale, setRelationRationale] = useState("");
  const [flash, setFlash] = useState("");

  const targets = useMemo(
    () => relationTargets.filter((target) => target.id !== reader?.item.id),
    [relationTargets, reader?.item.id],
  );

  useEffect(() => {
    const clear = () => setPending(null);
    window.addEventListener("scroll", clear, true);
    return () => window.removeEventListener("scroll", clear, true);
  }, []);

  useEffect(() => {
    if (!flash) {
      return;
    }
    const timer = window.setTimeout(() => setFlash(""), 2500);
    return () => window.clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    if (!focusRange || !reader?.item.readable) {
      setCitedBlock(null);
      return;
    }
    const column = columnRef.current;
    if (!column) {
      return;
    }
    const target = [...column.querySelectorAll<HTMLElement>("[data-block-id]")].find(
      (node) => node.dataset.blockId === focusRange.blockId,
    );
    if (!target) {
      return;
    }
    setCitedBlock(focusRange.blockId);
    target.scrollIntoView({ block: "center" });
  }, [focusRange, reader?.item.readable, reader?.blocks]);

  if (!reader) {
    return (
      <div className="empty-state">
        <p className="eyebrow">Reader</p>
        <h2>{loading ? "Opening…" : "No item open"}</h2>
        <p>Choose a capture from Inbox or Library to read its normalized text.</p>
      </div>
    );
  }
  const item = reader.item;

  const captureSelection = () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setPending(null);
      return;
    }
    const range = selection.getRangeAt(0);
    const startNode = range.startContainer;
    const endNode = range.endContainer;
    const startEl =
      startNode.nodeType === Node.TEXT_NODE ? startNode.parentElement : (startNode as Element);
    const endEl = endNode.nodeType === Node.TEXT_NODE ? endNode.parentElement : (endNode as Element);
    const startBlock = startEl?.closest("[data-block-id]") as HTMLElement | null;
    const endBlock = endEl?.closest("[data-block-id]") as HTMLElement | null;
    if (!startBlock || !endBlock || startBlock !== endBlock) {
      setPending(null);
      return;
    }
    const quote = selection.toString();
    if (!quote.trim()) {
      setPending(null);
      return;
    }
    const pre = range.cloneRange();
    pre.selectNodeContents(startBlock);
    pre.setEnd(range.startContainer, range.startOffset);
    const localStart = Array.from(pre.toString()).length;
    const start = Number(startBlock.dataset.blockStart ?? "0") + localStart;
    const end = start + Array.from(quote).length;
    const rect = range.getBoundingClientRect();
    const x = Math.min(Math.max(rect.left + rect.width / 2, 180), window.innerWidth - 180);
    setPending({
      blockId: startBlock.dataset.blockId ?? "",
      quote,
      start,
      end,
      x,
      y: Math.max(rect.top, 64),
      mode: "menu",
    });
    setNoteTitle(`Note on ${item.title}`);
    setNoteMarkdown(`> ${quote}\n\n`);
    setRelationTarget("");
    setRelationType("related");
    setRelationRationale("");
  };

  const finishSelection = () => {
    setPending(null);
    window.getSelection()?.removeAllRanges();
  };

  const saveSelection = async (kind: SelectionKind) => {
    if (!pending) {
      return;
    }
    setWorking(true);
    try {
      await onSaveSelection(kind, pending.blockId, pending.quote, pending.start, pending.end);
      finishSelection();
      setFlash(kind === "highlight" ? "Highlight saved" : "Passage saved");
    } finally {
      setWorking(false);
    }
  };

  return (
    <article className="reader-view">
      <button type="button" className="ghost back-button" onClick={onBack}>
        ← Back
      </button>
      <header className="reader-head">
        <div className="reader-meta">
          <span className="type-label">{typeLabel(item.type)}</span>
          <span>{hostLabel(item)}</span>
          <span>{relativeTime(item.acquiredAt)}</span>
          <span>{readingTime(item.readingMinutes)}</span>
          <span>Version {item.versionOrdinal || "none"}</span>
        </div>
        <h1>{item.title}</h1>
        {item.author && <p className="reader-byline">{item.author}</p>}
        <ReadingControls
          item={item}
          busy={busy}
          onShortlist={onShortlist}
          onArchive={onArchive}
          onProgress={onProgress}
          onFinish={onFinish}
          onReopen={onReopen}
        />
        <div className="reader-tags">
          <TagChips
            tags={tags}
            assignments={assignments}
            busy={busy}
            onAssign={onAssignTag}
            onRemove={onRemoveTag}
          />
          <button type="button" className="ghost small" onClick={onManageTags}>
            Manage tags
          </button>
        </div>
      </header>

      {item.extractionState === "pending" && (
        <div className="reader-status" role="status">
          <span className="spinner" aria-hidden="true" />
          <div>
            <h2>Extracting this item</h2>
            <p>The Reader fills in when the normalized text is ready. You can leave this view.</p>
          </div>
        </div>
      )}

      {item.extractionState === "failed" && (
        <div className="reader-status failure" role="status">
          <div>
            <h2>Extraction failed</h2>
            <p className="failure-code">{item.failureCode || "extraction_failed"}</p>
            <p>{item.failureMessage || "The source did not produce readable text."}</p>
            {item.canRetry && (
              <button
                type="button"
                className="secondary"
                onClick={() => onRetry(item.id)}
                disabled={retrying}
                aria-busy={retrying}
              >
                {retrying ? "Retrying…" : "Retry extraction"}
              </button>
            )}
          </div>
        </div>
      )}

      {item.extractionState === "succeeded" && !item.readable && (
        <div className="reader-status failure" role="status">
          <div>
            <h2>No readable version</h2>
            <p>The latest extraction attempt did not produce a readable body.</p>
            {item.canRetry && (
              <button type="button" className="secondary" onClick={() => onRetry(item.id)}>
                Retry extraction
              </button>
            )}
          </div>
        </div>
      )}

      {item.readable && (
        <div
          className="reading-column"
          ref={columnRef}
          onMouseUp={captureSelection}
          onKeyUp={(event) => {
            if (event.key === "Escape") {
              finishSelection();
            }
          }}
        >
          {reader.blocks.map((block, index) => {
            const previous = reader.blocks[index - 1];
            const showPage = Boolean(block.page && block.page !== previous?.page);
            return (
              <div key={block.id}>
                {showPage && (
                  <p className="page-marker" aria-label={`Page ${block.page}`}>
                    Page {block.page}
                  </p>
                )}
                {block.kind === "heading" ? (
                  <h2
                    className="reader-heading"
                    data-block-id={block.id}
                    data-block-start={block.startChar}
                    data-block-end={block.endChar}
                    data-cited={citedBlock === block.id ? "true" : undefined}
                  >
                    {citedText(block.text, block.startChar, citedBlock === block.id ? focusRange : null)}
                  </h2>
                ) : block.kind === "quote" ? (
                  <blockquote
                    className="reader-quote"
                    data-block-id={block.id}
                    data-block-start={block.startChar}
                    data-block-end={block.endChar}
                    data-cited={citedBlock === block.id ? "true" : undefined}
                  >
                    {citedText(block.text, block.startChar, citedBlock === block.id ? focusRange : null)}
                  </blockquote>
                ) : block.kind === "code" ? (
                  <pre
                    className="reader-code"
                    data-block-id={block.id}
                    data-block-start={block.startChar}
                    data-block-end={block.endChar}
                    data-cited={citedBlock === block.id ? "true" : undefined}
                  >
                    {citedText(block.text, block.startChar, citedBlock === block.id ? focusRange : null)}
                  </pre>
                ) : block.kind === "list_item" ? (
                  <li
                    className="reader-list-item"
                    data-block-id={block.id}
                    data-block-start={block.startChar}
                    data-block-end={block.endChar}
                    data-cited={citedBlock === block.id ? "true" : undefined}
                  >
                    {citedText(block.text, block.startChar, citedBlock === block.id ? focusRange : null)}
                  </li>
                ) : (
                  <p
                    data-block-id={block.id}
                    data-block-start={block.startChar}
                    data-block-end={block.endChar}
                    data-cited={citedBlock === block.id ? "true" : undefined}
                  >
                    {citedText(block.text, block.startChar, citedBlock === block.id ? focusRange : null)}
                  </p>
                )}
              </div>
            );
          })}
          {reader.hasMore && (
            <button type="button" className="secondary more-button" onClick={onLoadMore} disabled={loading} aria-busy={loading}>
              {loading ? "Loading…" : "Load more of this item"}
            </button>
          )}
        </div>
      )}

      {flash && (
        <p className="reader-flash" role="status">
          {flash}
        </p>
      )}

      <section className="knowledge-panel" aria-label="Saved selections and relations">
        <div className="knowledge-column">
          <div className="panel-heading">
            <p className="eyebrow">Highlights and passages</p>
            <h2>Saved from this item</h2>
          </div>
          {selections.length === 0 ? (
            <p className="muted-copy">
              Select text in the reading column to save a passage or highlight.
            </p>
          ) : (
            <ul className="selection-list">
              {selections.map((selection) => (
                <li key={selection.resource} data-selection-resource={selection.resource}>
                  <span className="selection-kind">{selection.kind}</span>
                  <blockquote>{selection.quote}</blockquote>
                  {selection.page ? <span className="muted-copy">Page {selection.page}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="knowledge-column">
          <div className="panel-heading">
            <p className="eyebrow">Related</p>
            <h2>Connections</h2>
          </div>
          {relations.length === 0 ? (
            <p className="muted-copy">
              No relations yet. Select text and choose Relation to connect this item to prior
              reading.
            </p>
          ) : (
            <ul className="relation-list">
              {relations.map((relation) => {
                const targetID = relation.fromId === item.id ? relation.toId : relation.fromId;
                const targetTitle =
                  relation.fromId === item.id ? relation.toTitle : relation.fromTitle;
                const quotes =
                  relation.fromId === item.id
                    ? [
                        ...relation.fromQuotes.map((citation) => ({ citation, contentID: relation.fromContentId ?? item.id, side: "from" })),
                        ...relation.toQuotes.map((citation) => ({ citation, contentID: relation.toContentId ?? targetID, side: "to" })),
                      ]
                    : [
                        ...relation.fromQuotes.map((citation) => ({ citation, contentID: relation.fromContentId ?? targetID, side: "from" })),
                        ...relation.toQuotes.map((citation) => ({ citation, contentID: relation.toContentId ?? item.id, side: "to" })),
                      ];
                const pinnable = relation.status === "suggested";
                return (
                <li key={relation.id} data-relation-id={relation.id} data-relation-status={relation.status} data-relation-origin={relation.origin}>
                  <div className="relation-head">
                    <span className="relation-type">{relation.type}</span>
                    <button
                      type="button"
                      className="relation-target"
                      data-action="open-relation-target"
                      data-target-id={targetID}
                      onClick={() => onOpenItem(targetID)}
                    >
                      {targetTitle}
                    </button>
                    <span className="status-chip" data-relation-status={relation.status}>
                      {relation.status === "pinned"
                        ? "Pinned"
                        : relation.status === "dismissed"
                          ? "Dismissed"
                          : "Suggested"}
                    </span>
                  </div>
                  <p>{relation.rationale}</p>
                  {quotes.length > 0 ? (
                    <ul className="relation-evidence">
                      {quotes.map(({ citation, contentID, side }) => (
                        <li key={`${relation.id}-${side}-${citation.blockId}-${citation.startChar}`}>
                          <button
                            type="button"
                            className="citation"
                            data-action="open-relation-citation"
                            data-relation-side={side}
                            data-citation-content={contentID}
                            data-citation-block={citation.blockId}
                            data-citation-quote={citation.quote}
                            title={citation.quote}
                            onClick={() => onOpenRelationCitation(contentID, citation)}
                          >
                            “{citation.quote}”
                            {citation.page ? <span className="muted-copy"> p.{citation.page}</span> : null}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <blockquote>{relation.evidence}</blockquote>
                  )}
                  <div className="relation-actions">
                    <span className="origin-label" data-relation-provenance={relation.origin}>
                      {relation.origin === "agent" ? "Agent" : "Human"} · {relation.taskId ? "task" : "manual"}
                    </span>
                    {pinnable && (
                      <>
                        <button
                          type="button"
                          className="secondary small"
                          data-action="relation-pin"
                          disabled={busy}
                          onClick={() => onPinRelation(relation.id)}
                        >
                          Pin
                        </button>
                        <button
                          type="button"
                          className="ghost small"
                          data-action="relation-dismiss"
                          disabled={busy}
                          onClick={() => onDismissRelation(relation.id)}
                        >
                          Dismiss
                        </button>
                      </>
                    )}
                  </div>
                </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <NotesPanel
        notes={notes}
        busy={busy}
        onCreate={onCreateNote}
        onUpdate={onUpdateNote}
        onRevisions={onNoteRevisions}
        onOpenSource={onOpenSource}
      />

      {pending && (
        <div
          className="selection-toolbar"
          role="toolbar"
          aria-label="Selection actions"
          style={{ left: pending.x, top: pending.y }}
        >
          {pending.mode === "menu" && (
            <div className="selection-actions">
              <button type="button" className="secondary small" disabled={working} onClick={() => saveSelection("passage")}>
                Save Passage
              </button>
              <button type="button" className="secondary small" disabled={working} onClick={() => saveSelection("highlight")}>
                Highlight
              </button>
              <button
                type="button"
                className="secondary small"
                disabled={working}
                onClick={() => setPending({ ...pending, mode: "tag" })}
              >
                Tag
              </button>
              <button
                type="button"
                className="secondary small"
                disabled={working}
                onClick={() => setPending({ ...pending, mode: "note" })}
              >
                Note
              </button>
              <button
                type="button"
                className="secondary small"
                data-action="ask-agent"
                disabled={working}
                title="Add this selection to Agent Chat"
                onClick={() => {
                  onAskAgent({
                    blockId: pending.blockId,
                    quote: pending.quote,
                    start: pending.start,
                    end: pending.end,
                  });
                  finishSelection();
                  setFlash("Selection added to Agent Chat");
                }}
              >
                Ask Agent
              </button>
              <button
                type="button"
                className="secondary small"
                disabled={working || targets.length === 0}
                onClick={() => setPending({ ...pending, mode: "relation" })}
              >
                Relation
              </button>
              <button type="button" className="ghost small" onClick={() => setPending(null)}>
                Cancel
              </button>
            </div>
          )}
          {pending.mode === "tag" && (
            <div className="selection-form">
              <p className="eyebrow">Tag this passage</p>
              <div className="selection-actions">
                {tags.map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    className="secondary small"
                    disabled={working}
                    onClick={async () => {
                      setWorking(true);
                      try {
                        const saved = await onSaveSelection(
                          "passage",
                          pending.blockId,
                          pending.quote,
                          pending.start,
                          pending.end,
                        );
                        await onAssignSelectionTag(tag.id, saved.resource);
                        finishSelection();
                        setFlash(`Passage saved and tagged ${tag.name}`);
                      } finally {
                        setWorking(false);
                      }
                    }}
                  >
                    {tag.name}
                  </button>
                ))}
                {tags.length === 0 && <span className="muted-copy">Create a tag first.</span>}
                <button type="button" className="ghost small" onClick={() => setPending({ ...pending, mode: "menu" })}>
                  Back
                </button>
              </div>
            </div>
          )}
          {pending.mode === "note" && (
            <form
              className="selection-form"
              onSubmit={async (event) => {
                event.preventDefault();
                setWorking(true);
                try {
                  await onNoteFromSelection(
                    pending.blockId,
                    pending.quote,
                    pending.start,
                    pending.end,
                    noteTitle,
                    noteMarkdown,
                  );
                  finishSelection();
                  setFlash("Note saved with a source link");
                } finally {
                  setWorking(false);
                }
              }}
            >
              <p className="eyebrow">Note from selection</p>
              <input
                aria-label="Selection note title"
                value={noteTitle}
                onChange={(event) => setNoteTitle(event.target.value)}
              />
              <textarea
                aria-label="Selection note markdown"
                rows={4}
                value={noteMarkdown}
                onChange={(event) => setNoteMarkdown(event.target.value)}
              />
              <div className="control-row">
                <button type="submit" className="primary small" disabled={working}>
                  Save note
                </button>
                <button type="button" className="ghost small" onClick={() => setPending({ ...pending, mode: "menu" })}>
                  Back
                </button>
              </div>
            </form>
          )}
          {pending.mode === "relation" && (
            <form
              className="selection-form"
              onSubmit={async (event) => {
                event.preventDefault();
                setWorking(true);
                try {
                  await onCreateRelation(
                    relationTarget,
                    relationType,
                    relationRationale,
                    pending.quote,
                  );
                  finishSelection();
                  setFlash("Relation saved");
                } finally {
                  setWorking(false);
                }
              }}
            >
              <p className="eyebrow">Connect to prior reading</p>
              <select
                aria-label="Relation target"
                value={relationTarget}
                onChange={(event) => setRelationTarget(event.target.value)}
              >
                <option value="">Choose an item</option>
                {targets.map((target) => (
                  <option key={target.id} value={target.id}>
                    {target.title}
                  </option>
                ))}
              </select>
              <select
                aria-label="Relation type"
                value={relationType}
                onChange={(event) => setRelationType(event.target.value)}
              >
                <option value="related">Related</option>
                <option value="extends">Extends</option>
                <option value="contradicts">Contradicts</option>
              </select>
              <textarea
                aria-label="Relation rationale"
                rows={3}
                placeholder="Why are these connected?"
                value={relationRationale}
                onChange={(event) => setRelationRationale(event.target.value)}
              />
              <div className="control-row">
                <button
                  type="submit"
                  className="primary small"
                  disabled={working || !relationTarget || !relationRationale.trim()}
                >
                  Save relation
                </button>
                <button type="button" className="ghost small" onClick={() => setPending({ ...pending, mode: "menu" })}>
                  Back
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </article>
  );
}

function citedText(
  text: string,
  blockStart: number,
  focus: { blockId: string; start: number; end: number } | null,
) {
  if (!focus || focus.end <= focus.start) {
    return text;
  }
  const runes = Array.from(text);
  const start = focus.start - blockStart;
  const end = focus.end - blockStart;
  if (start < 0 || end > runes.length || end <= start) {
    return text;
  }
  return (
    <>
      {runes.slice(0, start).join("")}
      <mark data-cited-quote="true">{runes.slice(start, end).join("")}</mark>
      {runes.slice(end).join("")}
    </>
  );
}
