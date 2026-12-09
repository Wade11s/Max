# ArchiveUndo

TLC reached 10 states and 15 steps. The chart draws 4 states and 7 arrows.
The chart does not draw 3 steps that stay in one chart state.

## FocusReturnsAfterUndo breaks
The shortest path has 2 steps:
0. In library
1. you press Archive: In library, Undo shown
2. you press Undo: In library

## UndoWins breaks
The shortest path has 4 steps:
0. In library
1. you press Archive: In library, Undo shown
2. you press Undo: In library
3. the unarchive call lands: In library
4. the archive call lands: Archived

## Rules that hold
NoDeadlock
