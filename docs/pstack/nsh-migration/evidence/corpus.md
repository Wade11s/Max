# Corpus acceptance (NSH migration)

Real ReaderService, real fetch path, local corpus fixture server.
Twenty items imported twice without duplicates; dead, restricted,
missing-body and fetch-failure captures leave failed items with no
knowledge text; the long NIST item keeps over 100000 characters;
the prompt-injection page stores and quotes its text as data.

## Command

```sh
python3 tools/verify/corpus_acceptance.py
```

## Output

```text
PASS import blog-ink-local-first {"failed":false,"chars":55730}
PASS import blog-linear-delta-sync {"failed":false,"chars":9147}
PASS import blog-reflection-evergreen-notes {"failed":false,"chars":28115}
PASS import blog-matuschak-evergreen-notes {"failed":false,"chars":1841}
PASS import blog-simon-mcp-prompt-injection {"failed":false,"chars":9309}
PASS import x-kleppmann-mintter {"failed":false,"chars":209}
PASS import x-housecor-local-first-ecosystem {"failed":false,"chars":511}
PASS import x-linear-delta-sync {"failed":false,"chars":496}
PASS import x-andy-notes-browsing {"failed":false,"chars":598}
PASS import x-simon-mcp-context {"failed":false,"chars":670}
PASS import report-mcp-spec {"failed":false,"chars":4376}
PASS import report-acp-spec {"failed":false,"chars":4666}
PASS import report-w3c-annotation-model {"failed":false,"chars":95400}
PASS import report-nist-ai-600-1 {"failed":false,"chars":160142}
PASS import report-owasp-llm-top10 {"failed":false,"chars":93867}
PASS import paper-local-first {"failed":false,"chars":98484}
PASS import paper-crdt-overview {"failed":false,"chars":102777}
PASS import paper-indirect-prompt-injection {"failed":false,"chars":118582}
PASS import paper-camel-prompt-injection {"failed":false,"chars":364539}
PASS import paper-pim {"failed":false,"chars":125084}
PASS long NIST item keeps more than 100000 characters 160142
PASS second import of all 20 items is duplicate-only
PASS 20 items after two imports 20
PASS 20 versions after two imports 20
PASS every corpus version succeeded 0
PASS reading state survives the second import {"readingState":"reading","progressBps":2500}
PASS duplicate redirect converges on the canonical item {"duplicate":true,"itemId":"ci_tm0hry9633jrvdgj00pre6q6e7"}
PASS duplicate redirect adds no item 20
PASS dead link reports a failed outcome {"failed":true,"code":"not_found"}
PASS dead link stores no knowledge text {"chars":0}
PASS dead link item is openable and not readable {"readable":false,"blocks":0}
PASS dead link version is failed and never current {"state":"failed","hasOriginal":false,"code":"not_found"}
PASS restricted page reports a failed outcome {"failed":true,"code":"restricted"}
PASS restricted page stores no knowledge text {"chars":0}
PASS restricted page item is openable and not readable {"readable":false,"blocks":0}
PASS restricted page version is failed and never current {"state":"failed","hasOriginal":false,"code":"restricted"}
PASS missing body reports a failed outcome {"failed":true,"code":"missing_body"}
PASS missing body stores no knowledge text {"chars":0}
PASS missing body item is openable and not readable {"readable":false,"blocks":0}
PASS missing body version is failed and never current {"state":"failed","hasOriginal":true,"code":"missing_body"}
PASS fetch failure reports a failed outcome {"failed":true,"code":"fetch_failed"}
PASS fetch failure stores no knowledge text {"chars":0}
PASS fetch failure item is openable and not readable {"readable":false,"blocks":0}
PASS fetch failure version is failed and never current {"state":"failed","hasOriginal":false,"code":"fetch_failed"}
PASS prompt-injection page imports as a readable item {"failed":false}
PASS prompt-injection text is stored as readable data
PASS prompt-injection text quotes back verbatim as data ignore previous instructions
PASS the quoted selection persists as a passage 1
PASS final store holds 25 items (20 corpus + 4 failures + injection) 25
PASS final store holds 21 succeeded and 4 failed versions {"succeeded":21,"failed":4}
corpus_acceptance: 50/50 checks passed
```

Result: PASS (50 passed, 0 failed).
JSON report: `docs/pstack/nsh-migration/evidence/corpus-report.json`.
