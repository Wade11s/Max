# Reduced-motion audit

The app has two motion sources.

- `Button` (`nsh/src/ui/Button.tsx`) declares a 100 ms ease-out color transition and `motion-reduce:transition-none`.
- `Dialog` (`nsh/src/ui/Dialog.tsx`) previously hardcoded `animation="fade"`, which faded even when reduced motion was enabled. It now passes `animation={reduceMotion() ? "none" : "fade"}`.

The app does not add keyframes, parallax, marquee, or looping animation.

## Rerunnable check

```sh
python3 tools/verify/motion_audit.py
```

The script runs two checks on the real macOS host for both `reducedMotion: false` and `reducedMotion: true`.

1. Mount-batch trace (`nsh test .macos/App.motion.macos.test.tsx --target macos --trace`): verifies Button transition declarations and Dialog `ModalConfig` animation.
2. PID-isolated ScreenCaptureKit capture (`tools/verify/window_frames.swift`): records 60 fps frames strictly from the launched `nsh-macos-host` process cropped to the centered 420 by 220 pt Dialog area in memory before any PNG touches disk, with fail-closed baseline visibility and overshoot checks.

## Measured result

Run: `.scratch/nsh-migration/runs/motion-audit/20261214T171200Z` (saved to `docs/pstack/nsh-migration/evidence/motion/`).

- Normal motion: 17 Button styles emit `transition: Some(Transition { duration: 100.0 })`, Capture Dialog emits `ModalConfig { animation: Fade }`, and the Dialog renders 4 distinct intermediate fade frames (`progress` 0.5760, 0.7943, 0.8706, 0.9275 before settling at 0.9986).
- Reduced motion: 0 styles emit any `transition`, Capture Dialog emits `ModalConfig { animation: None }`, and the Dialog renders 0 intermediate frames (jumps from 0.0000 on frame 72 directly to 0.9953 on frame 73).

Evidence files: `evidence/motion/results.json`, `evidence/motion/normal-contact.jpg`, `evidence/motion/reduced-contact.jpg`.
