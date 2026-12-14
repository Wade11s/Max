# Third-party notices

Max Reader ships a native NSH app. The components below are part of the runtime
or its bundled JavaScript. Development tools such as Bun, Xcode and the Python
test suite are not shipped.

| Component | Version | License | Bundled as | License text |
| --- | --- | --- | --- | --- |
| NSH | 0.8.1 | Apache-2.0 | native macOS host and QuickJS runtime in the `.app` | `nsh/vendor` does not carry it; see <https://github.com/longbridge/nsh> |
| PDF.js | 5.x (vendored build) | Apache-2.0 | `nsh/vendor/pdf.mjs`, `pdf.worker.mjs` | `nsh/vendor/PDFJS-LICENSE` |
| Readability (Arc90, readeck port) | 2.x | Apache-2.0 | `nsh/vendor/readability.mjs` | `nsh/vendor/READABILITY-LICENSE` |
| LinkeDOM | 0.x | ISC | `nsh/vendor/readability.mjs` dependency | `nsh/vendor/LINKEDOM-LICENSE` |

Pi and fx are separate programs the user installs; they are not bundled and
their licenses come from their own distributions. The app spawns them only for
an Agent task the user starts.

The vendored files and their hashes are recorded in
`nsh/vendor/VENDOR-MANIFEST.json`; `python3 tools/migration/prepare_ts_vendors.py
--check` verifies the tree.
