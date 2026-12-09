export const title = "Archive and Undo toast as built (88ca9e2)";
export const state = (v) => {
  const s = v.server === "archived" ? "Archived" : "In library";
  const p = v.pending.length ? ", call in flight" : "";
  const t = v.toast === "undo" ? ", Undo shown" : "";
  return s + p + t;
};
export const step = (action, from, to) => ({ YouArchive: "you press Archive", YouUndo: "you press Undo", Arrive: to.server === "archived" ? "the archive call lands" : "the unarchive call lands", ToastTimesOut: "the toast times out", Done: null, Idle: null }[action] ?? action);
