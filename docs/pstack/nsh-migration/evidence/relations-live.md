# Live Find connections and packaged cancellation

The operator configured Pi and fx to `magpie/openrouter/meta/muse-ember-1.1:free`.
The app now reads `MAX_AGENT_MODEL` from its launch environment, so these runs use
that model without changing the default for every user.

## Find connections, real Pi

Two short corpus articles were seeded through the real service. The packaged app
ran the production runner with Pi, proposed one relation with quotes resolved on
both sides, and stored it as `suggested` with the task id and Agent origin.

```
$ python3 tools/verify/packaged_agent_live.py --app <package> --mode discover --agent pi \
    --model openrouter/meta/muse-ember-1.1:free
ok: true
steps: launched, opened item, acknowledged, submitted
task: discover_relations, succeeded, provider magpie, model openrouter/meta/muse-ember-1.1:free
relation: related, suggested, rationale "该条目描述了本地优先同步引擎的具体重建实例..."
```

Evidence: `pi-discover.json`, `pi-discover.png`.

## Find connections, real fx

The same seeded store was switched to the fx default and run again. fx selected
the same model through ACP and stored a second suggested relation.

```
$ python3 tools/verify/packaged_agent_live.py --app <package> --mode discover --agent fx \
    --model openrouter/meta/muse-ember-1.1:free
ok: true
task: discover_relations, succeeded, provider magpie, model openrouter/meta/muse-ember-1.1:free
relation: related, suggested
```

Evidence: `fx-discover.json`, `fx-discover.png`.

## Packaged UI cancellation

A Chat question asked for a 3,000-word answer. The probe clicked the visible
Cancel button, waited for the task to settle, and read the store.

```
$ python3 tools/verify/packaged_agent_live.py --app <package> --mode cancel --agent pi \
    --model openrouter/meta/muse-ember-1.1:free
ok: true
steps: launched, opened item, acknowledged, sent chat, cancelled
task: chat, cancelled
```

The store holds the submitted user turn and no assistant message. Evidence:
`pi-cancel.json`, `pi-cancel.png`.

## Limits

- The real NSOpenPanel pick remains manual. The headless picker path passes.
- Recommendations and tag operations are outside the relation-only discovery
  scope. The relation prompt rejects them.
- The launch environment still allowlists the operator's absolute Pi and fx
  paths, so another macOS account needs its own `nsh.json` edit.
