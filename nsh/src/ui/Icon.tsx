import { Image, token } from "nsh";
import today from "../../assets/icons/today.svg";
import inbox from "../../assets/icons/inbox.svg";
import timeline from "../../assets/icons/timeline.svg";
import library from "../../assets/icons/library.svg";
import notes from "../../assets/icons/notes.svg";
import tag from "../../assets/icons/tag.svg";
import unread from "../../assets/icons/unread.svg";
import review from "../../assets/icons/review.svg";
import search from "../../assets/icons/search.svg";

export type NavIconName = keyof typeof ICONS;

const ICONS = {
  today,
  inbox,
  timeline,
  library,
  notes,
  tag,
  unread,
  review,
  search,
};

export function Icon(props: { name: NavIconName; selected?: boolean }) {
  const size = props.name === "search" ? 13 : 14;
  return (
    <Image
      src={ICONS[props.name]}
      style={{
        width: size,
        height: size,
        tintColor: token(props.selected ? "primary-ink" : "ink-muted"),
      }}
    />
  );
}
