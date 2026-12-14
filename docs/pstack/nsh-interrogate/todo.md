# pstack todo: Resolve the contested NSH mode with executable evidence
<!-- pstack:todo v1 -->
- [ ] 01 Frame - restate migration intent, contested mixed versus pure Rust decision, required executable findings
- [ ] 02 Fan out - three adversaries test mixed selection, pure Rust selection, and final metric contradictions
- [ ] 03 Verify - rerun each finding and keep only failures that break the migration intent
- [ ] 04 Adversary a4e8d8 active, mixed selection probe, stuck after 35m
- [ ] 05 Adversary 245e30 active, pure Rust selection probe, stuck after 35m
- [x] 06 Adversary 3c1901 active, metrics contradiction checks, stuck after 35m (done 2026-12-09T15:32:00Z: Metrics findings recorded with commands and final values. Agent tab removed.)
- [ ] 07 Adversary fa1513 active retry after disk cleanup, stuck after 35m, pure Rust selection
- [ ] 08 Adversary 40c878 active retry after disk cleanup, stuck after 35m, mixed selection
