# Agent Summary and Chat

The selected Agent generates a Summary and item Chat answers with exact source citations. Pi runs through its RPC adapter and fx through ACP v1, both fail-closed on model, protocol, tools, and invented quotes. The app stores the task, its provider and model identity, the visible Chat turns, and every citation in the generation store. Cancellation writes no assistant artifact. Restart reconciles interrupted tasks without retrying them.

## Sub-features

- `agent-disclosure` names the provider surface and requires acknowledgement before the first run. Defaults persist.
- `agent-summary` creates a versioned Summary with claims and resolved citations.
- `agent-citations` opens a citation in the Reader and paints exactly its stored range.
- `agent-regenerate` creates a new Summary version and task instead of overwriting one.
- `agent-chat` stores ordered user and assistant turns with sequence numbers.
- `agent-cancel` stops a running task and keeps the user turn with no assistant artifact.
- `agent-switch` clears the previous item's answer and question state when the selection changes. Changing a default starts no task.
- `agent-fx` runs the same task shape through the fx ACP adapter, fail-closed on protocol version and advertised capabilities.
- `agent-restart` reconciles queued and running tasks once on reopen and preserves their identity. No new artifact appears.
- `agent-partial` labels partial coverage in prompts. The headless prompt tests cover the label. No packaged driver asserts the coverage badge.
- `agent-stream` decodes streamed Chat text from complete string characters only. Covered in `nsh/src/agent/output.test.tsx`. No packaged driver asserts the live stream paint.
- `agent-input` keyboard and IME behavior from the MyGo panel has no NSH driver. Do not claim it.

## How to get to it (user POV)

- Select an item, open the Agent view (`nav-agent-button`) or the Agent panel in Details.
- Acknowledge the disclosure (`agent-enable-button`) once.
- Choose Generate Summary (`agent-summary-button`). Regenerate with `agent-regenerate-button`.
- Type a question in `agent-question-input` and choose Ask (`agent-send-button`).
- Cancel a running task with `agent-cancel-button`.
- Change defaults with the `default-agent-<kind>` selects in Agent settings.

## Driving it

Preconditions:

- Headless and macOS suites run through `tools/verify/run_nsh_tests.sh`.
- Live packaged runs need a packaged app and a signed-in `pi` or `fx` on `PATH`. The model comes from `MAX_AGENT_MODEL`, defaulting in the app to `openrouter/meta/muse-ember-1.1:free`.

- **Stored Summary and Chat, headless.** Run `tools/verify/run_nsh_tests.sh --only App.agent`. Journeys in `nsh/App.agent.test.tsx`: disclosure and defaults persist, stored Summary and Chat render with exact citation activation, switching items clears the previous answer and question state, and Chat submission stores one user turn while cancellation stores no assistant artifact. These use `FakeTransport`. They prove storage and UI state, not a live provider.
- **Runner semantics, headless.** Run `tools/verify/run_nsh_tests.sh --only runner`. `nsh/src/agent/runner.test.tsx` requires streaming with resolved quote coordinates, ordered Chat sequences, cancellation with no artifact, single-flight reuse, regeneration as a linked new version, invalid envelopes and invented quotes failing without artifacts, and shutdown leaving the task running for reconciliation.
- **Adapter fail-closed rules.** Run `tools/verify/run_nsh_tests.sh --only pi.test` or `--only fx.test` or `--only output` or `--only prompts`. The pi tests require the named model before prompting and settle only after `agent_settled`. The fx tests speak ACP v1 with no client capability. The output tests reject bare JSON, unknown fields, and invented quotes, and resolve exact quote rune offsets.
- **Restart reconciliation, core.** Run `tools/verify/run_nsh_tests.sh --only agent-tasks`. `restart reconciles queued and running tasks once and preserves identity` in `nsh/src/core/agent-tasks.test.tsx`, plus `the public agent task api reconciles interrupted work` in `nsh/src/agent/api-runner.test.tsx`. There is no packaged restart command. The MyGo `restart` subcommand is gone.
- **Live Chat cancel, packaged.** Run `python3 tools/verify/packaged_agent_live.py --app "<path to Max Reader.app>" --mode cancel --agent pi`. The driver seeds two corpus articles through ReaderService, launches the packaged clone, acknowledges disclosure, sends a Chat question, clicks `agent-cancel-button`, and requires a cancelled task in the store report. `--agent fx` runs the same path through fx. `--model <provider/model>` overrides `MAX_AGENT_MODEL` for the run.
- **Live discovery, packaged entry.** `tools/verify/agent_discovery_live.sh pi` and `tools/verify/agent_discovery_live.sh fx` run the packaged `Agent.live-entry.tsx` bundle through the public ReaderCore API and write `live-result.json`. That proves live relations and discovery artifacts. It is not a live Summary or Chat generation run.

No current driver runs a live Summary to completion in the packaged app, and none asserts a live streamed Chat answer. Report those as unverified by packaged drivers. Headless tests with `FakeTransport` are the coverage for stored Summary and Chat shape.

## Gotchas

- The model id is recorded on the task. A run that settles under the wrong model must fail in the adapter before prompting. Do not edit the expected model to make a run pass.
- Citation offsets are rune offsets into the normalized blob. Compare them with character lists, not UTF-16 code units.
- Cancellation keeps the user turn and writes no assistant artifact, no Summary, and no citation. Assert the absence in the store, not only the button state.
- A shutdown abort leaves the task `running` in the store. Reconciliation on the next open settles it once. Running reconciliation twice must change nothing.
- Equivalent resubmission reuses one task. Regeneration is a new linked task and a new Summary version. Do not conflate the two when counting tasks.
- Provider credentials never enter task rows or evidence. Do not add raw provider frames to a report.
