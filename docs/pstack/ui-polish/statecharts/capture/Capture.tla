---- MODULE Capture ----
\* CaptureDialog.tsx at 88ca9e2: showModal + focus URL on mount; submit guarded by busy;
\* onCancel (Escape) and backdrop click ignored while busy; close button disabled while busy.
\* App.tsx: Cmd-N sets captureOpen; onCaptured closes, navigates to Inbox, toasts. Nothing restores focus.
EXTENDS Naturals
VARIABLES dlg, url, err, submits, focus, inflight
vars == <<dlg, url, err, submits, focus, inflight>>
Init == dlg = "closed" /\ url = "empty" /\ err = FALSE /\ submits = 0 /\ focus = "trigger" /\ inflight = 0
YouOpen == dlg = "closed" /\ dlg' = "open" /\ focus' = "url" /\ err' = FALSE /\ url' = "empty" /\ submits' = 0 /\ UNCHANGED inflight
YouType == dlg = "open" /\ url' = "typed" /\ UNCHANGED <<dlg, err, submits, focus, inflight>>
YouSubmit == dlg = "open" /\ url = "typed" /\ dlg' = "busy" /\ submits' = submits + 1 /\ inflight' = inflight + 1 /\ err' = FALSE /\ UNCHANGED <<url, focus>>
YouSubmitEmpty == dlg = "open" /\ url = "empty" /\ err' = TRUE /\ UNCHANGED <<dlg, url, submits, focus, inflight>>
YouEscapeWhileBusy == dlg = "busy" /\ UNCHANGED vars
CaptureSucceeds == dlg = "busy" /\ dlg' = "closed" /\ focus' = "inbox" /\ inflight' = inflight - 1 /\ UNCHANGED <<url, err, submits>>
CaptureFails == dlg = "busy" /\ dlg' = "open" /\ err' = TRUE /\ inflight' = inflight - 1 /\ UNCHANGED <<url, submits, focus>>
YouCancel == dlg = "open" /\ dlg' = "closed" /\ focus' = "shell" /\ UNCHANGED <<url, err, submits, inflight>>
Next == YouOpen \/ YouType \/ YouSubmit \/ YouSubmitEmpty \/ YouEscapeWhileBusy \/ CaptureSucceeds \/ CaptureFails \/ YouCancel
OneSubmitInFlight == inflight <= 1
FailureKeepsURL == (dlg = "open" /\ err /\ submits > 0) => url = "typed"
FocusReturnsToTrigger == (dlg = "closed" /\ focus # "inbox") => focus = "trigger"
CONSTRAINT_ == submits <= 2
====
