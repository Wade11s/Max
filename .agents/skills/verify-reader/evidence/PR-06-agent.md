# PR-06 Agent verification

Status: BLOCKED on the live target-model endpoint. Code units pass. The real app
reaches the provider call with the exact target model selected, then the provider
upstream refuses every attempt. No Summary or Chat artifact was written.

## Unit and replay checks at this head

| Check | Command | Result |
| --- | --- | --- |
| Format | `gofmt -l internal cmd tools` | clean |
| Vet | `go vet ./...` | clean |
| Go tests | `go test ./...` | pass |
| Race | `go test -race ./internal/...` | pass |
| Frontend types | `bun run typecheck` | pass |
| Frontend tests | `bun run test:web` | 26 pass |
| Frontend build | `bun run build:web` | pass |
| Generated client | `bun run generate` then `git diff frontend/src/mygo.ts` | no drift |
| Driver contracts | `python3 tools/verify/selftest.py` | 33 pass |
| Existing feature | `reader_verify.py cycle --feature reader-controls` | pass |

The replay fixtures in `internal/agent/pi/testdata/` derive from the verified
target-model spike. They cover settlement, first-response deadline, total
deadline, cancellation, unsupported dispositions, unknown events, tool events,
model mismatch, no-session, no commands, and EOF without settlement.

## Real app with the target model

Launch pins `MAX_READER_AGENT_MODEL=magpie/dgx-spark/Inkling-2-Mini`. The app
started Pi with:

```text
pi --mode rpc --no-session --no-tools --no-extensions --no-mcp --no-skills
   --no-prompt-templates --no-context-files --no-approve --thinking off
   --model magpie/dgx-spark/Inkling-2-Mini
```

The task row proves the selection and the observation:

```text
provider=magpie model=dgx-spark/Inkling-2-Mini
runtimeProvider=magpie runtimeModel=dgx-spark/Inkling-2-Mini
```

`get_state` matched, `get_commands` was empty, and the session had no
`sessionFile`. No tool event, no credential, and no base URL entered the task.

A direct Pi probe with the same argv and a real prompt recorded the failure
before the app was involved:

```text
 0.51 message_end role=system
 0.51 message_end role=user
 3.58 message_start
33.61 message_end role=assistant stop=error
33.61 auto_retry_start attempt=1
      DGX Spark: Post "http://127.0.0.1:8888/v1/chat/completions":
      dial tcp 127.0.0.1:8888: connect: connection refused
68.68 auto_retry_start attempt=2  (same error)
105.75 auto_retry_start attempt=3 (same error)
146.81 auto_retry_end success=false
146.81 agent_settled
```

The magpie proxy on `127.0.0.1:3425` is up and lists
`dgx-spark/Inkling-2-Mini`. Its upstream on `127.0.0.1:8888` is not listening.
The Tailscale peer `pgx` (100.106.146.91) is reported online, but SSH and HTTP to
it timed out from this machine, so the normal local tunnel could not be restored.
Restarting `magpie.app` does not fix a missing upstream.

## What the real app proved before the blocker

- Provider disclosure renders and gates Summary until confirmed.
- The exact target model is selected and recorded at runtime.
- The app waits for settlement, not for the prompt acknowledgement.
- When the provider retries and fails, the task ends failed with no Summary row.
- The probe run (PID 6642) and its data directory were removed with
  `reader_verify.py cleanup`. No reader process remains.

## Bug found and fixed in this pass

The Pi session treated the total deadline as a cancellation, and the app wrote
`failed` with code `cancelled` instead of `timeout`. The session now returns
`timeout` for `context.DeadlineExceeded`; `TestTotalDeadlineFailsTheTaskAsTimeout`
covers it and the app writes `failed` with code `timeout`. The blocked probe ran
before this fix, so its terminal code does not reflect current code.

## Not yet measured

Any live Summary or Chat latency sample. The five-sample performance record and
the "two Summary and Chat runs with every citation opened" checks need the
endpoint. Do not claim them.

## Rerun when the endpoint is back

```sh
python3 tools/verify/reader_verify.py build
RUN_ID=verify-agent-$(date +%H%M%S)
RUN_DIR=$(python3 tools/verify/reader_verify.py launch --run-id "$RUN_ID" | python3 -c 'import json,sys; print(json.load(sys.stdin)["runDir"])')
python3 tools/verify/reader_verify.py drive --run-dir "$RUN_DIR" --feature agent-summary-chat --timeout 600
python3 tools/verify/reader_verify.py restart --run-dir "$RUN_DIR"
python3 tools/verify/reader_verify.py evidence --run-dir "$RUN_DIR"
python3 tools/verify/reader_verify.py cleanup --run-dir "$RUN_DIR"
```

`drive` refuses a run that already has content. Start a new run after a failure,
and clean up the old one first.
