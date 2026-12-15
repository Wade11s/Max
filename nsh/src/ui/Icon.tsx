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

/** One size for the whole navigation lane, 14pt on the compact desktop scale.
 * `size` and `label` exist so a standalone or icon-only control never has to
 * bypass `ui` to get its scale or its accessible name. */
export function Icon(props: {
  name: NavIconName;
  selected?: boolean;
  size?: number;
  label?: string;
}) {
  return (
    <SvgIcon
      icon={ICONS[props.name]}
      size={props.size ?? 14}
      label={props.label}
      class={props.selected ? "text-primary-ink" : "text-ink-muted"}
    />
  );
}
