# NSH mode experiments

This directory holds the decision record for the NSH 0.8.1 mode choice. Read `decision-table.md` first, then `../nsh-mode-arena/` for the architecture review.

## Reproduce

```sh
cd .scratch/nsh-migration/mode-probes/mixed
nsh check
nsh build
nsh test
nsh test --target macos
nsh package --target macos

cd ../rust
./scripts/prepare-fixtures.sh
nsh check
nsh build
cargo test -- --nocapture
nsh test
nsh test App.test.tsx --target macos
nsh package --target macos
```

Measure fresh process starts with five alternating samples per mode:

```sh
python3 docs/pstack/nsh-migration/mode-experiments/scripts/mode_benchmark.py \
  --samples 5 \
  --out docs/pstack/nsh-migration/mode-experiments/raw/cold-launch.json
```

The benchmark uses packaged `.app` processes, fresh scratch data directories, and native Accessibility Tree readiness. Record `uptime` and do not compare timings while builds are active.

## Raw artifacts

- `mixed-headless.log`, `mixed-macos.log`, `mixed-cargo-test.log`
- `rust-headless.log`, `rust-macos.log`, `rust-cargo-test.log`
- `mixed-package.log`, `rust-package.log`
- `mixed-hot-update.json`, `rust-incremental-rebuild.json`
- `cold-launch.json`, `cold-launch-summary.json`
- `mixed-packaged-storage.png`, `rust-packaged-window.png`

The complete source and failure logs remain under `.scratch/nsh-migration/mode-probes`. They are throwaway probes, not production code.
