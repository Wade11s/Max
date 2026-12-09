---- MODULE AgentFull ----
\* Agent Summary and Chat as built at 88ca9e2, covering every state the brief names.
\* AgentPanel.tsx: textarea has no onKeyDown (Enter inserts a newline, no IME handling);
\* Ask disabled while working or active; Cancel has no disabled prop; form clears question after onChat.
\* App.tsx: agentAction swallows errors; polling every 1200ms while active; restart marks running failed/interrupted.
EXTENDS Naturals

VARIABLES ack, input, working, call, task, firstText, partial, cancels, sentByEnterWhileComposing, lost
vars == <<ack, input, working, call, task, firstText, partial, cancels, sentByEnterWhileComposing, lost>>

Init == /\ ack = FALSE /\ input = "empty" /\ working = FALSE /\ call = "idle" /\ task = "none"
        /\ firstText = FALSE /\ partial = FALSE /\ cancels = 0
        /\ sentByEnterWhileComposing = FALSE /\ lost = FALSE

U(v) == UNCHANGED v

YouEnable == ~ack /\ ack' = TRUE /\ U(<<input, working, call, task, firstText, partial, cancels, sentByEnterWhileComposing, lost>>)
YouStartComposing == ack /\ input = "empty" /\ task # "active" /\ call = "idle" /\ input' = "composing"
    /\ U(<<ack, working, call, task, firstText, partial, cancels, sentByEnterWhileComposing, lost>>)
\* Enter during composition confirms the candidate. With no key handler it never sends.
YouPressEnterComposing == input = "composing" /\ input' = "typed"
    /\ U(<<ack, working, call, task, firstText, partial, cancels, sentByEnterWhileComposing, lost>>)
YouAsk == ack /\ input = "typed" /\ ~working /\ task # "active" /\ working' = TRUE /\ call' = "submit"
    /\ U(<<ack, input, task, firstText, partial, cancels, sentByEnterWhileComposing, lost>>)
SubmitAccepted == call = "submit" /\ call' = "idle" /\ working' = FALSE /\ task' = "active" /\ input' = "empty"
    /\ firstText' = FALSE /\ partial' = FALSE /\ cancels' = 0 /\ U(<<ack, sentByEnterWhileComposing, lost>>)
SubmitRejected == call = "submit" /\ call' = "idle" /\ working' = FALSE /\ input' = "empty" /\ lost' = TRUE
    /\ U(<<ack, task, firstText, partial, cancels, sentByEnterWhileComposing>>)
FirstResult == task = "active" /\ ~firstText /\ firstText' = TRUE
    /\ U(<<ack, input, working, call, task, partial, cancels, sentByEnterWhileComposing, lost>>)
Succeeds == task = "active" /\ firstText /\ task' = "succeeded" /\ partial' \in BOOLEAN
    /\ U(<<ack, input, working, call, firstText, cancels, sentByEnterWhileComposing, lost>>)
Fails == task = "active" /\ task' = "failed"
    /\ U(<<ack, input, working, call, firstText, partial, cancels, sentByEnterWhileComposing, lost>>)
YouCancel == task = "active" /\ cancels < 2 /\ cancels' = cancels + 1 /\ working' = TRUE /\ call' = "cancel"
    /\ U(<<ack, input, task, firstText, partial, sentByEnterWhileComposing, lost>>)
CancelReturns == call = "cancel" /\ call' = "idle" /\ working' = FALSE
    /\ task' = (IF task = "active" THEN "cancelled" ELSE task)
    /\ U(<<ack, input, firstText, partial, cancels, sentByEnterWhileComposing, lost>>)
AppRestarts == task = "active" /\ task' = "interrupted" /\ working' = FALSE /\ call' = "idle"
    /\ U(<<ack, input, firstText, partial, cancels, sentByEnterWhileComposing, lost>>)
Done == task \in {"succeeded", "failed", "cancelled", "interrupted"} /\ call = "idle" /\ U(vars)

Next == YouEnable \/ YouStartComposing \/ YouPressEnterComposing \/ YouAsk \/ SubmitAccepted
        \/ SubmitRejected \/ FirstResult \/ Succeeds \/ Fails \/ YouCancel \/ CancelReturns
        \/ AppRestarts \/ Done

QuestionKeptOnRejectedSubmit == ~lost
OneCancelPerTask == cancels <= 1
FailedChatCanBeRetried == (task \in {"failed", "interrupted"} /\ call = "idle") => input = "typed"
ComposingEnterNeverSends == ~sentByEnterWhileComposing
NoDoubleSubmit == ~(call = "submit" /\ task = "active")
====
