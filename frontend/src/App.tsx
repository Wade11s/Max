import { useCallback, useEffect, useMemo, useState } from "react";
import type { CaptureResult, Item, ItemPage, ReaderPage } from "./mygo";
import { api } from "./api";
import { errorMessage } from "./format";
import { CaptureDialog } from "./components/CaptureDialog";
import { DetailPanel } from "./components/DetailPanel";
import { InboxView } from "./views/InboxView";
import { LibraryView } from "./views/LibraryView";
import { ReaderView } from "./views/ReaderView";

type Route = { view: "inbox" | "library" } | { view: "reader"; itemId: string };

function parseRoute(hash: string): Route {
  const path = hash.replace(/^#\/?/, "");
  const [head, tail] = path.split("/");
  if (head === "item" && tail) {
    return { view: "reader", itemId: decodeURIComponent(tail) };
  }
  if (head === "library") {
    return { view: "library" };
  }
  return { view: "inbox" };
}

function routeHash(route: Route): string {
  return route.view === "reader" ? `#/item/${encodeURIComponent(route.itemId)}` : `#/${route.view}`;
}

function routeKey(route: Route): string {
  return route.view === "reader" ? `reader:${route.itemId}` : route.view;
}

export function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  const [page, setPage] = useState<ItemPage | null>(null);
  const [reader, setReader] = useState<ReaderPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [captureOpen, setCaptureOpen] = useState(false);
  const [toast, setToast] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lastList, setLastList] = useState<"inbox" | "library">("inbox");
  const [typeFilter, setTypeFilter] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [retrying, setRetrying] = useState(false);

  const key = routeKey(route);

  useEffect(() => {
    const onHash = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    onHash();
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    const load = async () => {
      try {
        if (route.view === "reader") {
          const next = await api.read(route.itemId);
          if (!cancelled) {
            setReader(next);
            setPage(null);
            setSelectedId(next.item.id);
          }
        } else {
          const next =
            route.view === "inbox"
              ? await api.inbox()
              : await api.library("", typeFilter, stateFilter);
          if (!cancelled) {
            setPage(next);
            setReader(null);
            setLastList(route.view);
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
  }, [key, route.view, route.view === "reader" ? route.itemId : "", typeFilter, stateFilter, refresh]);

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
    const timer = window.setTimeout(() => setToast(""), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    document.documentElement.dataset.appReady = ready && !error ? "true" : "false";
  }, [ready, error]);

  const selected = useMemo<Item | null>(() => {
    if (route.view === "reader") {
      return reader?.item ?? null;
    }
    return page?.items.find((item) => item.id === selectedId) ?? null;
  }, [route.view, reader, page, selectedId]);

  const navigate = useCallback((next: Route) => {
    const hash = routeHash(next);
    if (window.location.hash !== hash) {
      window.location.hash = hash;
    }
    setRoute(next);
  }, []);

  const openItem = useCallback(
    (id: string) => {
      const from = route.view === "reader" ? lastList : route.view;
      setLastList(from);
      setSelectedId(id);
      navigate({ view: "reader", itemId: id });
    },
    [lastList, navigate, route.view],
  );

  const back = useCallback(() => {
    navigate({ view: lastList });
  }, [lastList, navigate]);

  const onCaptured = useCallback(
    (result: CaptureResult) => {
      setCaptureOpen(false);
      setSelectedId(result.item.id);
      setToast(result.duplicate ? "Already in your library" : "Saved to Inbox");
      setRefresh((value) => value + 1);
      navigate({ view: "inbox" });
    },
    [navigate],
  );

  const retry = useCallback(async (id: string) => {
    setRetrying(true);
    setError("");
    try {
      await api.retry(id);
      setRefresh((value) => value + 1);
      if (window.location.hash.startsWith("#/item/")) {
        setReader(await api.read(id));
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRetrying(false);
    }
  }, []);

  const loadMore = useCallback(async () => {
    if (route.view === "reader") {
      if (!reader?.hasMore || !reader.nextCursor) {
        return;
      }
      setLoading(true);
      try {
        const next = await api.read(reader.item.id, reader.nextCursor);
        setReader({
          ...next,
          blocks: [...reader.blocks, ...next.blocks],
        });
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
          : await api.library(page.nextCursor, typeFilter, stateFilter);
      setPage({
        ...next,
        items: [...page.items, ...next.items],
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, reader, route.view, stateFilter, typeFilter]);

  const readerId = route.view === "reader" ? route.itemId : selectedId;
  const heading =
    route.view === "inbox" ? "Inbox" : route.view === "library" ? "Library" : "Reader";
  const subtitle =
    route.view === "inbox"
      ? "New captures waiting for a reading decision."
      : route.view === "library"
        ? "Every capture. One canonical record per item."
        : "Clean local text, separate from the original page.";

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">M</span>
          <div>
            <p className="brand-name">Max</p>
            <p className="brand-sub">Reader</p>
          </div>
        </div>
        <nav className="nav" aria-label="Views">
          <button
            type="button"
            className={route.view === "inbox" ? "nav-item active" : "nav-item"}
            aria-current={route.view === "inbox" ? "page" : undefined}
            onClick={() => navigate({ view: "inbox" })}
          >
            <span>Inbox</span>
          </button>
          <button
            type="button"
            className={route.view === "library" ? "nav-item active" : "nav-item"}
            aria-current={route.view === "library" ? "page" : undefined}
            onClick={() => navigate({ view: "library" })}
          >
            <span>Library</span>
          </button>
          <button
            type="button"
            className={route.view === "reader" ? "nav-item active" : "nav-item"}
            aria-current={route.view === "reader" ? "page" : undefined}
            disabled={!readerId}
            title={readerId ? "Open the selected item" : "Select an item first"}
            onClick={() => readerId && openItem(readerId)}
          >
            <span>Reader</span>
          </button>
        </nav>
        <div className="sidebar-foot">
          <p>Stored on this Mac.</p>
          <p>No account, no sync.</p>
        </div>
      </aside>

      <main className={route.view === "reader" ? "main reader-main" : "main"}>
        <header className="topbar">
          <div>
            <p className="eyebrow">Personal reader</p>
            <h1>{heading}</h1>
            <p className="subtitle">{subtitle}</p>
          </div>
          <button type="button" className="primary capture-button" onClick={() => setCaptureOpen(true)}>
            Capture
            <kbd>⌘N</kbd>
          </button>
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

        {route.view === "library" && (
          <LibraryView
            items={page?.items ?? []}
            hasMore={page?.hasMore ?? false}
            loading={loading}
            contentType={typeFilter}
            readingState={stateFilter}
            onType={setTypeFilter}
            onState={setStateFilter}
            onLoadMore={loadMore}
            onOpen={openItem}
            onSelect={setSelectedId}
            selectedId={selectedId}
            onCapture={() => setCaptureOpen(true)}
          />
        )}

        {route.view === "reader" && (
          <ReaderView
            reader={reader}
            loading={loading}
            onBack={back}
            onRetry={retry}
            onLoadMore={loadMore}
            retrying={retrying}
          />
        )}
      </main>

      <DetailPanel item={selected} onOpen={openItem} onRetry={retry} retrying={retrying} />

      {captureOpen && <CaptureDialog onClose={() => setCaptureOpen(false)} onCaptured={onCaptured} />}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
