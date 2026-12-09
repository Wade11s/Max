# Motion premise retest

Premise from the previous round (`docs/pstack/ui-redesign-arena/candidate-rationale.md`): WebKit pauses the animation clock in an occluded window, so list selection and panel motion were removed.

Test: `python3 tools/ui-audit/motion.py --run-dir <run>` on a corpus-acceptance run at 45b19c4 (app sha `3e06746c`). Raw output: `motion/motion.json`. Two probes per condition: a 100ms selection transition injected on `.nav-item` and list rows for the measurement only, and the existing Capture dialog `sheet-in` / `fade-in`. Every rAF frame and `document.getAnimations()` were sampled, and the state was polled from Python for 1.2s.

| Condition | Probe | rAF frames in 1s | Frame median / max | At 1.2s |
| --- | --- | --- | --- | --- |
| front, visible | selection | 60 | 17 / 19 ms | finished, no running animations |
| front, visible | dialog | 61 | 17 / 22 ms | finished |
| hidden (occluded) | selection | 0 | n/a | 6 transitions `running`, currentTime 0 |
| hidden (occluded) | dialog | 0 | n/a | `sheet-in`, `fade-in` `running`, currentTime 0 |
| front, visible (repeat) | selection | 60 | 17 / 18 ms | finished |
| front, visible (repeat) | dialog | 60 | 17 / 23 ms | finished |

Conclusion (measured): the clock pauses only when the window is occluded. A window the user is looking at runs motion at the display rate and completes it. The premise does not hold for users. It held only for screenshots taken from an occluded window.

Action: restore selection and panel motion, and fix the screenshot method instead. Before every capture, bring the app window to the front and wait until `document.getAnimations()` has no finite animation still running. Do not capture a window that is not frontmost.

The hidden condition also shows what a backgrounded window leaves behind: transitions stay at their start value until the window is shown again, then run. That is acceptable, because nobody sees the window in between.
