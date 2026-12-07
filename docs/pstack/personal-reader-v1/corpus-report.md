# Corpus acceptance

## Result

The corpus passes the initial acceptance contract.

The parent independently ran manifest validation and three full default collections after all source edits. Each run reported 20 fetched primary items and six passing development cases. The final two runs reported 26 unchanged records and left the lock unchanged.

A separate SHA-256 snapshot compared the lock and all fixture files after the second and third runs. The snapshots were identical.

## Contents

- 20 primary items.
- Five Blog items.
- Five X Post items.
- Five Tech Report items.
- Five Paper items.
- Three topic clusters.
- 20 expected Relations using the product enum.
- Six deterministic development cases.

Evidence-backed `contradicts` Relations cover all three clusters:

- Local-first sync: Linear's server-authoritative description against the Local-First Software paper's definition.
- Reading knowledge: a retrospective critique of Evergreen Notes against Matuschak's claimed effect.
- LLM Agent protocols: CaMeL's prevention claim against OWASP's statement that foolproof prevention is unclear.

The complete quotations and source links are in `corpus/manifest.json`.

## Deterministic replay

The restricted-extraction case reads a recorded response by default. Live and replay responses share the same observation and status code. Live observation is a separate command and does not change the default lock or verdict.

This resolves the earlier failure where ACM changed from blocked to fetched between runs.

## Evidence

- `.cache/corpus/accept-run1.log`
- `.cache/corpus/accept-run2.log`
- `.cache/corpus/accept-run3.log`
- `/tmp/personal-reader-corpus-after2.json`
- `/tmp/personal-reader-corpus-after3.json`

The raw fixtures remain in `.cache/corpus` and are excluded from source distribution. License status and redistribution limits remain in the manifest.
