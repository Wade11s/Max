# Pure TypeScript provider adapters (Pi RPC and fx ACP)

Goal. Finish the pure TypeScript migration with no application Rust and no
sidecar. The smallest live unit is the two provider adapters over NSH
`process.spawn`, with the same fail-closed protocol behavior as the legacy Go
adapters in `internal/agent/pi/session.go` and `internal/agent/acp/session.go`
(read as specifications only, with `pi.go`, `acp.go`, and `acp/client.go` for
spawn and client behavior).

## API

```ts
runPiTask(input: AgentTaskInput, options?: AgentRunOptions): Promise<AgentRunResult>
runFxTask(input: AgentTaskInput, options?: AgentRunOptions): Promise<AgentRunResult>
```

`AgentTaskInput` is explicit per attempt: `taskId`, `kind` (the core
`TaskKind`), `agentId` (`"pi"` or `"fx"`, enforced by the matching runner),
`provider`, `modelId`, `language` (`"zh-Hans"` or `"en"`), the fully built
`prompt`, and optional `firstResponseTimeoutMs` / `timeoutMs` (defaults
30s / 120s, matching the Go transports). `AgentRunOptions` carries the
injected `transportFactory`, an optional event `sink`, an `AbortSignal`, and
test/runtime seams: `binary`, `cwd`, and `cancelGraceMs` (default 10s).

Events mirror the legacy `agent.Event` sink: `identity` (verified provider
and model), `first_text` (Pi: first text delta; fx: first chunk that reaches
the `<final_json>` envelope, as in the Go fx client), and `text_delta`. The
sink is synchronous and must not throw; adapters swallow sink exceptions
because streaming is best effort and the settled result stays authoritative.

`AgentRunResult` mirrors the legacy `RawResult` (`text`, `provider`,
`modelId`, `responseModel` (empty for fx), `stopReason`, `firstResultMs`,
`durationMs`). The text is the raw assistant output, envelope included. The
existing Agent task domain consumes it unchanged: a runner streams deltas to
`streamTaskText`, parses the envelope (the `ParseResult` port belongs to the
runner unit), then calls `completeSummaryTask` or `completeChatTask`; on
failure it calls `failTask` with the adapter error code. Failures are
`AgentAdapterError` with a stable `code` (`invalid`, `spawn_failed`,
`first_response_timeout`, `timeout`, `model_mismatch`, `protocol`,
`unsupported_disposition`, `provider_failed`, `auth_required`,
`no_settlement`, `invalid_output`, `cancelled`).

Transports are injected line transports
(`writeLine` / `onLine` / `onExit` / `close`). The real factory in
`nsh/src/agent/spawn-transport.ts` is the only file that imports `process`.
It spawns with `stdin: "pipe"` and `lines: true`, ends stdin and kills on
close (NSH `kill()` terminates the process group, SIGTERM then SIGKILL).
Tests never call it; they drive `FakeTransport`, which records written lines
and pushes scripted lines and exits.

## Pi protocol

Spawn is `pi --mode rpc --no-session --no-tools --no-extensions --no-mcp
--no-skills --no-prompt-templates --no-context-files --no-approve --thinking
off --model <provider>/<modelId>` (default binary `/Users/hwj/.pi/agent/bin/pi`,
overridable). The adapter sends `get_state` first (`id: "state-1"`), then
`get_commands` (`"commands-1"`), then `prompt` (`"prompt-1"`, `message` is
the caller-built prompt). Response ids are not checked, matching Go; the
recorded replay fixtures use their own ids.

Fail-closed rules, each covered by a test:

- A command response without a boolean `success`, or with `success: false`,
  is `protocol`. Responses must arrive in order: `get_commands` before a
  verified `get_state`, and `prompt` before a verified empty `get_commands`,
  are `protocol`.
- `get_state` with a `sessionFile`, or `isStreaming` / `isCompacting` true,
  is `protocol`. A missing model or a provider/model mismatch is
  `model_mismatch`; nothing is prompted. A non-empty command list is
  `protocol`. A prompt disposition other than `started` is
  `unsupported_disposition`.
