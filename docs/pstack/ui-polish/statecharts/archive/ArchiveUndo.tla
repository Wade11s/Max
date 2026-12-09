---- MODULE ArchiveUndo ----
\* App.tsx archiveSelected: readingAction(archive true) and setToast(undo) in the same tick.
\* The toast Undo button has no disabled prop, so Undo can run while archive(true) is in flight.
\* Calls run in parallel; the server applies them in arrival order. Toast auto-hides after 6000ms.
EXTENDS Naturals, Sequences

VARIABLES server, pending, toast, intent, focusOnTrigger
vars == <<server, pending, toast, intent, focusOnTrigger>>

Init == server = "active" /\ pending = <<>> /\ toast = "none" /\ intent = "active" /\ focusOnTrigger = TRUE

YouArchive == server = "active" /\ pending = <<>> /\ toast = "none"
    /\ pending' = <<"archive">> /\ toast' = "undo" /\ intent' = "archived" /\ focusOnTrigger' = TRUE
    /\ UNCHANGED server
YouUndo == toast = "undo" /\ pending' = pending \o <<"unarchive">> /\ toast' = "none" /\ intent' = "active"
    \* the toast unmounts with focus inside it; nothing moves focus back to the list
    /\ focusOnTrigger' = FALSE /\ UNCHANGED server
\* Requests arrive in any order (two independent IPC calls).
Arrive == pending # <<>> /\ \E i \in 1..Len(pending) :
    /\ server' = IF pending[i] = "archive" THEN "archived" ELSE "active"
    /\ pending' = [j \in 1..(Len(pending) - 1) |-> IF j < i THEN pending[j] ELSE pending[j + 1]]
    /\ UNCHANGED <<toast, intent, focusOnTrigger>>
ToastTimesOut == toast = "undo" /\ toast' = "none" /\ UNCHANGED <<server, pending, intent, focusOnTrigger>>
Done == pending = <<>> /\ toast = "none" /\ server # "active" /\ UNCHANGED vars
Idle == pending = <<>> /\ toast = "none" /\ server = "active" /\ intent = "active" /\ ~focusOnTrigger /\ UNCHANGED vars

Next == YouArchive \/ YouUndo \/ Arrive \/ ToastTimesOut \/ Done \/ Idle

UndoWins == (pending = <<>> /\ intent = "active") => server = "active"
FocusReturnsAfterUndo == focusOnTrigger
====
