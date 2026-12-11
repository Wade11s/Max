# Motion inventory

The shipped UI has two motion sources.

- `Button` uses a 100 ms color transition. The class also carries
  `motion-reduce:transition-none`, so the system's reduce-motion setting
  removes it.
- Dialogs come from `nsh/base` and use the host's dialog transition. The app
  does not add keyframes, parallax, marquee or looping animation.

The real macOS visual suite opens Today with `reducedMotion: true`, navigates,
and screenshots the result. That proves navigation completes under the setting.
It does not measure per-frame suppression, so this document does not claim a
frame-level audit. No animation is load-bearing: every state change is visible
without motion.