- Streamed `text_delta` assistant events emit `first_text` once then
  `text_delta`. Thinking and text start/end events are ignored. Tool
  execution events, unsupported lifecycle events, unknown events, and
  unsupported assistant content events are `protocol`.
- `message_end` assistant messages must pass the Go content rules (text and
  thinking blocks only; string content accepted) and must name the target
  provider and model, else `model_mismatch`.
- Completion happens only on `agent_settled` with a stored assistant message:
  aborted settlement or stop reason `aborted` is `cancelled`, no assistant
  message is `no_settlement`, a stop reason other than `stop` is
  `provider_failed`, and empty settled text is `invalid_output`.
- The first-response timer stops at the first `response` frame; expiry is
  `first_response_timeout`. The total timer expiry is `timeout`. A process
  exit with the line queue drained is `no_settlement`.
- Abort (via the run signal) before the prompt cancels immediately. After
  the prompt it sends one `abort` command (id assigned by the same counter
  the Go `send` uses) and waits up to the cancel grace for `agent_settled`,
  ignoring other frames except malformed JSON; expiry is `timeout`, exit is
  `no_settlement`, settlement is `cancelled`.

## fx protocol

Spawn is `fx acp --permission-mode ask` (default binary
`/Users/hwj/.local/bin/fx`, overridable) with `FX_PROVIDER` and `FX_MODEL`
selecting the target, exactly as the Go `spawnEnv`. The adapter speaks ACP
v1 JSON-RPC 2.0 with `clientCapabilities: {}` (no advertised capability),
`clientInfo` Max Reader 0.1.0, correlates responses by numeric id, and
handles agent notifications and requests interleaved with responses.

Flow: `initialize` (deadline is the first-response deadline; a response
version other than 1 is `protocol`), `session/new` with `{cwd, mcpServers:
[]}` (empty session id is `protocol`), then `session/set_config_option` for
`provider` and `model` in that order. Each config-option response is
authority: the select option for the target id (case-insensitive id match,
non-select options skipped) must currently equal the requested value, at
`session/new` and after each set, else `model_mismatch` and nothing is
prompted. Only then does it emit `identity` and send `session/prompt` with
one text block holding the caller-built prompt.

Streaming mirrors the Go client: `agent_message_chunk` text appends and
emits deltas (`first_text` at the envelope), thought/user chunks and
available-commands, session-info, usage, mode, and config-option updates are
ignored, tool call updates and any other update kind record a `protocol`
failure, and non-text message chunks record `protocol`. A recorded failure
fails the run when the prompt response arrives, ahead of the stop reason.

Agent requests: `session/request_permission` is answered
`{outcome: {outcome: "cancelled"}}` (never selected) and records `protocol`;
`elicitation/create` is declined and records `protocol`; `fs/read_text_file`,
`fs/write_text_file`, and `terminal/create` get a JSON-RPC `-32601` error and
record `protocol`; terminal kill/output/release/wait and unknown requests
get `-32601` with no recorded failure; other notifications are ignored.

Prompt completion follows the stop reason: `end_turn` with accumulated text
succeeds (`invalid_output` when empty), `cancelled` is `cancelled`,
`max_tokens`, `max_turn_requests`, and `refusal` are `provider_failed`,
anything else is `protocol`. JSON-RPC error responses map as in Go:
`-32000` to `auth_required`, `-32601` and `-32800` to `protocol`, all other
codes to `provider_failed`, always without the provider message. A process
exit before the prompt response is `provider_failed`.

Cancellation and timeout during the prompt send one `session/cancel`
notification and then wait for the prompt response up to the grace: a late
response yields `cancelled` (or `timeout` when the total deadline fired),
grace expiry yields the recorded failure if any, else `cancelled` or
`timeout`. Aborting before the prompt cancels with no notification.

## Protocol decisions and deviations

