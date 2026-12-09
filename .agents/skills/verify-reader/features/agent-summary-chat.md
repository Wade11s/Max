# Agent Summary and Chat

The selected Agent generates a Chinese Summary and item Chat answers with exact source citations. Pi runs in an ephemeral `pi --mode rpc --no-session` process with no tools. fx runs in an ephemeral `fx acp --permission-mode ask` process over ACP v1 with no advertised client capability. The app stores the task, its model identity, the visible Chat turns, and every citation in SQLite. Cancellation and restart never write an artifact.

## Sub-features

- `agent-disclosure` names the provider and requires one explicit confirmation before the first run.
- `agent-summary` creates a versioned Summary with claims, citations, and Agent and model identity.
- `agent-citations` opens every citation in Reader and marks the exact quoted range.
- `agent-regenerate` creates a new Summary version and resource instead of overwriting one.
- `agent-chat` asks about the current item with an optional selected passage and linked notes.
- `agent-chat-history` keeps the visible question and Agent reply across turns.
- `agent-save-note` saves a Summary or an Agent reply to a Note only when the user chooses it.
- `agent-cancel` stops a running task and writes no Summary or reply.
- `agent-switch` changes the default Agent through the visible setting and starts no task.
- `agent-fx` runs the same Summary and Chat journey through fx when the drive selects it.
- `agent-restart` marks a running task interrupted after relaunch and does not retry it.
- `agent-partial` labels a Summary that sees only part of a long item.
- `agent-chat-partial` labels Chat with `[data-action='agent-chat-coverage']` when the item is longer than the context budget. The label comes from `AgentState.contextPartial`, derived from the same block selection the prompt uses.
- `agent-stream` shows the answer while it is written in `[data-action='agent-chat-stream']`, after the question it answers. It shows only the decoded `message` text, never envelope JSON. Citations appear when the answer is done.
- `agent-answer-actions` offers Copy on every answer and Regenerate on the newest one. The driver does not click them yet; DOM tests cover them (`frontend/src/components/AgentPanel.actions.test.tsx`).
- `agent-input` sends on Enter, keeps Shift+Enter as a newline, and does not send while a pinyin IME is composing. Covered by `frontend/src/components/AgentPanel.input.test.tsx`; IME composition is a manual check in the app.

## How to get to it (user POV)

- Select an item in Today, Inbox, Timeline, or Library. The Agent panel is in the shared detail panel on the right.
- Choose `I understand, enable the Agent` once.
- Choose `Generate Summary`, then read the claims and click a quoted citation to open it in Reader.
- Choose `Regenerate` for a new Summary version.
- Type a question in `Ask a question about this item` and choose `Ask`.
- In Reader, select text and choose `Ask Agent`. The selection appears in the detail panel and is sent with the next question.
- Choose `Save Summary to Note` or `Save to Note` on an Agent reply.
- Choose `Cancel` while a task runs.
- Open `Agent settings` and change the default Agent for Summary, Chat, or Relations.

## Driving it with reader_verify.py

Preconditions:

- A fresh run from the baseline in [the map index](./README.md).
- `doctor` returns `ok: true` and `content_items = 0`.
- The app runs with `MAX_READER_AGENT_MODEL=magpie/dgx-spark/Inkling-2-Mini`. The driver pins it on `launch` and records it as `agentModel` in `session.json`.
- Pi 1.8.0 is on `PATH` and its configured provider has credentials. With `--agent fx`, fx 0.0.19 or newer is on `PATH` and signed in to provider `magpie`.

