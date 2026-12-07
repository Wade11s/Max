# Pi RPC replay fixtures

These fixtures replay frames captured from the verified Pi RPC spikes under
`/Users/hwj/Desktop/SI/Max/.scratch/stack-spikes/pi-rpc/`. They are sanitized
and reduced, not synthesized protocol:

- `summary.jsonl` comes from `model-check/evidence/run-2.jsonl`, the target
  model `magpie/dgx-spark/Inkling-2-Mini`. System-message sections, usage,
  thinking content, and the `agent_end` message dump are removed. Provider and
  model fields are re-added to the assistant `message_end` from the identity the
  spike recorded in `model-check/NOTES.md`. The client's own `get_state` and
  `get_commands` responses are ordered the way the production adapter sends
  them.
- `abort.jsonl` comes from the second prompt in `evidence/last-run.jsonl`: one
  text delta, then abort, then an `aborted` assistant message and
  `agent_settled: {aborted: true}`. Preflight frames are not part of that trace,
  so the cancellation test supplies the two preflight responses inline.

Both files keep the real assistant text and the real stop reasons. Tests assert
that streamed deltas equal the authoritative `message_end` text.
