# Statecharts at 88ca9e2

Each flow is a TLA+ model of the code as built, checked by TLC through `pstack-statechart` (`scripts/statechart SPEC.tla --config SPEC.cfg --view view.mjs --out out`). The specs, views, Mermaid charts (`chart.mmd`), TLC reports (`report.md`) and raw TLC output (`tlc.out`) are in `statecharts/<flow>/`. To rerun one, copy its folder outside the repo and run the command above.

The invariants are rules a user should be able to rely on. A rule that breaks is a defect in the code as built, and the report gives the shortest path to it.

| Flow | States / steps | Rules that hold | Rules that break |
| --- | --- | --- | --- |
| Capture | 17 / 32 | OneSubmitInFlight, FailureKeepsURL, NoDeadlock | FocusReturnsToTrigger |
| Agent Summary and Chat (`AgentFull`) | 213 / 437 | ComposingEnterNeverSends, NoDoubleSubmit, NoDeadlock | QuestionKeptOnRejectedSubmit, FailedChatCanBeRetried, OneCancelPerTask |
| Reading controls and finish | 7 / 12 | OneReadingCallAtATime, NoDeadlock | FocusStaysInControls |
| Archive and Undo toast | 10 / 15 | NoDeadlock | UndoWins, FocusReturnsAfterUndo |
| Tag merge, undo and delete | 33 / 71 | OneTagCallAtATime, DeleteNeedsConfirm, NoDeadlock | FocusReturnsToTrigger |

The Agent model covers every state the brief names: disclosure not confirmed, idle, typing (including IME composition), submitting, first result arrived, done, done with partial coverage, failed, cancelled, and interrupted by restart. `ComposingEnterNeverSends` holds today only because the textarea has no key handler at all. Enter inserts a newline and never sends. The new input must keep this rule once Enter sends.

## Unhandled or inconsistent transitions

All are class A: they fix logic without changing what a user can do.

| # | Defect | Shortest path | Source |
| --- | --- | --- | --- |
| S1 | A rejected Chat submit clears the typed question. `agentAction` catches the error and does not rethrow, so the form's `setQuestion("")` runs anyway. | type, Ask, submit fails | `frontend/src/App.tsx:399` (agentAction), `:436` (askAgentQuestion); `frontend/src/components/AgentPanel.tsx:335-343` |
| S2 | A failed or interrupted Chat leaves no question to retry. The input was cleared on submit, and no retry control exists. | type, Ask, queued, Agent fails | `AgentPanel.tsx:343`; failed task row has no action |
| S3 | Cancel can be pressed twice for one task. The Cancel button has no `disabled` prop. | Ask, queued, Cancel, Cancel | `AgentPanel.tsx:203-204` |
| S4 | Undo can lose to the archive call it undoes. The toast is shown in the same tick as `archive(true)` is sent, and Undo sends `archive(false)` without waiting. The two calls can land in either order. | Archive, Undo, unarchive lands, archive lands | `App.tsx:863-876`, `:1380` |
| S5 | Undo drops focus. The toast unmounts with focus on its Undo button, and nothing moves focus back. | Archive, Undo | `App.tsx:1377-1385` |
| S6 | Closing Capture without capturing drops focus to the app shell, not the trigger. | open, Escape | `App.tsx:1373`; `CaptureDialog.tsx:75,80` |
| S7 | Closing the Tag manager drops focus to the app shell. | open, Escape | `App.tsx:1362`; `TagManager.tsx:54` |
| S8 | Finish and Reopen unmount the pressed button, so focus falls to `body`. | Finish | `frontend/src/components/ReadingControls.tsx:83,105` |

S6 and S7 match the live measurement in `interaction-inventory.md` (`focusAfterClose` on both dialogs).

## Checked and correct

- Capture: one submit in flight, the URL kept after a failure, Escape ignored while capturing.
- Tags: one tag call at a time (the shared `busy` flag), and delete needs a second confirming click.
- Reading: one save at a time.
- Agent: no double submit while a task is active.
