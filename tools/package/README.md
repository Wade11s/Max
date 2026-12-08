# Debug package

`build_app.py` produces the local debug `Max Reader.app` used by final acceptance. It does not publish, notarize, or create a disk image.

```sh
bun install --frozen-lockfile
python3 tools/package/build_app.py
python3 tools/package/verify_app.py
```

Outputs:

- `build/package/darwin-arm64/Max Reader.app`
- `build/package/asset-manifest.json`

The bundle contains the e2e executable, `Contents/Resources/libSqlitecore.dylib` from MyGo 0.11.1, `Contents/Resources/pdfium.wasm` from go-pdfium 1.21.6, and `Contents/Resources/third-party/` with `THIRD_PARTY_NOTICES.md` and the license texts.

`build_app.py` fails when the release binary links the MyGo automation plugin, when the SQLite library does not match MyGo's published darwin-arm64 hash, when the PDFium module differs from go-pdfium, when a required notice is missing, when the signature does not verify, when the bundle exceeds 250 MiB, or when the packaged executable lacks `-tags e2e`.

`verify_app.py` reruns those checks against an existing manifest, except the signature. It also builds a fresh release binary without the automation plugin.
