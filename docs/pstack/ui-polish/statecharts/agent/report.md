# AgentFull

TLC reached 213 states and 437 steps. The chart draws 13 states and 31 arrows.
The chart does not draw 111 steps that stay in one chart state.
The view hides 132 steps, so the chart does not draw them.

## QuestionKeptOnRejectedSubmit breaks
The shortest path has 5 steps:
0. Disclosure not confirmed
1. you confirm the disclosure: Idle
2. you start typing pinyin: Composing (IME)
3. you press Enter to pick a candidate: Question typed
4. you press Ask: Submitting
5. the submit fails: Idle

## FailedChatCanBeRetried breaks
The shortest path has 6 steps:
0. Disclosure not confirmed
1. you confirm the disclosure: Idle
2. you start typing pinyin: Composing (IME)
3. you press Enter to pick a candidate: Question typed
4. you press Ask: Submitting
5. the task is queued: Running, waiting
6. the Agent fails: Failed

## OneCancelPerTask breaks
The shortest path has 7 steps:
0. Disclosure not confirmed
1. you confirm the disclosure: Idle
2. you start typing pinyin: Composing (IME)
3. you press Enter to pick a candidate: Question typed
4. you press Ask: Submitting
5. the task is queued: Running, waiting
6. you press Cancel: Running, cancel sent
7. you press Cancel: Running, cancel sent

## Rules that hold
ComposingEnterNeverSends, NoDoubleSubmit, NoDeadlock
