---- MODULE Tags ----
\* TagManager.tsx + App.tsx at 88ca9e2: every action goes through run(), which sets the shared busy flag;
\* Merge, Undo, Delete and Confirm buttons are disabled while busy. Delete needs a second click (confirmDelete).
\* The manager renders with open (non-modal); Escape calls onClose; nothing restores focus.
EXTENDS Naturals
VARIABLES mgr, busy, merged, undone, deleteArmed, deleted, inflight, focus
vars == <<mgr, busy, merged, undone, deleteArmed, deleted, inflight, focus>>
Init == mgr = "closed" /\ busy = FALSE /\ merged = FALSE /\ undone = FALSE /\ deleteArmed = FALSE /\ deleted = FALSE /\ inflight = 0 /\ focus = "trigger"
YouOpen == mgr = "closed" /\ mgr' = "open" /\ focus' = "name" /\ UNCHANGED <<busy, merged, undone, deleteArmed, deleted, inflight>>
YouMerge == mgr = "open" /\ ~busy /\ ~merged /\ busy' = TRUE /\ inflight' = inflight + 1 /\ merged' = TRUE /\ UNCHANGED <<mgr, undone, deleteArmed, deleted, focus>>
YouUndo == mgr = "open" /\ ~busy /\ merged /\ ~undone /\ busy' = TRUE /\ inflight' = inflight + 1 /\ undone' = TRUE /\ UNCHANGED <<mgr, merged, deleteArmed, deleted, focus>>
YouArmDelete == mgr = "open" /\ ~busy /\ ~deleted /\ deleteArmed' = TRUE /\ UNCHANGED <<mgr, busy, merged, undone, deleted, inflight, focus>>
YouConfirmDelete == mgr = "open" /\ ~busy /\ deleteArmed /\ busy' = TRUE /\ inflight' = inflight + 1 /\ deleted' = TRUE /\ deleteArmed' = FALSE /\ UNCHANGED <<mgr, merged, undone, focus>>
CallReturns == busy /\ busy' = FALSE /\ inflight' = inflight - 1 /\ UNCHANGED <<mgr, merged, undone, deleteArmed, deleted, focus>>
YouClose == mgr = "open" /\ mgr' = "closed" /\ focus' = "shell" /\ UNCHANGED <<busy, merged, undone, deleteArmed, deleted, inflight>>
Done == mgr = "closed" /\ ~busy /\ focus = "shell" /\ UNCHANGED vars
Next == YouOpen \/ YouMerge \/ YouUndo \/ YouArmDelete \/ YouConfirmDelete \/ CallReturns \/ YouClose \/ Done
OneTagCallAtATime == inflight <= 1
DeleteNeedsConfirm == deleted => ~deleteArmed
FocusReturnsToTrigger == mgr = "closed" => focus = "trigger"
====
