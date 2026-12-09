# NSH mode live-protocol evidence

Goal: complete the NSH mode decision with real Pi and fx protocol evidence for TSX with Rust and pure Rust. Smallest change: two throwaway live transport probes using the same prompt and target model. No production code changed. No commit made.

Target for every ok and cancel run: provider `magpie`, model `dgx-spark/Inkling-2-Mini`. Identical prompt in both harnesses:

> 你好，请用一句简短的中文回答：今天适合出门散步吗？只需回复一句话，不要使用任何工具。

Principle Prove It Works shaped this run. Every verdict below comes from a real Pi or fx child process, saved frames, and a parsed result. Principle Laziness Protocol kept each probe to one transport file set. Principle Boundary Discipline put the identity gate at the protocol boundary. A wrong identity stops the run before any prompt is sent.

## Per-mode verdict table

Each cell is one live child run. First result means prompt send to first text for Pi, and prompt send to first fx message chunk for fx. The fx definition includes a local skill-discovery warning chunk. See Findings.

| Candidate | Transport | Case | Verdict | First result ms | Duration ms | Identity evidence | Child exit |
|---|---|---|---|---|---|---|---|
| mixed | pi | ok | pass | 2422.9 | 3221.4 | get_state + assistant message_end both magpie/dgx-spark/Inkling-2-Mini, stopReason stop, settled aborted false | 0 |
| mixed | pi | cancel | cancelled | null | 338.1 | get_state match, assistant stopReason aborted, settledAborted true | 0 |
| mixed | pi | failclosed | failclosed | null | 283.2 | get_state reported wrong-probe model, promptSent false | 0 |
| mixed | fx | ok | pass | 46.5 | 5054.1 | session/new + both set_config_option replies magpie/dgx-spark/Inkling-2-Mini, stopReason end_turn | 0 |
| mixed | fx | cancel | cancelled | null | 71.7 | session/new config match, stopReason cancelled | 0 |
| mixed | fx | failclosed | failclosed | null | 27.7 | session/new config reported wrong-probe model, promptSent false | 0 |
| rust | pi | ok | pass | 2293.95 | 3004.23 | get_state + assistant message_end both magpie/dgx-spark/Inkling-2-Mini, stopReason stop, settled aborted false | 0 |
| rust | pi | cancel | cancelled | null | 367.66 | get_state match, assistant stopReason aborted, settledAborted true | 0 |
| rust | pi | failclosed | failclosed | null | 311.92 | get_state reported wrong-probe model, promptSent false | 0 |
| rust | fx | ok | pass | 49.06 | 3360.17 | session/new + both set_config_option replies magpie/dgx-spark/Inkling-2-Mini, stopReason end_turn | 0 |
| rust | fx | cancel | cancelled | null | 32.89 | session/new config match, stopReason cancelled | 0 |
| rust | fx | failclosed | failclosed | null | 3.77 | session/new config reported wrong-probe model, promptSent false | 0 |

Harness exit code was 0 for all 12 runs. Expected-verdict mapping: ok requires pass, cancel requires cancelled, failclosed requires failclosed. Cleanup evidence (`cleanup` in each result.json) shows stdin closed, child waited, clean exit observed, and the temporary work directory removed in all 12 runs. A redaction sweep over all saved frames, stderr, and results found no loopback provider URL, no raw sessionId, and no home-path leak outside the recorded binary path.

No fixed prose expectation was used. Output text differs per run and is recorded verbatim in each result.json. Pi ok answers were short Chinese sentences in both candidates. fx ok `outputText` starts with the skill-discovery warning chunk, so fx text is not directly comparable to Pi text (see Findings).

## Findings

- Both transports work live in both candidate idioms against the exact target model. **measured**
- Pi get_state and the assistant message_end both name provider and model, so Pi identity is verified twice. fx carries identity only in session configuration. The session/new gate plus both set_config_option replies carry the fx proof. **measured**
- Neither Pi nor fx rejects an unknown model at startup or session creation. Both echo the wrong-probe model back. Pi prints a stderr warning that the model was not found and proceeds with a custom model id. The identity gate before prompt send is the only fail-closed point, and both harnesses enforce it with no fallback. **measured**
- Pi cancel used the protocol abort after the prompt acknowledgement. Settlement arrived with aborted true and assistant stopReason aborted in both candidates. fx cancel used the session/cancel notification right after session/prompt. The prompt reply arrived with stopReason cancelled in both candidates. No cancel race occurred. **measured**
- fx first-result timing is not model latency. The first agent_message_chunk is a local skill-discovery warning at about 47 to 49 ms, before the model answer. Pi first-result timing is first text_delta after thinking, at about 2.3 to 2.4 s. These numbers measure different events. Do not compare them as speed. **measured, per Explain the Number**
- fx ok durations (5.05 s mixed, 3.36 s rust) and Pi ok durations (3.22 s mixed, 3.00 s rust) are single samples on a loaded machine. They support no mode ranking. **measured, n=1 per cell**
- Pi streams many message_update frames plus thinking content inside message_end content blocks. Text extraction must keep only text blocks, as both harnesses do. fx streams thought chunks separately from message chunks. Thought chunks were counted, never merged into answer text. **measured**
- fx set_config_option takes flat params with a `value` field. A nested valueId shape returns JSON-RPC error -32602. Both harnesses send the flat shape and verify the returned config after each set. **measured**

