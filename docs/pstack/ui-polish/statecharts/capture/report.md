# Capture

TLC reached 17 states and 32 steps. The chart draws 7 states and 12 arrows.
The chart does not draw 8 steps that stay in one chart state.

## FocusReturnsToTrigger breaks
The shortest path has 2 steps:
0. Closed
1. you press Capture or Cmd-N: Open, empty
2. you press Escape or Close: Closed, focus lost

## Rules that hold
OneSubmitInFlight, FailureKeepsURL, NoDeadlock
