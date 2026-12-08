# Third-party notices

Max Reader bundles the components below. This file and `third_party/licenses/`
ship in `Max Reader.app/Contents/Resources/third-party/`. The debug package is
built locally and is not published.

## Required notices

| Component | Version | License | Bundled as | License text |
| --- | --- | --- | --- | --- |
| MyGo | 0.11.1 | MIT | desktop shell, frontend runtime, and SQLite plugin | `licenses/mygo.txt` |
| SQLite | 3.53.4 (MyGo sqlitecore module) | Public domain | `Contents/Resources/libSqlitecore.dylib` | `licenses/sqlite.txt` |
| readeck readability (`codeberg.org/readeck/go-readability/v2`) | 2.1.3 | MIT | linked into the app binary | `licenses/readeck-readability.txt` |
| PDFium | as shipped in go-pdfium 1.21.6 | BSD-3-Clause, plus Apache-2.0 for bundled third-party components | `Contents/Resources/pdfium.wasm`, and the identical module embedded by go-pdfium | `licenses/pdfium.txt` |
| wazero | 1.12.0 | Apache-2.0 | WebAssembly runtime linked into the app binary | `licenses/wazero.txt`, `licenses/wazero-NOTICE.txt` |
| ACP Go SDK (`github.com/coder/acp-go-sdk`) | 0.20.0 | Apache-2.0 | linked into the app binary | `licenses/acp-go-sdk.txt` |

Sources: <https://github.com/egoist/mygo>, <https://sqlite.org/copyright.html>,
<https://codeberg.org/readeck/go-readability>, <https://pdfium.googlesource.com/pdfium/>,
<https://github.com/tetratelabs/wazero>, and
<https://github.com/coder/acp-go-sdk>.

PDFium's license text starts with its BSD-3-Clause notice and continues with the
Apache-2.0 license that covers bundled third-party components in the PDFium
binary. The WebAssembly module is the exact `internal/pdfium_wasm/pdfium.wasm`
file from go-pdfium 1.21.6; the same bytes are linked into the app binary. The
bundled copy is pinned and hash-checked so the asset can be audited without
disassembling the binary.

SQLite runs in MyGo's `libSqlitecore.dylib`, built from the SQLite amalgamation
by the MyGo project. SQLite itself is public domain. MyGo and its SQLite plugin
are MIT licensed.

## Other runtime components

| Component | Version | License | Bundled as | License text |
| --- | --- | --- | --- | --- |
| go-pdfium | 1.21.6 | MIT | linked into the app binary | `licenses/go-pdfium.txt` |
| purego | 0.11.1 | Apache-2.0 | linked into the app binary | `licenses/purego.txt` |
| cascadia | 1.3.3 | BSD-2-Clause | linked into the app binary | `licenses/cascadia.txt` |
| go-shiori/dom | 0.0.0-20230515143342-73569d674e1c | MIT | linked into the app binary | `licenses/go-shiori-dom.txt` |
| chardet | 0.0.0-20211120154057-b7413eaefb8f | MIT | linked into the app binary | `licenses/chardet.txt` |
| google/uuid | 1.6.0 | BSD-3-Clause | linked into the app binary | `licenses/uuid.txt` |
| dateparse | 0.2.1 | MIT | linked into the app binary | `licenses/dateparse.txt` |
| go-commons-pool/v2 | 2.1.2 | Apache-2.0 | linked into the app binary | `licenses/go-commons-pool.txt` |
| golang.org/x/net | 0.61.0 | BSD-3-Clause | linked into the app binary | `licenses/x-net.txt` |
| golang.org/x/sys | 0.49.0 | BSD-3-Clause | linked into the app binary | `licenses/x-sys.txt` |
| golang.org/x/text | 0.44.0 | BSD-3-Clause | linked into the app binary | `licenses/x-text.txt` |
| React | 19.3.1 | MIT | built frontend JavaScript in the app binary | `licenses/react.txt` |
| React DOM | 19.3.1 | MIT | built frontend JavaScript in the app binary | `licenses/react-dom.txt` |

Build, test, and development dependencies are not part of the packaged app and
are not listed here. The Go standard library and WebKit come from the Go
toolchain and macOS.
