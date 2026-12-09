import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentCitation,
  AgentState,
  Assignment,
  CaptureResult,
  Item,
  ItemPage,
  Note,
  NoteEditResult,
  NoteRevision,
  Relation,
  ReviewView,
  SavedView,
  Selection,
  Tag,
  TagDeleteProposal,
  TagMerge,
  TimelineView as TimelineData,
  TodayItem,
  TodayView as TodayData,
} from "./mygo";
import { api, type ChatSelection } from "./api";
import { errorMessage } from "./format";
import { AgentPanel } from "./components/AgentPanel";
import { CaptureDialog } from "./components/CaptureDialog";
import { DetailPanel } from "./components/DetailPanel";
import { TagManager } from "./components/TagManager";
import { InboxView } from "./views/InboxView";
import { LibraryView } from "./views/LibraryView";
import { InsightsView } from "./views/InsightsView";
import { NotesView } from "./views/NotesView";
import { ReaderView } from "./views/ReaderView";
import { TimelineView } from "./views/TimelineView";
import { TodayView } from "./views/TodayView";

type ViewName = "today" | "inbox" | "timeline" | "library" | "notes" | "insights" | "agent";
type Route =
  | { view: "today" }
  | { view: "inbox" }
  | { view: "timeline" }
  | { view: "library" }
  | { view: "notes" }
  | { view: "insights" }
  | { view: "agent" }
  | { view: "reader"; itemId: string };
// `after` is the forward call the Undo reverses; Undo waits for it so the two calls
// cannot land out of order. `opener` and `focusId` say where focus goes afterwards.
export type Toast = {
  message: string;
  undo?: () => Promise<void>;
  after?: Promise<unknown>;
  opener?: HTMLElement | null;
  focusId?: string;
};

function activeControl(): HTMLElement | null {
  return document.activeElement instanceof HTMLElement && document.activeElement !== document.body
    ? document.activeElement
    : null;
}

export async function runUndo(toast: Toast): Promise<void> {
  await toast.after?.catch(() => undefined);
  await toast.undo?.();
  const back =
    (toast.opener?.isConnected ? toast.opener : null) ??
    (toast.focusId ? itemFocusTarget(toast.focusId) : null);
  back?.focus();
}

// Rows and cards are not focusable themselves; their title button is the control.
function itemFocusTarget(id: string): HTMLElement | null {
  const container = document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"]`);
  return container?.querySelector<HTMLElement>("[data-action='select-item']") ?? container;
}