- **Run the mapped journey.** Run `python3 tools/verify/reader_verify.py drive --run-dir "$RUN_DIR" --feature agent-summary-chat --timeout 900`. Exit `0` and nine screenshots are written under `$RUN_DIR/evidence/agent-summary-chat/`. Add `--agent fx` to select fx in the visible Agent settings before the first Summary and to run the same controls through the ACP adapter.
- **Disclosure.** The driver captures `blog.html`, selects it in Library, requires `[data-action='agent-enable']`, checks that the text names `magpie`, and checks that no Summary control exists yet. `01-agent-disclosure.png` records the gate.
- **First Summary.** It clicks `agent-enable`, waits for `AgentService.State` to report `settings.acknowledged: true`, and requires `defaultSummarize` and `defaultChat` to be `pi`. With `--agent fx` it then sets both selects to `fx`, requires the stored settings to change, and expects every Summary, Chat, and task row to name `fx`. It clicks `[data-action='agent-summary']` and waits for the task to succeed. The task must record `provider: magpie`, `model: dgx-spark/Inkling-2-Mini`, the same runtime provider and model, and a positive `firstResultMs`. The Summary must be version 1, contain Han characters, cite every claim, and finish within 120 seconds.
- **Citations.** For every summary citation, it checks `StartChar` and `EndChar` against the block text from `ReaderService.ReadItem`, then opens each one. Reader must mark `mark[data-cited-quote='true']` with exactly the citation quote. `04-citation-open.png` records one open citation.
- **Regenerate.** It clicks `[data-action='agent-summary-regenerate']`. The second Summary must be version 2 with a new resource and a new task. SQLite must hold two `summaries` rows.
- **Chat.** It opens Reader, selects `Capture should be boring`, clicks `Ask Agent`, requires the selection in `[data-action='agent-selection']`, asks a question, and waits for the reply. The visible history must be one user and one assistant message. The assistant message must be Chinese, carry Agent and model identity, and cite a locatable quote. Submitting the question consumes the selected passage, so the next turn is asked without it. The driver opens every citation on each assistant reply and checks the marked quote. A second question must append two more messages, carry citations, and resolve and open every citation.
- **Save to Note.** It clicks `agent-save-summary` and waits for `Summary v2` in `ReadingService.ListNotes`, then clicks `agent-save-chat` and waits for a `Chat answer` note. Both Markdown bodies must contain the model id.
- **Chat coverage.** After the first reply, `[data-action='agent-chat-coverage']` must exist exactly when `AgentState.contextPartial` is true.
- **Cancel.** It asks for a long answer, waits for a `running` task, waits for `[data-action='agent-chat-stream']`, requires the last two rows to be user then assistant and the streamed text to hold no `final_json` or `{"`, captures `06-running.png`, clicks `[data-action='agent-cancel']`, and waits for a `cancelled` task with no result resource. The cancelled question stays as one user turn, and no assistant reply or Summary is written. `07-cancelled.png` records the result.
- **Agent switch.** It sets `[data-action='agent-default-summarize']` to the other Agent and requires the task count to stay unchanged, so changing a default starts no run. `08-agent-switch.png` records it. The tested default returns.
- **Artifacts.** Stored Summary claims, Chat replies, and relation rationales contain no `<final_json>` envelope. An fx run also rejects its bootstrap notices there.
- **Timing samples.** It runs four more regenerations, each with valid citations and under 120 seconds. `facts.agentPerf` records first-result, total, and wall seconds for five Summary requests. The report table is not a model speed comparison.
- **Restart probe.** The journey ends by starting one more Summary and leaving it running. `09-restart-running.png` records it.

Then prove restart recovery on the same run.

```sh
python3 tools/verify/reader_verify.py restart --run-dir "$RUN_DIR"
python3 tools/verify/reader_verify.py evidence --run-dir "$RUN_DIR"
python3 tools/verify/reader_verify.py cleanup --run-dir "$RUN_DIR"
```

`restart` stops the owned app with the task still running, relaunches on the same data directory, and requires the task to be `failed` with `interrupted`, no result resource, the same runtime model identity, and no new Summary, Chat, or task rows. `evidence/restart/` gets `01-running.png`, `02-after-restart.png`, `evidence.json`, and `report.md`. The panel must say `Interrupted when Max quit` and must not say `Failed`.

## Gotchas

- The app defaults to the target model, but the driver still pins it. A `task.provider` or `runtimeProvider` other than `magpie` fails the journey on purpose. A default-model run is not acceptance.
- Every Summary and Chat task is capped at 120 seconds by the app; a relation task is capped at 240 seconds. The drive timeout must exceed the sum of model calls; use `--timeout 600`.
- The Summary and Chat buttons are disabled while any task is active. Wait for `AgentService.State.active` to become null before clicking.
- Citation offsets are rune offsets. Compare them with Python lists of characters, not UTF-16 code units.
- The restart probe must be `running` before `restart` runs. A cancelled or settled task makes `restart` exit `2`.
- Provider credentials never enter task rows or evidence. Do not add raw Pi frames or stderr to the evidence directory.
