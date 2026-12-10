# Slice 2 bridge contract

> Status: superseded by the pure TypeScript implementation. Reading state, Today, Timeline and Insights now run in `nsh/src/core`; this contract is kept as history.

Slice 2 adds reading state, Today, Timeline and Insights to `reader-core`. Durable transitions and projections remain in Rust. TSX sends commands and reads bounded snapshots.

## Calls

```ts
ReaderCore.readingCommand(input: ReadingCommandInput): Promise<ReaderSnapshot>
ReaderCore.todaySnapshot(): Promise<TodaySnapshot>
ReaderCore.moveTodayItem(itemId: string, delta: -1 | 1): Promise<TodaySnapshot>
ReaderCore.hideTodayItem(itemId: string): Promise<TodaySnapshot>
ReaderCore.unhideTodayItem(itemId: string): Promise<TodaySnapshot>
ReaderCore.timelineSnapshot(mode: "acquisition" | "completion", weeks?: number, cursor?: string): Promise<TimelineSnapshot>
ReaderCore.insightsSnapshot(): Promise<InsightsSnapshot>
```

`readingCommand` always writes the content update and its `reading_events` snapshot in one immediate transaction. The guarded update uses the previous `updated_at_ms` and `reading_state`. Invalid transitions roll back both writes.

## DTOs

```ts
type ReadingAction = "open" | "progress" | "finish" | "reopen" | "archive" | "shortlist" | "plan" | "triage"

type ReadingCommandInput = {
  itemId: string
  action: ReadingAction
  progressBps?: number
  completionKind?: "read" | "skimmed"
  plannedForMs?: number | null
  archived?: boolean
  shortlisted?: boolean
}

type TodayEntry = {
  item: ItemSummary
  source: string
  reason: string
  recommendationId: string | null
}

type TodaySnapshot = {
  entries: TodayEntry[]
  hidden: TodayEntry[]
  recommendations: TodayEntry[]
  totalMinutes: number
  staleDays: number
}

type TimelineDay = {
  dayMs: number
  saved: number
  remaining: number
  entries: ItemSummary[]
}

type TimelineWeek = {
  startMs: number
  saved: number
  remaining: number
  days: TimelineDay[]
}

type TimelineSnapshot = {
  mode: "acquisition" | "completion"
  fromMs: number
  toMs: number
  weeks: TimelineWeek[]
  history: { item: ItemSummary; completion: string; atMs: number }[]
  nextCursor: string | null
}

type InsightWeek = {
  startMs: number
  saved: number
  read: number
  skimmed: number
}

type InsightsSnapshot = {
  nowMs: number
  weeks: InsightWeek[]
  ages: number[]
}
```

`ItemSummary` may additionally expose `readingState`, `completionKind`, `progressBps`, `acquiredAtMs`, `lastOpenedAtMs`, `completedAtMs`, `archivedAtMs`, `shortlistedAtMs`, `plannedForMs` and `normalizedSize`. These are optional at the bridge to keep slice-1 fixtures source-compatible.

Today places manual overrides first, preserves hidden positions, then appends automatic Continue Reading and Shortlist candidates. Hidden items never count toward minutes. Moves skip hidden slots. Today reads all candidates through bounded cursors, not a single truncated page.

Timeline uses Monday-start weeks and at most 26 weeks. Acquisition returns zero-filled week/day groups and every attached item. Completion returns at most 100 history rows and a cursor. Insights returns 12 weekly flow rows and five unread-age buckets. Reopen and a later second finish appear twice in completion history.
