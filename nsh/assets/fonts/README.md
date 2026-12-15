# Font assets

The three TTF files come from `@fontsource/source-serif-4@5.3.2`: Latin normal
weights 400 and 600, plus Latin italic weight 400.

Only the reader serif is bundled. `my-theme.json`'s `font-sans` prefers Inter
Variable and then the platform UI sans, and `font-mono` the platform monospace.
The earlier Geist and Geist Mono assets were removed: no theme stack named them,
so they could never render and only cost 117 KB of bundle.

The packages contain the original font outlines under the SIL Open Font License. The adjacent license files come from the same package archives.

## TTF conversion

The macOS host does not render the original WOFF2 assets. Convert the Fontsource files to TTF without changing their font names or outlines. The conversion uses fontTools 4.69.1 and Brotli 1.2.1.

Run these commands from the worktree root with the original WOFF2 files present:

```sh
python3 -m venv .scratch/parity/font-tools
.scratch/parity/font-tools/bin/pip install fonttools==4.69.1 brotli==1.2.1
.scratch/parity/font-tools/bin/python tools/verify/convert_font_assets.py nsh/assets/fonts
```

The script sets `font.flavor = None` and `font.recalcTimestamp = False`, saves each file with a `.ttf` suffix, and checks the TrueType signature. The WOFF2 files were removed after the TTF files passed that check. The tree keeps one font format.
