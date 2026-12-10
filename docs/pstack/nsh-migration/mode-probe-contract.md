# NSH mode probe contract

> Status: superseded. The operator selected pure TSX after these probes; this contract is kept as history.

## Decision

Choose TSX with Rust or pure Rust for the complete migration. Pure TSX is excluded by the 0.8.1 storage and PDF capability evidence in `inventory/nsh-capabilities.md`.

Correctness and final runtime constraints are vetoes. A faster candidate does not win with failed extraction, transaction, streaming, accessibility, or packaging checks.

## Claims to test

- Both candidates can render the same three-pane layout and recycled 1,000-row list with identical visible state.
- Both candidates can open the legacy schema, run guarded transactions, and preserve exact block and citation data.
- Both candidates can run the same HTML and PDF extraction implementation with the same output.
- Both candidates can stream and cancel the same subprocess protocol without leaking tasks or writing a result after cancellation.
- Pure Rust may reduce startup time, memory, package size, and bridge traffic. TSX with Rust may shorten UI iteration and keep screen code smaller. Measure these claims instead of assuming them.

## Fixture parity

Use the same schema copy, HTML bytes, PDF bytes, 1,000 row titles, process frames, viewport sizes, theme tokens, build profile, and data directories. The Rust domain probe code should be shared where the mode boundary permits it. Do not tune one candidate with a different query, cache, or fixture.

## Measurement rules

Read `pstack-benchmark-checklist` before every measured comparison. Record `uptime`, core count, build profile, exact command, errors, and work completed. Use at least five alternating samples per candidate for timing. Report median and range. A difference smaller than the spread is inconclusive.

Measure a profile run separately from reported timing runs. Name the limiter from CPU, memory, I/O, or trace evidence. Check that the process emitted all expected frames, the query returned all expected rows, and the extraction produced all expected text before accepting its time.

Do not run candidate benchmarks while legacy journeys or Cargo builds are active. If unrelated machine load remains high, interleave candidates and mark the result inconclusive when the spread hides the difference.

## Probe artifacts

The throwaway apps live under `.scratch/nsh-migration/mode-probes`. Raw logs, screenshots, package contents, traces, and measurement JSON will be copied into `docs/pstack/nsh-migration/mode-experiments`. The production implementation must follow the Feature workflow, not copy unreviewed probe code wholesale.
