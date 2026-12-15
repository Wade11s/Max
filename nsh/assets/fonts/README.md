# Font assets

The seven TTF files come from these npm packages:

- `@fontsource/geist@5.3.1`: Latin normal weights 400, 500, and 600.
- `@fontsource/source-serif-4@5.3.2`: Latin normal weights 400 and 600, plus Latin italic weight 400.
- `@fontsource/geist-mono@5.3.1`: Latin normal weight 400.

The packages contain the original font outlines under the SIL Open Font License. The adjacent license files come from the same package archives.

## TTF conversion

The macOS host does not render the original WOFF2 assets. Convert the Fontsource files to TTF without changing their font names or outlines. The conversion uses fontTools 4.69.1 and Brotli 1.2.1.

Run these commands from the worktree root with the original WOFF2 files present:

```sh
python3 -m venv .scratch/parity/font-tools
.scratch/parity/font-tools/bin/pip install fonttools==4.69.1 brotli==1.2.1
.scratch/parity/font-tools/bin/python tools/verify/convert_font_assets.py nsh/assets/fonts
```

The script sets `font.flavor = None` and `font.recalcTimestamp = False`, saves each file with a `.ttf` suffix, and checks the TrueType signature. The WOFF2 files were removed after all seven TTF files passed that check. The tree keeps one font format.