function parseRoute(hash: string): Route {
  const path = hash.replace(/^#\/?/, "");
  const [head, tail] = path.split("/");
  if (head === "item" && tail) {
    return { view: "reader", itemId: decodeURIComponent(tail) };
  }
  if (head === "inbox" || head === "timeline" || head === "library" || head === "notes" || head === "insights" || head === "agent") {
    return { view: head };
  }
  return { view: "today" };
}

function routeHash(route: Route): string {
  return route.view === "reader" ? `#/item/${encodeURIComponent(route.itemId)}` : `#/${route.view}`;
}

function routeKey(route: Route): string {
  return route.view === "reader" ? `reader:${route.itemId}` : route.view;
}

const HEADINGS: Record<ViewName | "reader", { title: string; subtitle: string }> = {
  today: {
    title: "Today",
    subtitle: "Continue Reading and Shortlist, in your order.",
  },
  inbox: {
    title: "Inbox",
    subtitle: "New captures waiting for a reading decision.",
  },
  timeline: {
    title: "Timeline",
    subtitle: "When you saved it, and when you finished it.",
  },
  library: {
    title: "Library",
    subtitle: "Every capture. One canonical record per item.",
  },
  notes: {
    title: "Notes",
    subtitle: "Markdown notes with source links and revisions.",
  },
  insights: {
    title: "Insights",
    subtitle: "How your reading is going. No streaks, no goals.",
  },
  agent: {
    title: "Agent",
    subtitle: "Ask about the item you are reading. Answers cite the source text.",
  },
  reader: {
    title: "Reader",
    subtitle: "Clean local text, separate from the original page.",
  },
};

export function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  const [page, setPage] = useState<ItemPage | null>(null);
  const [today, setToday] = useState<TodayData | null>(null);
  const [review, setReview] = useState<ReviewView | null>(null);
  const [timeline, setTimeline] = useState<TimelineData | null>(null);
  const [timelineMode, setTimelineMode] = useState<"acquisition" | "completion">("acquisition");
  const [timelineWeeks, setTimelineWeeks] = useState(8);
  const [reader, setReader] = useState<import("./mygo").ReaderPage | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [insights, setInsights] = useState<import("./mygo").InsightsView | null>(null);
  const [readerNotes, setReaderNotes] = useState<Note[]>([]);
  const [selections, setSelections] = useState<Selection[]>([]);
  const [relations, setRelations] = useState<Relation[]>([]);
  const [relationTargets, setRelationTargets] = useState<Item[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [savedViews, setSavedViews] = useState<SavedView[]>([]);
  const [merges, setMerges] = useState<TagMerge[]>([]);
  const [deleteProposals, setDeleteProposals] = useState<TagDeleteProposal[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lastList, setLastList] = useState<ViewName>("today");
  const [typeFilter, setTypeFilter] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [sortFilter, setSortFilter] = useState("newest");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [captureOpen, setCaptureOpen] = useState(false);
  const [tagManagerOpen, setTagManagerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => window.localStorage.getItem("sidebar-collapsed") === "true",
  );
  const [detailOpen, setDetailOpen] = useState(false);
  const [agentOrigin, setAgentOrigin] = useState<Route | null>(null);
  const [focusRange, setFocusRange] = useState<{ blockId: string; start: number; end: number } | null>(null);
  const [agentState, setAgentState] = useState<AgentState | null>(null);
  const [agentSelection, setAgentSelection] = useState<ChatSelection | null>(null);
  const [agentLanguage, setAgentLanguage] = useState("zh-Hans");
  const [toast, setToast] = useState<Toast | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const openedRef = useRef<string | null>(null);
  const key = routeKey(route);

  useEffect(() => {
    const onHash = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    onHash();
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadLibraryData = async () => {
      try {
        const [nextTags, nextViews, nextMerges, nextProposals] = await Promise.all([
          api.tags(),
          api.savedViews(),
          api.tagMerges(),
          api.tagDeleteProposals(),
        ]);
        if (!cancelled) {
          setTags(nextTags);
          setSavedViews(nextViews);
          setMerges(nextMerges);
          setDeleteProposals(nextProposals);
        }
      } catch (err) {
        if (!cancelled) {
          setError(errorMessage(err));
        }
      }
    };
    loadLibraryData();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    const load = async () => {
      try {
        if (route.view === "today") {
          const [nextToday, nextReview] = await Promise.all([api.today(), api.review()]);
          if (!cancelled) {
            setToday(nextToday);
            setReview(nextReview);
          }
        } else if (route.view === "inbox") {
          const next = await api.inbox();
          if (!cancelled) {
            setPage(next);
            setLastList("inbox");
          }
        } else if (route.view === "library") {
          const next = await api.library("", typeFilter, stateFilter, tagFilter, sortFilter);
          if (!cancelled) {
            setPage(next);
            setLastList("library");
          }
        } else if (route.view === "timeline") {
          const next = await api.timeline(timelineMode, timelineWeeks, "");
          if (!cancelled) {
            setTimeline(next);
            setLastList("timeline");
          }
        } else if (route.view === "agent") {
          // The shared selectedId and AgentState own this page; no second item copy.
        } else if (route.view === "insights") {
          const next = await api.insights();
          if (!cancelled) {
            setInsights(next);
            setLastList("insights");
          }
        } else if (route.view === "notes") {
          const next = await api.notes();
          if (!cancelled) {
            setNotes(next.notes);
            setLastList("notes");
          }
        } else {
          if (openedRef.current !== route.itemId) {
            await api.open(route.itemId);
            openedRef.current = route.itemId;
          }
          const [next, nextNotes, nextSelections, nextRelations, nextAssignments, targets] =
            await Promise.all([
              api.read(route.itemId),
              api.notes(route.itemId),
              api.selections(route.itemId),
              api.relations(route.itemId),
              api.assignments(route.itemId),
              api.library("", "", "", "", ""),
            ]);
          if (!cancelled) {
            setReader(next);
            setReaderNotes(nextNotes.notes);
            setSelections([...nextSelections.passages, ...nextSelections.highlights]);
            setRelations(nextRelations);
            setAssignments(nextAssignments);
            setRelationTargets(targets.items);
            setSelectedId(next.item.id);
          }
        }
        if (!cancelled) {
          setReady(true);
        }
      } catch (err) {
        if (!cancelled) {
          setError(errorMessage(err));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [key, route.view, route.view === "reader" ? route.itemId : "", typeFilter, stateFilter, tagFilter, sortFilter, timelineMode, timelineWeeks, refresh]);

  useEffect(() => {
    if (route.view !== "reader") {
      openedRef.current = null;
      setFocusRange(null);
    }
  }, [route.view]);

  // Every route opens at the top. A citation sets focusRange in the same update, and
  // ReaderView scrolls that block into view once it renders.
  useEffect(() => {
    if (!focusRange) {
      window.scrollTo(0, 0);
    }
  }, [key]);

  const pending =
    (page?.items.some((item) => item.extractionState === "pending") ?? false) ||
    reader?.item.extractionState === "pending";

  useEffect(() => {
    if (!pending) {
      return;
    }
    const timer = window.setInterval(() => setRefresh((value) => value + 1), 1500);
    return () => window.clearInterval(timer);
  }, [pending]);

  useEffect(() => {
    const onFocus = () => setRefresh((value) => value + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        setCaptureOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    document.documentElement.dataset.appReady = ready && !error ? "true" : "false";
  }, [ready, error]);

  const navigate = useCallback((next: Route) => {
    const hash = routeHash(next);
    if (window.location.hash !== hash) {
      window.location.hash = hash;
    }
    setRoute(next);
  }, []);

  const openItem = useCallback(
    (id: string) => {
      if (route.view !== "reader" && route.view !== "agent") {
        setLastList(route.view);
      }
      setSelectedId(id);
      setFocusRange(null);
      navigate({ view: "reader", itemId: id });
    },
    [navigate, route.view],
  );

  const openSource = useCallback(
    (contentID: string, blockID?: string) => {
      if (route.view !== "reader") {
        setLastList(route.view);
      }
      setSelectedId(contentID);
      setFocusRange(blockID ? { blockId: blockID, start: 0, end: 0 } : null);
      navigate({ view: "reader", itemId: contentID });
    },
    [navigate, route.view],
  );

  const refreshAgent = useCallback(async (id: string) => {
    try {
      setAgentState(await api.agentState(id));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    setAgentSelection(null);
    if (!selectedId) {
      setAgentState(null);
      return;
    }
    let cancelled = false;
    api
      .agentState(selectedId)
      .then((next) => {
        if (!cancelled) {
          setAgentState(next);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(errorMessage(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId || !agentState?.active) {
      return;
    }
    const timer = window.setInterval(() => {
      void refreshAgent(selectedId);
    }, 1200);
    return () => window.clearInterval(timer);
  }, [selectedId, agentState?.active?.id, refreshAgent]);

  const run = useCallback(
    async (work: () => Promise<void>, message?: string) => {
      setBusy(true);
      setError("");
      try {
        await work();
        if (message) {
          setToast({ message });
        }
        setRefresh((value) => value + 1);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const selectedTargetForRelations = route.view === "reader" ? reader?.item.id ?? "" : selectedId ?? "";

  const agentAction = useCallback(async (work: () => Promise<void>, message?: string): Promise<boolean> => {
    setError("");
    try {
      await work();
      if (message) {
        setToast({ message });
      }
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
  }, []);

  const enableAgent = useCallback(async () => {
    const id = selectedId;
    if (!id) {
      return;
    }
    await agentAction(async () => {
      await api.acknowledgeAgent(true);
      await refreshAgent(id);
    }, "Pi enabled");
  }, [agentAction, refreshAgent, selectedId]);

  const generateSummary = useCallback(
    async (regenerate: boolean) => {
      const id = selectedId;
      if (!id) {
        return;
      }
      await agentAction(async () => {
        await api.submitSummary(id, regenerate, agentLanguage);
        await refreshAgent(id);
      });
    },
    [agentAction, agentLanguage, refreshAgent, selectedId],
  );

  const askAgentQuestion = useCallback(
    async (question: string) => {
      const id = selectedId;
      if (!id) {
        return false;
      }
      return agentAction(async () => {
        await api.submitChat(id, question, agentSelection, agentLanguage);
        setAgentSelection(null);
        await refreshAgent(id);
      });
    },
    [agentAction, agentLanguage, agentSelection, refreshAgent, selectedId],
  );

  const cancelAgentTask = useCallback(
    async (taskID: string) => {
      const id = selectedId;
      if (!id) {
        return;
      }
      await agentAction(async () => {
        await api.cancelAgentTask(taskID);
        await refreshAgent(id);
      });
    },
    [agentAction, refreshAgent, selectedId],
  );

  const discoverRelations = useCallback(async () => {
    const id = selectedId;
    if (!id) {
      return;
    }
    await agentAction(async () => {
      await api.submitRelations(id, agentLanguage);
      await refreshAgent(id);
    }, "Finding connections to prior reading");
  }, [agentAction, agentLanguage, refreshAgent, selectedId]);

  const pinRelation = useCallback(
    (relationID: string) => {
      run(async () => {
        await api.pinRelation(relationID);
        if (selectedTargetForRelations) {
          setRelations(await api.relations(selectedTargetForRelations));
        }
      }, "Relation pinned");
    },
    [run, selectedTargetForRelations],
  );

  const dismissRelation = useCallback(
    (relationID: string) => {
      run(async () => {
        await api.dismissRelation(relationID);
        if (selectedTargetForRelations) {
          setRelations(await api.relations(selectedTargetForRelations));
        }
      }, "Relation dismissed for this version");
    },
    [run, selectedTargetForRelations],
  );

  const saveSummaryNote = useCallback(async () => {
    const id = selectedId;
    const summary = agentState?.summary;
    if (!id || !summary) {
      return;
    }
    await agentAction(async () => {
      await api.saveSummaryNote(summary.resource, true);
      setRefresh((value) => value + 1);
    }, "Summary saved to Notes");
  }, [agentAction, agentState?.summary, selectedId]);

  const saveChatNote = useCallback(
    async (messageID: string) => {
      await agentAction(async () => {
        await api.saveChatNote(messageID, true);
        setRefresh((value) => value + 1);
      }, "Answer saved to Notes");
    },
    [agentAction],
  );

  const setAgentDefault = useCallback(
    async (kind: string, agentID: string) => {
      const id = selectedId;
      await agentAction(async () => {
        await api.setAgentDefault(kind, agentID);
        if (id) {
          await refreshAgent(id);
        }
      });
    },
    [agentAction, refreshAgent, selectedId],
  );

  const askAgentFromSelection = useCallback((selection: ChatSelection) => {
    setAgentSelection(selection);
    setToast({ message: "Selection ready for Agent Chat" });
  }, []);

  const openCitation = useCallback(
    async (citation: AgentCitation) => {
      const contentID = selectedId;
      if (!contentID) {
        return;
      }
      try {
        let page = reader && reader.item.id === contentID ? reader : await api.read(contentID);
        let cursor = page.nextCursor;
        let guard = 0;
        while (!page.blocks.some((block) => block.id === citation.blockId) && page.hasMore && cursor && guard < 40) {
          const next = await api.read(contentID, cursor);
          page = { ...next, blocks: [...page.blocks, ...next.blocks] };
          cursor = next.nextCursor;
          guard += 1;
        }
        if (route.view !== "reader") {
          setLastList(route.view);
        }
        setReader(page);
        setFocusRange({
          blockId: citation.blockId,
          start: citation.startChar,
          end: citation.endChar,
        });
        navigate({ view: "reader", itemId: contentID });
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [navigate, reader, route.view, selectedId],
  );

  const openRelationCitation = useCallback(
    async (contentID: string, citation: AgentCitation) => {
      try {
        let page = reader && reader.item.id === contentID ? reader : await api.read(contentID);
        let cursor = page.nextCursor;
        let guard = 0;
        while (!page.blocks.some((block) => block.id === citation.blockId) && page.hasMore && cursor && guard < 40) {
          const next = await api.read(contentID, cursor);
          page = { ...next, blocks: [...page.blocks, ...next.blocks] };
          cursor = next.nextCursor;
          guard += 1;
        }
        if (route.view !== "reader") {
          setLastList(route.view);
        }
        setReader(page);
        setSelectedId(contentID);
        setFocusRange({ blockId: citation.blockId, start: citation.startChar, end: citation.endChar });
        navigate({ view: "reader", itemId: contentID });
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [navigate, reader, route.view],
  );

  const dismissRecommendation = useCallback(
    (recommendationID: string) => {
      if (!recommendationID) {
        return;
      }
      run(async () => {
        await api.dismissRecommendation(recommendationID);
        setToday(await api.today());
      }, "Recommendation dismissed");
    },
    [run],
  );

  const back = useCallback(() => {
    navigate({ view: lastList });
  }, [lastList, navigate]);

  const openAgent = useCallback(() => {
    if (route.view !== "agent") {
      setAgentOrigin(route);
      if (route.view !== "reader") {
        setLastList(route.view);
      }
    }
    navigate({ view: "agent" });
  }, [navigate, route.view]);

  useEffect(() => {
    window.localStorage.setItem("sidebar-collapsed", String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && route.view === "agent") {
        event.preventDefault();
        if (agentOrigin) {
          navigate(agentOrigin);
        } else {
          back();
        }
        window.setTimeout(() => {
          document.querySelector<HTMLElement>("[data-action='open-agent']")?.focus();
        }, 0);
      }
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "a") {
        event.preventDefault();
        openAgent();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [back, openAgent, route.view]);

  const selected = useMemo<Item | null>(() => {
    if (route.view === "reader") {
      return reader?.item ?? null;
    }
    if (selectedId) {
      const fromPage = page?.items.find((item) => item.id === selectedId);
      if (fromPage) {
        return fromPage;
      }
      const fromToday = [...(today?.entries ?? []), ...(today?.hidden ?? []), ...(today?.recommendations ?? [])]
        .map((entry) => entry.item)
        .find((item) => item.id === selectedId);
      if (fromToday) {
        return fromToday;
      }
      for (const week of timeline?.weeks ?? []) {
        for (const day of week.days) {
          const found = day.entries.find((entry) => entry.item.id === selectedId);
          if (found) {
            return found.item;
          }
        }
      }
    }
    return null;
  }, [route.view, reader, page, selectedId, today, timeline]);

  useEffect(() => {
    if (!selected || route.view === "reader") {
      return;
    }
    let cancelled = false;
    Promise.all([api.assignments(selected.id), api.relations(selected.id)])
      .then(([nextAssignments, nextRelations]) => {
        if (!cancelled) {
          setAssignments(nextAssignments);
          setRelations(nextRelations);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(errorMessage(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selected?.id, route.view]);

  const patchItem = useCallback((item: Item) => {
    setSelectedId(item.id);
    setReader((current) =>
      current && current.item.id === item.id ? { ...current, item } : current,
    );
    setPage((current) =>
      current
        ? { ...current, items: current.items.map((entry) => (entry.id === item.id ? item : entry)) }
        : current,
    );
    setRelationTargets((current) =>
      current.map((entry) => (entry.id === item.id ? item : entry)),
    );
  }, []);

  // A completed relation task can create Tags, assign them, write relations, and
  // change card counts. Reload all of it together so a new Agent Tag renders by
  // name and the counts badge matches the stored relations.
  const relationTaskID =
    agentState?.tasks?.[0]?.kind === "discover_relations" && agentState?.tasks?.[0]?.state === "succeeded"
      ? agentState.tasks[0].id
      : "";
  useEffect(() => {
    if (!selectedId || !relationTaskID) {
      return;
    }
    let cancelled = false;
    Promise.all([
      api.relations(selectedId),
      api.assignments(selectedId),
      api.tags(),
      api.item(selectedId),
    ])
      .then(([nextRelations, nextAssignments, nextTags, nextItem]) => {
        if (cancelled) {
          return;
        }
        setRelations(nextRelations);
        setAssignments(nextAssignments);
        setTags(nextTags);
        patchItem(nextItem);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [relationTaskID, selectedId, patchItem]);

  const onCaptured = useCallback(
    (result: CaptureResult) => {
      setCaptureOpen(false);
      setSelectedId(result.item.id);
      setToast({ message: result.duplicate ? "Already in your library" : "Saved to Inbox" });
      setRefresh((value) => value + 1);
      navigate({ view: "inbox" });
    },
    [navigate],
  );

  const retry = useCallback(async (id: string) => {
    setRetrying(true);
    setError("");
    try {
      const item = await api.retry(id);
      patchItem(item);
      setRefresh((value) => value + 1);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRetrying(false);
    }
  }, [patchItem]);

  const loadMore = useCallback(async () => {
    if (route.view === "reader") {
      if (!reader?.hasMore || !reader.nextCursor) {
        return;
      }
      setLoading(true);
      try {
        const next = await api.read(reader.item.id, reader.nextCursor);
        setReader({ ...next, blocks: [...reader.blocks, ...next.blocks] });
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
      return;
    }
    if (route.view === "timeline") {
      if (timelineMode !== "completion" || !timeline?.hasMore || !timeline.nextCursor) {
        return;
      }
      setLoading(true);
      try {
        const next = await api.timeline(timelineMode, timelineWeeks, timeline.nextCursor);
        setTimeline({ ...next, completion: [...(timeline?.completion ?? []), ...next.completion] });
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
      return;
    }
    if (!page?.hasMore || !page.nextCursor) {
      return;
    }
    setLoading(true);
    try {
      const next =
        route.view === "inbox"
          ? await api.inbox(page.nextCursor)
          : await api.library(page.nextCursor, typeFilter, stateFilter, tagFilter, sortFilter);
      setPage({ ...next, items: [...page.items, ...next.items] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, reader, route.view, stateFilter, typeFilter, tagFilter, sortFilter, timeline, timelineMode, timelineWeeks]);

  const readingAction = useCallback(
    (work: () => Promise<Item>) =>
      run(async () => {
        patchItem(await work());
      }),
    [patchItem, run],
  );

  const selectedTarget = route.view === "reader" ? reader?.item.id ?? "" : selected?.id ?? "";

  const assignTag = useCallback(
    (tagID: string) => {
      if (!selectedTarget) {
        return;
      }
      run(async () => {
        await api.assignTag(tagID, selectedTarget);
        setAssignments(await api.assignments(selectedTarget));
      }, "Tag assigned");
    },
    [run, selectedTarget],
  );

  const removeTag = useCallback(
    (assignmentID: string) => {
      run(async () => {
        await api.unassignTag(assignmentID);
        if (selectedTarget) {
          setAssignments(await api.assignments(selectedTarget));
        }
      }, "Tag removed");
    },
    [run, selectedTarget],
  );

  const moveToday = useCallback(
    (id: string, delta: number) => {
      run(async () => {
        setToday(await api.moveToday(id, delta));
      });
    },
    [run],
  );

  const hideToday = useCallback(
    (id: string) => {
      const opener = activeControl();
      const after = run(async () => {
        setToday(await api.hideToday(id));
      });
      setToast({
        message: "Removed from Today. Shortlist is unchanged.",
        after,
        opener,
        focusId: id,
        undo: () =>
          run(async () => {
            setToday(await api.unhideToday(id));
          }, "Restored to Today"),
      });
    },
    [run],
  );

  const unhideToday = useCallback(
    (id: string) => {
      run(async () => {
        setToday(await api.unhideToday(id));
      }, "Restored to Today");
    },
    [run],
  );

  const shortlistToday = useCallback(
    (entry: TodayItem, on: boolean) => {
      readingAction(() => api.shortlist(entry.item.id, on));
    },
    [readingAction],
  );

  const archiveSelected = useCallback(
    (archived: boolean) => {
      const id = selectedTarget;
      if (!id) {
        return;
      }
      const opener = activeControl();
      const after = readingAction(() => api.archive(id, archived));
      if (archived) {
        setToast({
          message: "Archived. Reading state is unchanged.",
          after,
          opener,
          focusId: id,
          undo: () =>
            run(async () => {
              patchItem(await api.archive(id, false));
            }, "Archive undone"),
        });
      }
    },
    [patchItem, readingAction, run, selectedTarget],
  );

  const applySelectedItem = useCallback(
    (update: (id: string) => Promise<Item>) => {
      const id = selectedTarget;
      if (!id) {
        return;
      }
      readingAction(() => update(id));
    },
    [readingAction, selectedTarget],
  );

  const saveView = useCallback(
    (name: string) => {
      run(async () => {
        await api.saveSavedView("", name, typeFilter, stateFilter, tagFilter, sortFilter);
        setSavedViews(await api.savedViews());
      }, "Saved view");
    },
    [run, sortFilter, stateFilter, tagFilter, typeFilter],
  );

  const applyView = useCallback((view: SavedView) => {
    setTypeFilter(view.type ?? "");
    setStateFilter(view.state ?? "");
    setTagFilter(view.tagId ?? "");
    setSortFilter(view.sort || "newest");
  }, []);

  const pinView = useCallback(
    (view: SavedView, pinned: boolean) => {
      run(async () => {
        await api.pinSavedView(view.id, pinned);
        setSavedViews(await api.savedViews());
      }, pinned ? "View pinned" : "View unpinned");
    },
    [run],
  );

  const deleteView = useCallback(
    (view: SavedView) => {
      run(async () => {
        await api.deleteSavedView(view.id);
        setSavedViews(await api.savedViews());
      }, "Saved view deleted");
    },
    [run],
  );

  const createTag = useCallback(
    (name: string) => {
      run(async () => {
        await api.createTag(name);
        setTags(await api.tags());
      }, "Tag created");
    },
    [run],
  );

  const renameTag = useCallback(
    (tag: Tag, name: string) => {
      run(async () => {
        await api.renameTag(tag.id, name);
        setTags(await api.tags());
      }, "Tag renamed");
    },
    [run],
  );

  const pinTag = useCallback(
    (tag: Tag, pinned: boolean) => {
      run(async () => {
        setTags(await api.pinTag(tag.id, pinned));
      }, pinned ? "Tag pinned" : "Tag unpinned");
    },
    [run],
  );

  const mergeTags = useCallback(
    (source: Tag, target: Tag) => {
      run(async () => {
        await api.mergeTags(source.id, target.id);
        const [nextTags, nextMerges] = await Promise.all([api.tags(), api.tagMerges()]);
        setTags(nextTags);
        setMerges(nextMerges);
        if (selectedTarget) {
          setAssignments(await api.assignments(selectedTarget));
        }
      }, "Tags merged. Undo is in the merge history.");
    },
    [run, selectedTarget],
  );

  const undoMerge = useCallback(
    (merge: TagMerge) => {
      run(async () => {
        await api.undoMerge(merge.id);
        const [nextTags, nextMerges] = await Promise.all([api.tags(), api.tagMerges()]);
        setTags(nextTags);
        setMerges(nextMerges);
        if (selectedTarget) {
          setAssignments(await api.assignments(selectedTarget));
        }
      }, "Merge undone");
    },
    [run, selectedTarget],
  );

  const deleteTag = useCallback(
    (tag: Tag) => {
      run(async () => {
        await api.deleteTag(tag.id, true);
        setTags(await api.tags());
      }, "Tag deleted. Content is untouched.");
    },
    [run],
  );

  const confirmTagDeleteProposal = useCallback(
    (proposal: TagDeleteProposal) => {
      run(async () => {
        await api.confirmTagDelete(proposal.id, true);
        const [nextTags, nextProposals, nextMerges] = await Promise.all([
          api.tags(),
          api.tagDeleteProposals(),
          api.tagMerges(),
        ]);
        setTags(nextTags);
        setDeleteProposals(nextProposals);
        setMerges(nextMerges);
        if (selectedTarget) {
          setAssignments(await api.assignments(selectedTarget));
        }
      }, "Tag deleted after confirmation. Content is untouched.");
    },
    [run, selectedTarget],
  );

  const saveSelection = useCallback(
    async (kind: "passage" | "highlight", blockId: string, quote: string, start: number, end: number) => {
      if (!reader) {
        throw new Error("No item open");
      }
      const saved =
        kind === "highlight"
          ? await api.saveHighlight(reader.item.id, reader.item.versionId, blockId, quote, start, end)
          : await api.savePassage(reader.item.id, reader.item.versionId, blockId, quote, start, end);
      const list = await api.selections(reader.item.id);
      setSelections([...list.passages, ...list.highlights]);
      return saved;
    },
    [reader],
  );

  const assignSelectionTag = useCallback(
    async (tagID: string, resourceID: string) => {
      await api.assignTag(tagID, resourceID);
    },
    [],
  );

  const noteFromSelection = useCallback(
    async (blockId: string, quote: string, start: number, end: number, title: string, markdown: string) => {
      if (!reader) {
        throw new Error("No item open");
      }
      const result = await api.noteFromSelection(
        reader.item.id,
        reader.item.versionId,
        blockId,
        quote,
        title,
        markdown,
        start,
        end,
      );
      const next = await api.notes(reader.item.id);
      setReaderNotes(next.notes);
      setNotes((current) => [result.note, ...current.filter((note) => note.id !== result.note.id)]);
      return result;
    },
    [reader],
  );

  const createRelationForReader = useCallback(
    async (targetID: string, type: string, rationale: string, evidence: string) => {
      if (!reader) {
        throw new Error("No item open");
      }
      const relation = await api.createRelation(reader.item.id, targetID, type, rationale, evidence);
      setRelations(await api.relations(reader.item.id));
      return relation;
    },
    [reader],
  );

  const updateNote = useCallback(
    async (note: Note, title: string, markdown: string): Promise<NoteEditResult> => {
      const result = await api.editNote(note.id, note.revision, title, markdown);
      if (result.note) {
        const updated = result.note;
        setNotes((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
        setReaderNotes((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
      }
      return result;
    },
    [],
  );

  const createNote = useCallback(
    async (title: string, markdown: string) => {
      const contentID = route.view === "reader" ? reader?.item.id ?? "" : "";
      const note = await api.createNote(contentID, title, markdown);
      setNotes((current) => [note, ...current]);
      if (contentID) {
        setReaderNotes((current) => [note, ...current]);
      }
    },
    [reader, route.view],
  );

  const noteRevisions = useCallback(async (noteID: string): Promise<NoteRevision[]> => {
    const page = await api.noteRevisions(noteID);
    return page.revisions;
  }, []);

  const heading = HEADINGS[route.view === "reader" ? "reader" : route.view];

  return (
    <div className={route.view === "insights" ? "app-shell no-detail" : "app-shell"} data-sidebar={sidebarCollapsed ? "collapsed" : "expanded"}>
      <aside className={sidebarCollapsed ? "sidebar collapsed" : "sidebar"}>
        <div className="brand">
          <span className="brand-mark">M</span>
          <div>
            <p className="brand-name">Max</p>
            <p className="brand-sub">Reader</p>
          </div>
        </div>
        <nav className="nav" aria-label="Views">
          {(["today", "inbox", "timeline", "library", "notes", "insights"] as ViewName[]).map((view) => (
            <button
              key={view}
              type="button"
              className={route.view === view ? "nav-item active" : "nav-item"}
              aria-current={route.view === view ? "page" : undefined}
              onClick={() => navigate({ view })}
            >
              <span>{view.charAt(0).toUpperCase() + view.slice(1)}</span>
            </button>
          ))}
          <button
            type="button"
            className={route.view === "reader" ? "nav-item active" : "nav-item"}
            aria-current={route.view === "reader" ? "page" : undefined}
            disabled={!selectedTarget}
            title={selectedTarget ? "Return to the open item" : "Select an item first"}
            onClick={() => selectedTarget && openItem(selectedTarget)}
          >
            <span>Reader</span>
          </button>
        </nav>
        <button
          type="button"
          className="ghost icon sidebar-toggle"
          aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!sidebarCollapsed}
          onClick={() => setSidebarCollapsed((value) => !value)}
        >
          {sidebarCollapsed ? "»" : "«"}
        </button>
        <div className="sidebar-foot">
          <p>Stored on this Mac.</p>
          <p>No account, no sync.</p>
          <p>Today works without an Agent.</p>
        </div>
      </aside>

      <main className={route.view === "reader" ? "main reader-main" : "main"} aria-busy={loading}>
        <header className="topbar">
          <div>
            <p className="eyebrow">Personal reader</p>
            <h1>{heading.title}</h1>
            <p className="subtitle">{heading.subtitle}</p>
          </div>
          <div className="topbar-actions">
            {selectedTarget && route.view !== "agent" && (
              <button type="button" className="ghost detail-toggle" onClick={() => setDetailOpen((value) => !value)}>
                Details
              </button>
            )}
            <button type="button" className="primary capture-button" onClick={() => setCaptureOpen(true)}>
              Capture
              <kbd>⌘N</kbd>
            </button>
          </div>
        </header>

        {error && (
          <div className="banner error-banner" role="alert">
            <div>
              <strong>Something needs attention</strong>
              <p>{error}</p>
            </div>
            <button type="button" className="secondary" onClick={() => setRefresh((value) => value + 1)}>
              Try again
            </button>
          </div>
        )}

        {route.view === "today" && (
          <TodayView
            today={today}
            review={review}
            loading={loading}
            busy={busy}
            onOpen={openItem}
            onSelect={setSelectedId}
            selectedId={selectedId}
            onMove={moveToday}
            onHide={hideToday}
            onUnhide={unhideToday}
            onShortlist={shortlistToday}
            onStaleDays={(days) =>
              run(async () => {
                setReview(await api.setStaleDays(days));
              }, "Stale threshold saved")
            }
            onCapture={() => setCaptureOpen(true)}
            onDismissRecommendation={dismissRecommendation}
          />
        )}

        {route.view === "inbox" && (
          <InboxView
            items={page?.items ?? []}
            hasMore={page?.hasMore ?? false}
            loading={loading}
            onLoadMore={loadMore}
            onOpen={openItem}
            onSelect={setSelectedId}
            selectedId={selectedId}
            onCapture={() => setCaptureOpen(true)}
          />
        )}

        {route.view === "timeline" && (
          <TimelineView
            timeline={timeline}
            mode={timelineMode}
            weeks={timelineWeeks}
            loading={loading}
            onMode={setTimelineMode}
            onWeeks={setTimelineWeeks}
            onLoadMore={loadMore}
            onOpen={openItem}
            onSelect={setSelectedId}
            selectedId={selectedId}
            onCapture={() => setCaptureOpen(true)}
          />
        )}

        {route.view === "library" && (
          <LibraryView
            items={page?.items ?? []}
            hasMore={page?.hasMore ?? false}
            loading={loading}
            contentType={typeFilter}
            readingState={stateFilter}
            tagID={tagFilter}
            sort={sortFilter}
            tags={tags}
            savedViews={savedViews}
            busy={busy}
            onType={setTypeFilter}
            onState={setStateFilter}
            onTag={setTagFilter}
            onSort={setSortFilter}
            onLoadMore={loadMore}
            onOpen={openItem}
            onSelect={setSelectedId}
            selectedId={selectedId}
            onCapture={() => setCaptureOpen(true)}
            onSaveView={saveView}
            onApplyView={applyView}
            onPinView={pinView}
            onDeleteView={deleteView}
            onManageTags={() => setTagManagerOpen(true)}
          />
        )}

        {route.view === "insights" && (
          <InsightsView insights={insights} loading={loading} onCapture={() => setCaptureOpen(true)} />
        )}
        {route.view === "agent" && (
          <div className="agent-page" data-agent-page>
            {selected ? (
              <>
                <div className="agent-page-head">
                  <div>
                    <p className="eyebrow">Agent Chat</p>
                    <h2>{selected.title}</h2>
                    <p className="subtitle">{selected.author} · {selected.source}</p>
                  </div>
                  <button type="button" className="secondary" onClick={() => openItem(selected.id)}>
                    Open in Reader
                  </button>
                </div>
                <AgentPanel
                  itemID={selected.id}
                  readable={selected.readable}
                  state={agentState}
                  selection={agentSelection}
                  language={agentLanguage}
                  onLanguage={setAgentLanguage}
                  onEnable={enableAgent}
                  onSummary={generateSummary}
                  onRelations={discoverRelations}
                  onChat={askAgentQuestion}
                  onCancel={cancelAgentTask}
                  onSaveSummary={saveSummaryNote}
                  onSaveChat={saveChatNote}
                  onClearSelection={() => setAgentSelection(null)}
                  onCitation={(citation) => void openCitation(citation)}
                  onDefaultAgent={setAgentDefault}
                  busy={busy}
                />
              </>
            ) : (
              <div className="empty-state">
                <p>Select an item first. Its text and citations stay local to this Mac.</p>
                <button type="button" className="secondary" onClick={back}>Back</button>
              </div>
            )}
          </div>
        )}
        {route.view === "notes" && (
          <NotesView
            notes={notes}
            loading={loading}
            busy={busy}
            onCreate={createNote}
            onUpdate={updateNote}
            onRevisions={noteRevisions}
            onOpenSource={openSource}
          />
        )}

        {route.view === "reader" && (
          <ReaderView
            reader={reader}
            loading={loading}
            busy={busy}
            onBack={back}
            onRetry={retry}
            onLoadMore={loadMore}
            retrying={retrying}
            onShortlist={(on) => applySelectedItem((id) => api.shortlist(id, on))}
            onArchive={archiveSelected}
            onProgress={(bps) => applySelectedItem((id) => api.progress(id, bps))}
            onFinish={(kind) => applySelectedItem((id) => api.finish(id, kind))}
            onReopen={() => applySelectedItem((id) => api.reopen(id))}
            tags={tags}
            assignments={assignments}
            onAssignTag={assignTag}
            onRemoveTag={removeTag}
            onManageTags={() => setTagManagerOpen(true)}
            notes={readerNotes}
            onCreateNote={createNote}
            onUpdateNote={updateNote}
            onNoteRevisions={noteRevisions}
            selections={selections}
            onSaveSelection={saveSelection}
            onAssignSelectionTag={assignSelectionTag}
            onNoteFromSelection={noteFromSelection}
            relations={relations}
            relationTargets={relationTargets.map((item) => ({ id: item.id, title: item.title }))}
            onCreateRelation={createRelationForReader}
            onOpenItem={openItem}
            onPinRelation={pinRelation}
            onDismissRelation={dismissRelation}
            onOpenRelationCitation={openRelationCitation}
            onOpenSource={openSource}
            focusRange={focusRange}
            onAskAgent={askAgentFromSelection}
          />
        )}
      </main>

      {route.view !== "insights" && (
        <div className={detailOpen ? "detail-overlay open" : "detail-overlay"} role={detailOpen ? "dialog" : undefined} aria-modal={detailOpen ? true : undefined} aria-label={detailOpen ? "Item details" : undefined}>
        <DetailPanel
          item={selected}
          tags={tags}
          assignments={assignments}
          busy={busy}
          onOpen={openItem}
          onRetry={retry}
          retrying={retrying}
          onShortlist={(on) => applySelectedItem((id) => api.shortlist(id, on))}
          onArchive={archiveSelected}
          onProgress={(bps) => applySelectedItem((id) => api.progress(id, bps))}
          onFinish={(kind) => applySelectedItem((id) => api.finish(id, kind))}
          onReopen={() => applySelectedItem((id) => api.reopen(id))}
          onAssignTag={assignTag}
          onRemoveTag={removeTag}
          onManageTags={() => setTagManagerOpen(true)}
          onOpenAgent={openAgent}
          relations={relations}
          onOpenRelation={openItem}
          onPinRelation={pinRelation}
          onDismissRelation={dismissRelation}
          onOpenRelationCitation={openRelationCitation}
          agentPanel={
            selected ? (
              <AgentPanel
                itemID={selected.id}
                readable={selected.readable}
                state={agentState}
                selection={agentSelection}
                language={agentLanguage}
                onLanguage={setAgentLanguage}
                onEnable={enableAgent}
                onSummary={generateSummary}
                onRelations={discoverRelations}
                onChat={askAgentQuestion}
                onCancel={cancelAgentTask}
                onSaveSummary={saveSummaryNote}
                onSaveChat={saveChatNote}
                onClearSelection={() => setAgentSelection(null)}
                onCitation={(citation) => void openCitation(citation)}
                onDefaultAgent={setAgentDefault}
                busy={busy}
              />
            ) : undefined
          }
        />
        </div>
      )}

      {tagManagerOpen && (
        <TagManager
          tags={tags}
          merges={merges}
          proposals={deleteProposals}
          busy={busy}
          onClose={() => setTagManagerOpen(false)}
          onCreate={createTag}
          onRename={renameTag}
          onPin={pinTag}
          onMerge={mergeTags}
          onUndo={undoMerge}
          onDelete={deleteTag}
          onConfirmProposal={confirmTagDeleteProposal}
        />
      )}

      {captureOpen && <CaptureDialog onClose={() => setCaptureOpen(false)} onCaptured={onCaptured} />}
      {toast && (
        <div className="toast" role="status">
          <span>{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              className="toast-undo"
              onClick={() => {
                const current = toast;
                setToast(null);
                void runUndo(current);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
