# Native PDF picker proof

Command:

```sh
python3 tools/verify/pdf_picker_live.py --app "<packaged Max Reader.app>"
```

The driver launches the packaged clone with an isolated HOME and data directory, clicks the real **Add PDF** control, waits for the real NSOpenPanel window, uses the macOS Go to Folder sheet to select the generated two-page PDF, and clicks Open. It then reads the generation store directly and checks the visible imported row.

Result at the recorded run:

- Item `ci_5ztfsf1sn0c5jemmhm4g017vvk`, title `max-pdf-fixture-19914.pdf`, content type `paper`.
- Version `cv_mcjcaxf0xmzr0mz9kx05p0mq58` succeeded with media type `application/pdf`, parser `pdfjs-dist/6.5.438-legacy+nsh-ts/v1`, and 7,359 normalized characters.
- One block spans runes 0 through 7,359 on page 1.
- The packaged UI shows the imported PDF row and extracted Reader text.

Evidence: `evidence/pdf-picker-report.json`, `evidence/pdf-picker-before.png`, and `evidence/pdf-picker-after.png`.
