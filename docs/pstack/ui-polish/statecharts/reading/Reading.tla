---- MODULE Reading ----
\* ReadingControls.tsx + App.tsx readingAction at 88ca9e2: every control disabled while busy;
\* Finish read/skimmed render only when not finished, Reopen only when finished, so the pressed
\* button unmounts on success and focus falls to body.
EXTENDS Naturals
VARIABLES state, busy, inflight, focus
vars == <<state, busy, inflight, focus>>
Init == state = "unread" /\ busy = FALSE /\ inflight = 0 /\ focus = "controls"
YouProgress == state # "finished" /\ ~busy /\ busy' = TRUE /\ inflight' = inflight + 1 /\ state' = "reading" /\ UNCHANGED focus
YouFinish == state # "finished" /\ ~busy /\ busy' = TRUE /\ inflight' = inflight + 1 /\ state' = "finished" /\ focus' = "pressed-gone"
YouReopen == state = "finished" /\ ~busy /\ busy' = TRUE /\ inflight' = inflight + 1 /\ state' = "reading" /\ focus' = "pressed-gone"
CallReturns == busy /\ busy' = FALSE /\ inflight' = inflight - 1 /\ UNCHANGED <<state, focus>>
YouRefocus == ~busy /\ focus = "pressed-gone" /\ UNCHANGED vars
Next == YouProgress \/ YouFinish \/ YouReopen \/ CallReturns \/ YouRefocus
OneReadingCallAtATime == inflight <= 1
FocusStaysInControls == focus = "controls"
CONSTRAINT_ == TRUE
====