1. The prompt is built by the caller and sent verbatim. Porting
   `BuildPrompt` (and envelope parsing, `ParseResult`) belongs to the runner
   unit that owns context packing; the adapters own protocol only.
2. There is no pinned transport config as in Go. Each run carries its target
   explicitly in the task input; the Go pinned-target check becomes the
   input/adapter match (`agentId`) plus the wire identity checks.
3. Error messages are fixed strings. Provider frames, prompts, provider
   responses, model names, and event types are never interpolated, which is
   stricter than the Go messages while keeping every code. Spawn failures
   drop the underlying error text for the same reason.
4. Pi response ordering is enforced across `get_state` → `get_commands` →
   `prompt`; Go only guarded repeats and reached the prompt through the
   commands handler. Behavior is fail-closed in cases Go would have accepted
   only from a desynchronized peer.
5. A pre-aborted signal cancels before spawning. Go spawned first and raced
   the context; no observable result differs.
6. NSH `process.spawn` in this version has no per-child env option. The fx
   transport request still carries `{FX_PROVIDER, FX_MODEL}` and the real
   factory spawns through `/usr/bin/env` with explicit `KEY=value`
   assignments (no shell), so the Go env selection and the
   `session/new` identity check are preserved at the protocol level.
   `nsh.json` therefore grants execute for the absolute pi and fx paths and
   `/usr/bin/env`. The default binaries are those absolute paths,
   overridable per run.
7. fx records that are not JSON or not JSON-RPC 2.0 fail as `protocol`
   immediately. Go's SDK would surface several of these as `provider_failed`
   on the pending request; the stricter code is deliberate.
8. `cwd` is passed through from run options. fx sends it as the
   `session/new` cwd, defaulting to `"."`; a runner must pass its isolated
   absolute work directory. Creating and cleaning that directory (Go's
   per-attempt temp dir under a work root) is filesystem work for the runner
   unit, not protocol. Pi passes `cwd` to spawn only, so the NSH data
   directory default applies when unset.
9. Language is restricted to `zh-Hans` / `en` and kind to the core task
   kinds, matching Go `RunSpec.Validate`. Provider and model ids may not
   contain whitespace.

## Verification

Each file ran on its own under a scratch `HOME` nested in the granted data
directory, with the measured PDF fixture (8258 bytes) copied into the data
directory:

```bash
HOME=<scratch-home> \
MAX_READER_DATA_DIR="<scratch-home>/Library/Application Support/Max Reader" \
MAX_PDF_FIXTURE="<scratch-home>/Library/Application Support/Max Reader/fixture.pdf" \
nsh check
nsh build
nsh test src/agent/pi.test.tsx
nsh test src/agent/fx.test.tsx
nsh test src/core/core.test.tsx
nsh test src/core/corrections.test.tsx
nsh test src/core/service.test.tsx
nsh test src/core/api-singleflight.test.tsx
nsh test src/core/api-reading-notes.test.tsx
nsh test src/core/api-tags.test.tsx
nsh test src/core/api-relations.test.tsx
nsh test src/core/api-agent.test.tsx
nsh test src/core/reading-notes.test.tsx
nsh test src/core/tags.test.tsx
nsh test src/core/relations.test.tsx
nsh test src/core/agent-tasks.test.tsx
```

Outputs are recorded in the task report: `nsh check` and `nsh build` pass,
13 Pi adapter tests and 10 fx adapter tests pass, and the 12 core files pass
67 tests with nothing regressed. Coverage includes get_state ordering,
wrong-model injection at `get_state`, `session/new`, `set_config_option`,
and the assistant message, malformed frames, missing success flags, delta
streaming, settlement and stop reasons, cancellation (Pi abort and fx
`session/cancel`, including grace expiry), premature exit, permission
refusal, and auth-required mapping. This verifies protocol behavior against
injected transports only. It does not verify a real Pi or fx run in the
packaged app; that acceptance (including the `/usr/bin/env` spawn path, fx
honoring `session/set_config_option`, and an absolute fx session cwd) is
left to the parent's live run.
