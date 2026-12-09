export const title = "Tag merge, undo and delete as built (88ca9e2)";
export const state = (v) => v.mgr === "closed" ? (v.focus === "shell" ? "Closed, focus lost" : "Closed") : v.busy ? "Working" : v.deleteArmed ? "Delete armed" : "Open";
export const step = (a) => ({ YouOpen: "you press Manage tags", YouMerge: "you merge two tags", YouUndo: "you undo the merge", YouArmDelete: "you press Delete", YouConfirmDelete: "you confirm Delete", CallReturns: "the call returns", YouClose: "you press Escape or Close", Done: null }[a] ?? a);
