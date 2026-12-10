# Agent adapter live packaged verification

Date: 2026-08-21. Target: real packaged macOS app, pure TypeScript adapters.

## Result

Pi and fx both completed a real provider request through the actual adapters and NSH subprocess transport. No Node sidecar, mock provider, or shell script returned the answer.

- Provider/model: `magpie/dgx-spark/Inkling-2-Mini`.
- Pi: `PROBE_OK`, `firstResultMs=800`, `durationMs=2580`.
- fx: returned `PROBE_OK` after its startup diagnostics, `durationMs=2557`.
- Raw JSON-RPC initialization and model identity were verified for both providers.
- Evidence app: `.scratch/nsh-migration/runs/agent-live-package/Agent Live Probe.app`.
- Result: `.scratch/nsh-migration/runs/agent-live-probe/home/Library/Application Support/Max Reader/live-result.json`.

## Defects found by real execution

1. NSH child processes receive a capability-filtered environment. Pi could not find its model configuration until `PI_CODING_AGENT_DIR` was passed explicitly. Without it, the process exited before any protocol response, which previously appeared as `no_settlement`.
2. fx additionally needed the real user `HOME` to load its startup configuration. Its initial ACP response was `Failed to load startup state`.
3. fx rejects a relative `session/new.cwd`. The adapter now defaults to the application data directory rather than `.`.
4. fx can emit skill-discovery diagnostics before the answer envelope. This is expected raw adapter output. The task runner must extract only the final JSON envelope and must not display diagnostics as answer text.

The adapters now support explicit `agentDir` and `homeDir` options. Production configuration still needs to be restricted to approved provider configuration paths. These two probe runs do not yet prove Summary/Chat citations, cancellation, retry, restart recovery, or the Agent UI.

## Regression checks

- Pi adapter: 14 passed.
- fx adapter: 12 passed, including absolute cwd and explicit child environment coverage.
- `nsh check`: passed before the last packaged probe.
