export const title = "Reading controls and finish as built (88ca9e2)";
export const state = (v) => (v.state === "finished" ? "Finished" : v.state === "reading" ? "Reading" : "Unread") + (v.busy ? ", saving" : "") + (v.focus === "pressed-gone" ? ", focus lost" : "");
export const step = (a) => ({ YouProgress: "you set progress", YouFinish: "you press Finish", YouReopen: "you press Reopen", CallReturns: "the save returns", YouRefocus: null }[a] ?? a);
