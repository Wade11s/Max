import { Icon as SvgIcon } from "nsh-icon";
import {
  ChartColumn,
  FileText,
  History,
  Inbox,
  Library,
  MailOpen,
  Search,
  Sun,
  Tag,
} from "nsh-icon-lucide";

export type NavIconName =
  | "today"
  | "inbox"
  | "timeline"
  | "library"
  | "notes"
  | "tag"
  | "unread"
  | "review"
  | "search";

const ICONS: Record<NavIconName, string> = {
  today: Sun,
  inbox: Inbox,
  timeline: History,
  library: Library,
  notes: FileText,
  tag: Tag,
  unread: MailOpen,
  review: ChartColumn,
  search: Search,
};

export function Icon(props: { name: NavIconName; selected?: boolean }) {
  const size = props.name === "search" ? 13 : 14;
  return (
    <SvgIcon
      icon={ICONS[props.name]}
      size={size}
      class={props.selected ? "text-primary-ink" : "text-ink-muted"}
    />
  );
}
