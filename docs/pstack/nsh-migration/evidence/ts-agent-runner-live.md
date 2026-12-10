# Agent runner and packaged live evidence

Status: Summary/Chat runner and UI verified on macOS with real Pi and fx. Relations discovery is not implemented by the runner. No commit yet because repository Git access is blocked.

## Real application, Pi

The packaged application ran with application data under `.scratch/nsh-migration/runs/ts-agent-live-app-isolated2/home/Library/Application Support/Max Reader`. Provider configuration was explicitly separated with `MAX_AGENT_HOME_DIR=/Users/hwj` and `MAX_AGENT_DIR=/Users/hwj/.pi/agent`; the process environment was checked before UI actions. No default-store evidence is used.

- Captured the loopback article through the packaged UI.
- Confirmed the provider disclosure through the native UI.
- Summary succeeded with Pi `magpie/dgx-spark/Inkling-2-Mini`: five claims, five quote-derived citations, one summary resource.
- Chat succeeded with the same target: user sequence 1, assistant sequence 2, one citation.
- Chat citation activation returned to Reader and the screenshot `chat-citation.png` shows the stored first-paragraph range highlighted.
- A subsequent running Chat was terminated with the app. No Pi RPC child remained. Restart marked it `failed/interrupted`, retained only its user turn, and preserved the earlier summary and successful Chat.
- The generation store validates after Summary, Chat and restart.

A different long Chat ended in `invalid_output` before the Cancel click, so that click was not a cancellation pass. It stored only the user turn. UI cancellation remains unproven; the production runner cancellation was proved separately below.

## Real runner, fx

`.scratch/nsh-migration/runs/agent-fx-success-run-2` used the packaged `Agent Fx Success Probe`, the actual TypeScript `AgentTaskRunner`, fx ACP, and the same provider/model.

- Summary: succeeded, five claims with one citation each.
- Chat: succeeded, user and assistant turns, one citation.
- fx startup diagnostics did not become answer text; strict `<final_json>` parsing committed only the answer.
- Per-attempt working directories were empty after completion.

## Real runner cancellation, Pi and fx

`.scratch/nsh-migration/runs/agent-cancel-probe-run-2` cancelled each live attempt through the production runner as soon as it became active.

- Both tasks ended `cancelled` with empty result IDs and no assistant artifact.
- Each task retained exactly its submitted user turn.
- `activeTaskIds()` was empty afterwards, no provider process remained, and per-attempt directories were empty.
- Store validation passed.

## Deterministic regression

- Agent tests: 62 passed across API runner, runner, output, prompts, Pi and fx.
- Core/API tests: 76 passed, including saved views/settings and stale threshold behavior.
- Agent UI: 4/4 passed, including disclosure persistence, stored Summary/Chat, exact citation activation, saving both artifacts to Notes with revision provenance, and clearing the previous item's Agent state when switching items.
- Main headless app: 14 passed with the original two explicit BLOCKED skips.
- Tags/Relations headless: 3/3 passed.
- Current JSON packaged driver: 7/7 PASS at `.scratch/nsh-migration/runs/ts-packaged/ts-agent-final-4`, with strict codesign verification of the final package.

## Independent review corrections

The first review found provider-home capability, stale busy state, stale threshold, first-result conversion, fx cwd and unavailable-tag presentation defects. These were corrected and rerun. Library pagination remains an explicit separate gap.

The follow-up review found a destructive malformed-task-id path in fx workdir setup, cross-item streamed-answer carryover, a child cwd that differed from the ACP session cwd, stale attempt directories after interruption, and a caller-owned idempotency-key contract. Fixes now reject malformed ids before path construction, never delete on directory-creation failure, spawn fx in the attempt directory, clean interrupted attempt directories during reconciliation, and clear/reload Agent state on item changes. Regression tests cover malformed ids, existing-directory preservation, reconciliation cleanup and item switching. The final real fx success and Pi/fx cancellation probes were rerun after these fixes with empty attempt cleanup.

## Isolation incident excluded

An earlier copied-bundle run mistakenly relied on `LSEnvironment` while executing the binary directly and wrote to the default HOME. It was stopped, is not used as evidence, and is documented in `review/agent-live-launch-isolation.md`. No default-store content was inspected or rolled back by the agent.

## Still open

- Relation discovery runner and packaged Relations journeys.
- Packaged UI cancellation (runner-level live cancellation is proven).
- Full Library pagination, native PDF picker, broad packaged coverage and final acceptance.
- The packaged window can shrink unexpectedly during UI state changes; the live driver restored the test window for evidence. This is a product/host issue to diagnose, not an accepted visual pass.
- Normal packaged light/dark, accessibility and final UI acceptance are not complete.
