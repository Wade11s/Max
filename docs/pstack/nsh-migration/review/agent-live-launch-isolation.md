# Agent live launch isolation incident

During the first isolated-copy Agent probe, the app was copied and given a unique bundle ID plus `LSEnvironment`, but its executable was launched directly. Direct execution does not apply LaunchServices `LSEnvironment`. The process therefore inherited `HOME=/Users/hwj` and did not receive the intended scratch `MAX_READER_DATA_DIR`.

A successful-looking Summary from that run is **rejected as evidence**. It was not an isolated application-data run. The process was stopped as soon as the default-store modification time showed the error. No default-store content was inspected, and no deletion, rollback, or further write was attempted.

Correction for subsequent probes:

- Set `HOME`, `MAX_READER_DATA_DIR`, `MAX_AGENT_HOME_DIR`, and `MAX_AGENT_DIR` explicitly in the process environment, even for a copied bundle.
- Verify the process environment and the scratch store path before any UI action.
- Keep provider configuration paths separate from application data isolation.
- Do not count the rejected run toward live Summary, Chat, cancellation, restart, citation, or UI acceptance.

The default-store modification is recorded here rather than hidden. Any remediation of that store requires an explicit operator decision; the agent will not alter it further on its own.
