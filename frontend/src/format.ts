import type { Item } from "./mygo";

export const CONTENT_TYPES = [
  { value: "", label: "Auto" },
  { value: "blog", label: "Blog" },
  { value: "x_post", label: "X Post" },
  { value: "tech_report", label: "Tech Report" },
  { value: "paper", label: "Paper" },
] as const;

export function typeLabel(type: string): string {
  switch (type) {
    case "x_post":
      return "X Post";
    case "tech_report":
      return "Tech Report";
    case "paper":
      return "Paper";
    case "blog":
      return "Blog";
    default:
      return "Item";
  }
}

export function readingStateLabel(state: string): string {
  switch (state) {
    case "reading":
      return "Reading";
    case "finished":
      return "Finished";
    case "unread":
      return "Unread";
    default:
      return "Unknown";
  }
}

export function extractionLabel(item: Pick<Item, "extractionState" | "failureCode">): string {
  if (item.extractionState === "pending") {
    return "Extracting";
  }
  if (item.extractionState === "failed") {
    return item.failureCode === "restricted" ? "Restricted" : "Extraction failed";
  }
  if (item.extractionState === "succeeded") {
    return "Ready";
  }
  return "No version";
}

export function readingTime(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 1) {
    return "Reading time pending";
  }
  return `${Math.round(minutes)} min read`;
}

export function hostLabel(item: Pick<Item, "source" | "canonicalUrl">): string {
  if (item.canonicalUrl.startsWith("file://")) {
    return "Local PDF";
  }
  if (item.source) {
    return item.source;
  }
  try {
    return new URL(item.canonicalUrl).hostname.replace(/^www\./, "");
  } catch {
    return "Unknown source";
  }
}

export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) {
    return "Unknown date";
  }
  const days = Math.floor((startOfDay(now).getTime() - startOfDay(then).getTime()) / 86_400_000);
  if (days <= 0) {
    return "Today";
  }
  if (days === 1) {
    return "Yesterday";
  }
  if (days < 7) {
    return `${days} days ago`;
  }
  return then.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function startsWithFileURL(item: Pick<Item, "canonicalUrl">): boolean {
  return item.canonicalUrl.startsWith("file://");
}

export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const cleaned = raw.replace(/^Error:\s*/, "");
  const parts = cleaned.split(": ");
  const last = parts[parts.length - 1] ?? cleaned;
  return last.charAt(0).toUpperCase() + last.slice(1);
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}
