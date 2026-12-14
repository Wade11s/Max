# Live Agent discovery parity

Both providers ran the production `Agent.live-entry.tsx` bundle against the same two seeded fixture articles. The entry calls the public ReaderCore API with the real `pi` or `fx` adapter, then writes `live-result.json` and closes. No protocol mock or injected transport is used.

Command:

```sh
tools/verify/agent_discovery_live.sh pi
tools/verify/agent_discovery_live.sh fx
```

Default model: `openrouter/meta/muse-ember-1.1:free` through `magpie`.

## Results

- Pi: task `tk_a4j6w58z8rb48ef78w56732yx1` succeeded. Stored one suggested relation, one suggested reading recommendation, one Agent-created Tag, and one Agent assignment carrying the task id.
- fx: task `tk_we9p2p4gsmm8amgkm90xtrsze8` succeeded. Stored one suggested relation, one suggested reading recommendation, one Agent-created Tag, and one Agent assignment carrying the task id.
- Both runs resolved the exact fixture version ids and citation quotes on both relation endpoints.

Raw output: `evidence/agent-discovery-live-pi.log` and `evidence/agent-discovery-live-fx.log`.

## Packaged launch proof

The same packaged runtime resolved `pi` and `fx` by name through `/usr/bin/env`. `nsh.json` no longer contains account-specific executable paths. The packaged UI run also exposed a window-size issue on this host. `nsh/App.tsx` now sets a 960 by 600 point minimum and centers the default 1440 by 900 point window, after which the packaged launch screenshot passed.
