# Native PDF picker proof

Command:

```sh
python3 tools/verify/pdf_picker_live.py --app "<packaged Max Reader.app>"
```

The driver launches the packaged clone with an isolated HOME and data directory, clicks the real **Add PDF** control, waits for the real NSOpenPanel window, uses the macOS Go to Folder sheet to select the generated two-page PDF, and clicks Open. It then reads the generation store directly and checks the visible imported row.

Result at the recorded run:

- Item `ci_15tgc4tg6kq3tcqb7wnmwpe59x`, title `max-pdf-fixture-7559.pdf`, content type `paper`.
- Version `cv_frgzdeqwh2nk0mxa8jrsv8t0vq` succeeded with media type `application/pdf`, parser `pdfjs-dist/6.5.438-legacy+nsh-ts/v1`, and 7,359 normalized characters.
- The normalized text SHA-256 is `56c36e9311e13b9a05f8581920f8f7198a537d4968947eb4b61ba9ec1b735bab`. One block spans runes 0 through 7,359 on page 1, and the report records its extracted text prefix.
- The packaged UI shows the imported PDF row and extracted Reader text.

Evidence: `evidence/pdf-picker-report.json`, `evidence/pdf-picker-before.png`, and `evidence/pdf-picker-after.png`.
