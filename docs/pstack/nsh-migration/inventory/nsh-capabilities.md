# NSH 0.8.1 capability matrix

## Evidence roots

The installed CLI is `nsh 0.8.1 (98b97b1)`. Rust evidence comes from the local 0.8.1 crates under `/Users/hwj/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f`. Generated project declarations do not exist yet, so every TSX API marked `PROBE` remains unverified until scaffolding creates `.nsh/types`.

The independent inventory ran in Rex handle `5f2e54`. The parent checked `process.spawn`, `virtual_list`, `TextView.parse_html`, and the standard module catalog in those sources.

| Capability | TSX only | TSX with Rust | Pure Rust |
|---|---|---|---|
| Three-pane native layout | Available, declarations probe | Available | Available |
| Recycled long lists | Available, declarations probe | Available | `virtual_list` in 0.8.1 |
| SQLite transaction and migration | No built-in module | Added Rust crate | Added Rust crate |
| HTML document parsing | `TextView` path needs probe | `TextView` or Rust crate | `TextView` or Rust crate |
| Article readability and normalization | No equivalent built-in | Added Rust implementation | Added Rust implementation |
| PDF extraction with pages | No built-in module | Added Rust crate | Added Rust crate |
| Pi and fx subprocess streaming | `process.spawn`, desktop only | TSX or Rust | `std::process` with async offload |
| Atomic file replacement | Rename exists, durability probe | Rust `std::fs` | Rust `std::fs` |
| Semantic theme and app controls | Available | Available | Available |
| Accessibility and native automation | Available | Available | Available |
| macOS packaging | Prebuilt host | Rust in host | Rust runner |
| Tests and screenshots | `nsh test`, declarations probe | Cargo and TSX tests | Cargo and TSX driver tests |

## Eliminated and narrowed options

Pure TSX has no built-in SQLite or PDF extraction path in the 0.8.1 standard module catalog. Using an external storage or parser sidecar would violate the final runtime constraint and move domain truth outside one owner. Pure TSX is therefore excluded for the complete product without a full prototype. Its UI and subprocess APIs remain useful in mixed mode.

`TextView.parse_html` parses an HTML document. It does not prove article extraction equivalent to `go-readability`. Readability, sanitization, quality gates, and block formation still need same-fixture probes.

Rust `list` in the bundled guide does not match the 0.8.1 crate. The source exports `virtual_list`. All implementation must follow the resolved crate and generated declarations, not guide examples.

TSX `process.spawn` supports stdout, stderr, stdin, line mode, and termination. Its child environment is filtered by capabilities. Exact declarations and Pi/fx protocol behavior need a live probe.

## Required probes

1. Generate TSX, mixed, and Rust fixtures with CLI 0.8.1. Inspect `.nsh/types` and `cargo metadata` before writing APIs.
2. Run the same native three-pane and 1,000-row list fixture in mixed and pure Rust. Measure updates, scrolling, memory, and feedback time.
3. Open the real schema with `rusqlite` or an equivalent crate. Prove migration, rollback, guarded writes, bounded reads, and restart recovery.
4. Extract the same HTML and PDF fixtures. Compare normalized text, hashes, blocks, page locators, failures, and runtime with the legacy output.
5. Run the same Pi and fx fixtures through streaming, cancel, failure, and settlement. Protocol fakes can select the transport design, but only real runs can accept it.
6. Package both remaining candidates for macOS. Compare cold launch, memory, bundle contents, size, and absence of legacy runtimes.
7. Capture light and dark screenshots and native accessibility data at the same window sizes.

A candidate can be rejected early only when source evidence rules it out. Every other choice must use the same fixtures and measurement method.
