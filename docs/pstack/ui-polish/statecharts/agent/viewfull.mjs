export const title = "Agent Summary and Chat as built (88ca9e2)";
export const state = (v) => {
  if (!v.ack) return "Disclosure not confirmed";
  if (v.call === "submit") return "Submitting";
  if (v.task === "active") return v.call === "cancel" ? "Running, cancel sent" : v.firstText ? "First text arrived" : "Running, waiting";
  if (v.task === "succeeded") return v.partial ? "Done, partial coverage" : "Done";
  if (v.task === "failed") return "Failed";
  if (v.task === "cancelled") return "Cancelled";
  if (v.task === "interrupted") return "Interrupted by restart";
  if (v.input === "composing") return "Composing (IME)";
  return v.input === "typed" ? "Question typed" : "Idle";
};
const L = { YouEnable: "you confirm the disclosure", YouStartComposing: "you start typing pinyin", YouPressEnterComposing: "you press Enter to pick a candidate", YouAsk: "you press Ask", SubmitAccepted: "the task is queued", SubmitRejected: "the submit fails", FirstResult: "the first text arrives", Fails: "the Agent fails", YouCancel: "you press Cancel", CancelReturns: "the cancel returns", AppRestarts: "the app restarts" };
export const step = (action, from, to) => {
  if (action === "Done") return null;
  if (action === "Succeeds") return to.partial ? "a partial answer arrives" : "the answer arrives";
  return L[action] ?? action;
};