## Evidence layout

- Mixed harness: `.scratch/nsh-migration/mode-probes/mixed/live/` (`live-transport.ts`, `process.ts`, `README.md`, `runs/<transport>-<case>/`)
- Rust harness: `.scratch/nsh-migration/mode-probes/rust/live/` (`Cargo.toml`, `src/main.rs`, `src/transport.rs`, `src/pi.rs`, `src/fx.rs`, `README.md`, `runs/<transport>-<case>/`)
- This report, `summary.json` (one row per run), and `versions.txt`: `docs/pstack/nsh-migration/mode-experiments/live-protocol/`

Each run directory holds `frames.jsonl` (raw child stdout, redacted), `result.json` (parsed identity, timings, stream counts, output text, exact command, sent frames, exit code, cleanup), and `stderr.txt` (redacted; empty except the pi-failclosed model warning in both candidates). Redaction replaces sessionId and baseUrl values, provider URLs, and the home prefix. Credentials, provider base URLs, session secrets, and environment dumps were not printed or persisted.

## Reproduce

```sh
cd .scratch/nsh-migration/mode-probes/mixed/live
for t in pi fx; do for c in ok cancel failclosed; do
  bun live-transport.ts --transport $t --case $c; echo "exit=$? $t $c"
done; done

cd ../rust/live
cargo build --release --offline
for t in pi fx; do for c in ok cancel failclosed; do
  ./target/release/live-transport --transport $t --case $c; echo "exit=$? $t $c"
done; done
```

Versions on this machine are in `versions.txt`. Pi 1.8.0, fx 0.0.19-5194869 (dev), Bun 1.4.5, rustc 1.99.1, nsh 0.8.1.

## Unverified paths and why

- **NSH in-app execution for mixed (TSX `process.spawn` inside the app engine): not run.** NSH provides the `process` module only inside the opened app. A headless `nsh test` file fails with "process is available on desktop hosts" (verified with a throwaway smoke test, since removed). Running the probe in-app needs an App.tsx button and `process.execute` capabilities for the Pi and fx binaries in `nsh.json`. Both files sit outside this task's owned paths, so neither was changed. The mixed harness therefore runs the transport logic under Bun through a local `process.ts` shim with the same spawn surface as `src/subprocess-probe.ts`. Protocol behavior is proven live. NSH sandbox spawn of Pi and fx, including whether NSH spawn accepts an `env` option for the fx provider and model variables, remains unproven. **inferred gap**
- **NSH in-app execution for pure Rust (`std::process` inside `blocking(...)` in the app): not run.** The Rust harness runs as a standalone binary with the blocking transport on a worker thread, the std equivalent of the app's `spawn` plus `blocking` offload. In-app wiring needs `src/app.rs` and `nsh.json` capability changes outside owned paths. Sandbox permission to spawn Pi and fx from the packaged Rust app remains unproven. **inferred gap**
- **fx `--provider`/`--model` flag path: not run.** Both harnesses select the target through `FX_PROVIDER` and `FX_MODEL`, matching `internal/agent/acp`. The production comment records that the tested build fails session/new when the provider arrives through the flag. **not applicable**
- **Timeout paths, provider auth failure, and malformed-frame handling: not run.** Cancel and fail-closed cases cover the required negative paths. Timeout and auth behavior follow the production adapters and were out of scope for this smallest probe.
- **Repeatability and benchmark claims: not made.** One sample per cell. Rerun the commands above to gather more samples before any timing comparison.

## Changed paths

Owned paths only. No main worktree, other worktree, remote, real user data, or production code was touched. No commit was made.

- `.scratch/nsh-migration/mode-probes/mixed/live/` (new: harness, shim, README, .gitignore, 6 run evidence directories, empty `.work/`)
- `.scratch/nsh-migration/mode-probes/rust/live/` (new: harness crate, README, .gitignore, 6 run evidence directories, build `target/`, empty `.work/`)
- `docs/pstack/nsh-migration/mode-experiments/live-protocol/` (new: this report, `summary.json`, `versions.txt`)
