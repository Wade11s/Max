# PR-08 fx ACP v1 evidence

The real-app runs used head `8252847ccfbb2dc855346812bcf7c7647c553ef9` on `pr-08-fx-acp`. Later commits change the evidence text, an internal constant name, and one failure-message branch. macOS arm64, Go 1.27.4, fx `0.0.19-5194869 (dev)`, `github.com/coder/acp-go-sdk v0.20.0`.

## Target model

- Provider `magpie`, model `dgx-spark/Inkling-2-Mini`.
- Selected with `FX_PROVIDER` and `FX_MODEL` in the child environment. The tested fx build fails `session/new` when the provider comes from `--provider`, so no flag path exists.
- `session/new` and both `session/set_config_option` responses must report the target. A missing or different value fails the task before any prompt, with no fallback.
- Task rows record `provider`, `model`, `runtime_provider`, and `runtime_model`. `runtime_response_model` stays empty because ACP names no response model.

## Checks

```sh
gofmt -l .                                      # empty
CGO_ENABLED=0 go vet ./...
CGO_ENABLED=0 go test -count=1 ./...
CGO_ENABLED=1 go test -race -count=1 ./...
bun run test:web                                # 32 passed
bun run build:web
bun run generate                                # no client drift
python3 tools/verify/selftest.py                # exit 0, 32 contracts
```

`internal/agent/acp` replays ACP v1 over a real SDK pair of pipes and one re-executed helper process. It covers `initialize` protocol version 1 with empty client capabilities, `session/new` with the isolated cwd and no MCP servers, target options, `session/set_config_option` responses, every stop reason, `session/cancel` followed by the terminal prompt response, first-response and total deadlines, permission/fs/tool refusal, and auth required with zero `authenticate` calls. The helper process proves a real spawn, env pinning, one prompt, and work-directory cleanup.

`internal/app` proves the selected default Agent runs the task, a failed fx attempt never falls back to Pi, and an Agent without a runner is refused.

Live adapter sample, one real provider call:

```
$ MAX_READER_FX_LIVE=1 go test ./internal/agent/acp -run TestLiveFxSummary -v
fx live summary: magpie/dgx-spark/Inkling-2-Mini, 3 claims in 11.03s,
first answer text 8.92s
PASS
```

## Real app

Each drive used a fresh run directory of the `e2e` build, doctor first, fixture server, then cleanup and `evidence`.

| Run | Command | Result |
| --- | --- | --- |
| fx Summary and Chat | `drive --feature agent-summary-chat --agent fx --timeout 900` | 71 checks pass, 9 screenshots, 140.8 s |
| fx restart | `restart --run-dir` | 15 checks pass |
| fx Relations and Tags | `drive --feature relations-tags --agent fx --timeout 900` | 45 checks pass, 9 screenshots, 235.5 s |
| Pi regression | `drive --feature agent-summary-chat --timeout 900` | 68 checks pass, 112.2 s |

`--agent fx` changes the two visible Agent selects, so the Summary, Chat, Regenerate, Cancel, Save to Note, and Find connections controls run the same journey as Pi. Checks include:

- Every Summary, Chat message, and relation task records `agentId: fx`, provider `magpie`, and the exact target model in both stored and runtime identity.
- Chinese claims and replies, every citation resolved against its block and opened in Reader, Regenerate creating a new version, and cancellation writing no artifact.
- No `<final_json>` envelope and no fx bootstrap notice in any stored claim, reply, or rationale.
- The app granted no permission and completed no tool call. Every ACP capability request fails the task.
- `evidence --run-dir` returns `ok: true, cleaned: true`; no `fx acp` or `reader-e2e` process survives.

One relation drive failed before the Today recommendation key fix: two recommendations for the same item shared a React key, so the list kept a dismissed row. The rerun at this head passed.

## Performance

Five fx Summary samples from the same journey:

| Request | First answer text (s) | Total (s) | Wall (s) |
| --- | --- | --- | --- |
| 2 | 15.3 | 20 | 19.9 |
| 3 | 8.8 | 15 | 15.5 |
| 4 | 16.0 | 22 | 22.8 |
| 5 | 10.9 | 16 | 18.4 |
| 6 | 19.9 | 22 | 23.2 |

Relation samples: 111 s and 118 s. Budgets are 120 s for Summary and Chat and 240 s for Relations. These are records for one target model, not a Pi and fx speed comparison.

## Screenshots

- `docs/pstack/personal-reader-v1/evidence/pr-08-fx-summary.png` (`c606efb1...`): fx Summary with model identity and an exact source quotation.
- `docs/pstack/personal-reader-v1/evidence/pr-08-fx-relation.png` (`7497d515...`): fx relation rationale, exact quotation, Pin and Dismiss.

## Remaining gaps

- The auth path is replayed and mapped to `auth_required`; this machine is already signed in, so no live auth challenge ran.
- `session/load`, `session/resume`, and `session/close` are unused. Each attempt is one new session.
- The run directories stay under `/private/tmp/max-reader-verify/runs/` on this machine for follow-up inspection.
