# ui-polish notes

Goal: deep polish of Max Reader behavior, structure and layout on `arena/ui-graft` (base 88ca9e2), plus two new designs: data charts (C class) and an Agent dialog. Parent designs and codes. Delegates only do cross-provider review and blind judging.

## Exit predicate

The run is done when all of these hold at the branch head:

1. `todo.sh open ui-polish` prints nothing.
2. `bun run typecheck`, `bun run test`, `go test ./...`, `node tools/design/lint-literals.mjs` exit 0.
3. All 9 verify-reader features drive `ok: true` and `evidence` reports `ok: true`. Driver changes caused by B or C changes are listed.
4. verify-reader has feature files for charts and the Agent dialog that drive, screenshot, and check data and citations.
5. `interaction-inventory.md` has no empty cell without a stated reason.
6. Path count and layout audit have before and after numbers, with scripts and raw output committed.
7. axe-core reports 0 violations on every view. APCA and WCAG text contrast and chart series contrast are checked.
8. 500-row scroll fps and chart render time are reported per benchmark-checklist.
9. A cross-provider blind review has returned a verdict on the side-by-side shots.
10. Every Linear object created this run is deleted, and the deletion is recorded.
11. B-class changes are prototyped with evidence and a recommendation, and none is merged without the operator's decision.

## Reviewer selection (harness 5.5)

Parent: `PI_PROVIDER=magpie`, `PI_MODEL=aws-quick/smart`, so the real provider is `aws-quick`.
Pool `arena cross-judge pool` in order:

1. `openrouter/meta/muse-ember-1.1:free`: OpenRouter, so the real provider is unknown and it cannot qualify.
2. `zhipu/glm-5.4`: the real provider is `zhipu`, which differs from the parent. Chosen.
3. `grok/grok-4.7-build-fast@500k`: second opinion if a second reviewer is needed.

`.pi/pstack-models.json` is not modified.

## Sources

- Prior reference: `/Users/hwj/Desktop/SI/Max/docs/pstack/ui-redesign-linear/linear-reference.md` and `rough-edges.md` (main checkout, not this worktree). They get copied into this run's folder before anything is appended.
- Prior rationale: `docs/pstack/ui-redesign-arena/candidate-rationale.md`.
- Browser driver: `ego-browser nodejs` (ego lite 0.6.4.33, guide v2.2.1, saved at `.scratch/ui-polish/ego-browser-skill.md`).
