#!/usr/bin/env node
// Generates frontend/src/tokens.css, the only file allowed to hold design literals.
// Colors are OKLCH, both themes from the table below. Static tokens (type, space,
// radius, shadow, motion, layout) live here too so there is one source.
//
//   node tools/design/tokens.mjs           write tokens.css and print the contrast report
//   node tools/design/tokens.mjs --check   fail when tokens.css is stale or a check fails
//   node tools/design/tokens.mjs --hex     print the canvas hex pair for cmd/reader/main.go
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = join(ROOT, "frontend/src/tokens.css");

// Hues. The accent is #5e6ad2 measured in OKLCH (L 0.567, C 0.159, h 275).
const NEUTRAL = { c: 0.004, h: 265 };
const ACCENT = { c: 0.159, h: 275 };
const DANGER = { c: 0.165, h: 25 };

const neutral = (l, a = 1) => ({ l, c: l >= 0.99 ? 0 : NEUTRAL.c, h: NEUTRAL.h, a });
const accent = (l, a = 1, c = ACCENT.c) => ({ l, c, h: ACCENT.h, a });
const danger = (l, a = 1) => ({ l, ...DANGER, a });
const white = (a) => ({ l: 1, c: 0, h: 0, a });
const black = (a) => ({ l: 0, c: 0, h: 0, a });

// [token, dark, light]. Neutral lightness follows linear-reference.md: Linear's dark
// surfaces #08090a, #0f1011, #141516 are L 0.135, 0.169, 0.191; its text steps
// #f7f8f8, #d0d6e0, #8a8f98, #62666d are L 0.979, 0.87, 0.633, 0.50.
const COLORS = [
  ["canvas", neutral(0.135), neutral(1)],
  ["surface-panel", neutral(0.169), neutral(0.982)],
  ["surface-raised", neutral(0.169), neutral(1)],
  ["surface-overlay", neutral(0.205), neutral(1)],
  ["sidebar", neutral(0.169, 0.6), neutral(0.965, 0.62)],
  ["fill-subtle", white(0.03), black(0.025)],
  ["fill-hover", white(0.05), black(0.04)],
  ["fill-selected", white(0.08), black(0.06)],
  ["fill-active", white(0.11), black(0.09)],
  ["hairline", white(0.08), black(0.09)],
  ["hairline-strong", white(0.14), black(0.15)],
  ["ring", black(0.2), black(0.03)],
  ["ink", neutral(0.979), neutral(0.276)],
  ["ink-secondary", neutral(0.87), neutral(0.37)],
  ["ink-muted", neutral(0.65), neutral(0.52)],
  // Disabled, placeholder and icon-only controls: 3:1 (non-text) on every surface.
  // Dark 0.545 and light 0.625: the sidebar as rendered (#252526 dark, #ebecee light)
  // needs them for 3:1. Checked in MEASURED below.
  ["ink-subtle", neutral(0.545), neutral(0.625)],
  ["primary", accent(0.567), accent(0.567)],
  // White text must clear 4.5:1 on hover and press too, so the dark ramp darkens on
  // interaction instead of lightening as Linear's #828fff does (white on it is ~3.3:1).
  ["primary-hover", accent(0.53), accent(0.52)],
  ["primary-active", accent(0.49), accent(0.48)],
  // Lighter accent text needs less chroma to stay inside sRGB (the check below).
  ["primary-ink", accent(0.72, 1, 0.12), accent(0.5)],
  ["primary-tint", accent(0.567, 0.16), accent(0.567, 0.1)],
  ["primary-line", accent(0.567, 0.5), accent(0.567, 0.45)],
  ["on-primary", neutral(1), neutral(1)],
  ["on-primary-line", white(0.35), white(0.4)],
  ["focus", accent(0.62), accent(0.567)],
  // Light 0.545, not 0.55: error text on the light sidebar as rendered needs it for 4.5:1.
  ["danger", danger(0.7), danger(0.545)],
  ["danger-line", danger(0.7, 0.45), danger(0.55, 0.4)],
  ["danger-tint", danger(0.6, 0.12), danger(0.55, 0.07)],
  // Charts: one accent series per chart, every other series neutral (linear-reference.md,
  // project progress chart). Both clear 3:1 (WCAG non-text) on the card surface.
  // Focus sits clearly apart from context in lightness too, so grayscale still separates them.
  ["chart-focus", accent(0.7, 1, 0.13), accent(0.47)],
  ["chart-context", neutral(0.52), neutral(0.66)],
  ["chart-baseline", white(0.14), black(0.15)],
  ["backdrop", black(0.5), black(0.28)],
  ["shadow-color", black(0.36), black(0.1)],
];

// Contrast floors, WCAG 2 ratio of an opaque token against an opaque background.
const CONTRAST = [
  ["ink", "canvas", 7],
  ["ink", "surface-panel", 7],
  ["ink-secondary", "canvas", 7],
  ["ink-muted", "canvas", 4.5],
  ["ink-muted", "surface-panel", 4.5],
  ["ink-muted", "surface-overlay", 4.5],
  ["ink-subtle", "canvas", 3],
  ["ink-subtle", "surface-panel", 3],
  ["ink-subtle", "surface-overlay", 3],
  ["primary-ink", "canvas", 4.5],
  ["primary-ink", "surface-panel", 4.5],
  ["on-primary", "primary", 4.5],
  ["on-primary", "primary-hover", 4.5],
  ["on-primary", "primary-active", 4.5],
  ["chart-focus", "surface-raised", 3],
  ["chart-context", "surface-raised", 3],
  ["chart-focus", "chart-context", 1.5],
  ["danger", "canvas", 4.5],
  ["danger", "surface-panel", 4.5],
];

// The sidebar is a translucent tint over the native vibrancy material, so its rendered
// colour is not a token. These are the pixels measured on screen (screencapture -l,
// dark-1440 and light-1440 today.screen.png); text on the sidebar must clear 4.5:1 on them.
const MEASURED = [
  ["ink-muted", "sidebar as rendered", { dark: "#252526", light: "#ebecee" }, 4.5],
  ["ink", "sidebar as rendered", { dark: "#252526", light: "#ebecee" }, 4.5],
  ["danger", "sidebar as rendered", { dark: "#252526", light: "#ebecee" }, 4.5],
  ["ink-subtle", "sidebar as rendered", { dark: "#252526", light: "#ebecee" }, 3],
];

function hexLuminance(value) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const STATIC = {
  "font-ui": 'system-ui, -apple-system, "PingFang SC", "Hiragino Sans GB", "Segoe UI", sans-serif',
  "font-mono": 'ui-monospace, "SFMono-Regular", Menlo, monospace',
  // Type scale from linear-reference.md (micro to title2) plus one reading size.
  "text-micro": "11px",
  "text-mini": "12px",
  "text-small": "13px",
  "text-regular": "15px",
  "text-reading": "16px",
  "text-large": "18px",
  "text-title3": "20px",
  "text-title2": "24px",
  "leading-tight": "1.25",
  "leading-snug": "1.4",
  "leading-normal": "1.5",
  "leading-relaxed": "1.6",
  "leading-reading": "1.7",
  "weight-normal": "400",
  "weight-medium": "510",
  "weight-semibold": "590",
  "tracking-tight": "-0.011em",
  "tracking-title": "-0.018em",
  "tracking-reading": "-0.0067em",
  "tracking-caps": "0.06em",
  // Space: 4px base, with 2 and 6 for tight control interiors.
  "space-0": "2px",
  "space-1": "4px",
  "space-2": "6px",
  "space-3": "8px",
  "space-4": "12px",
  "space-5": "16px",
  "space-6": "20px",
  "space-7": "24px",
  "space-8": "32px",
  "space-9": "40px",
  "space-10": "48px",
  "space-11": "64px",
  "radius-xs": "4px",
  "radius-sm": "6px",
  "radius-md": "8px",
  "radius-lg": "12px",
  "radius-pill": "9999px",
  "radius-round": "50%",
  // Lines. The hairline drops to one device pixel on 2x screens (below).
  "hairline-width": "1px",
  "size-px": "1px",
  "accent-line": "2px",
  "focus-width": "2px",
  "focus-offset": "2px",
  "field-focus-width": "1px",
  "spinner-width": "1.5px",
  "underline-offset": "3px",
  // Control and glyph sizes. Density: compact, 30px controls and 13px UI type.
  "control-xs": "20px",
  "control-sm": "26px",
  "control-md": "30px",
  "size-dot": "6px",
  "size-icon": "14px",
  "size-icon-sm": "11px",
  "size-mark": "24px",
  // Layout.
  "sidebar-width": "216px",
  "detail-width": "344px",
  "titlebar-height": "48px",
  "measure": "34em",
  "reader-max": "760px",
  "empty-max": "480px",
  "dialog-width": "520px",
  "tag-manager-width": "780px",
  "tag-manager-max-height": "82vh",
  "viewport-height": "100vh",
  "viewport-width": "100vw",
  "toolbar-max": "560px",
  "selection-form-width": "420px",
  "edge-gap": "32px",
  "col-card": "260px",
  "col-day": "240px",
  "col-note": "220px",
  "col-age-label": "96px",
  "col-tags": "240px",
  "card-min": "158px",
  "input-stale": "64px",
  "input-view": "180px",
  "input-tag-name": "140px",
  "tag-select-max": "140px",
  "scroll-sm": "84px",
  "scroll-md": "160px",
  "scroll-lg": "180px",
  "opacity-disabled": "0.45",
  // Shadows from linear-reference.md, with the color from the theme.
  "shadow-ring": "0 0 0 var(--size-px) var(--ring)",
  "shadow-low": "0 1px 2px var(--shadow-color)",
  "shadow-medium": "0 4px 24px var(--shadow-color)",
  "shadow-high": "0 7px 32px var(--shadow-color)",
  // Motion from linear-reference.md: 100ms ease-out-quad on controls, 160ms for
  // larger changes, cubic-bezier(0.32, 0.72, 0, 1) for sheets.
  "dur-fast": "100ms",
  "dur-normal": "160ms",
  "dur-slow": "240ms",
  "dur-spin": "800ms",
  "ease-out-quad": "cubic-bezier(0.25, 0.46, 0.45, 0.94)",
  "ease-out-quart": "cubic-bezier(0.165, 0.84, 0.44, 1)",
  "ease-sheet": "cubic-bezier(0.32, 0.72, 0, 1)",
  "shift-enter": "4px",
  "scale-enter": "0.98",
};

const RETINA = { "hairline-width": "0.5px" };
const REDUCED = {
  "dur-fast": "0ms",
  "dur-normal": "0ms",
  "dur-slow": "0ms",
  "shift-enter": "0px",
  "scale-enter": "1",
};

// OKLCH to linear sRGB (Björn Ottosson's matrices).
function linear({ l, c, h }) {
  const r = (h * Math.PI) / 180;
  const a = c * Math.cos(r);
  const b = c * Math.sin(r);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}

const encode = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);

function hex(color) {
  const channels = linear(color).map((x) => Math.round(Math.min(1, Math.max(0, encode(x))) * 255));
  if (color.a < 1) {
    channels.push(Math.round(color.a * 255));
  }
  return "#" + channels.map((x) => x.toString(16).padStart(2, "0")).join("");
}

function luminance(color) {
  const [r, g, b] = linear(color).map((x) => Math.min(1, Math.max(0, x)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const css = ({ l, c, h, a }) => {
  const body = `${+l.toFixed(3)} ${+c.toFixed(3)} ${h}`;
  return a < 1 ? `oklch(${body} / ${a})` : `oklch(${body})`;
};

function problems() {
  const found = [];
  for (const [name, ...themes] of COLORS) {
    for (const color of themes) {
      if (linear(color).some((x) => x < -1e-4 || x > 1 + 1e-4)) {
        found.push(`${name}: ${css(color)} is outside sRGB`);
      }
    }
  }
  const byName = Object.fromEntries(COLORS.map(([name, dark, light]) => [name, { dark, light }]));
  const report = [];
  for (const [fg, bg, floor] of CONTRAST) {
    for (const theme of ["dark", "light"]) {
      const a = luminance(byName[fg][theme]);
      const b = luminance(byName[bg][theme]);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      report.push(`${theme.padEnd(5)} ${fg} on ${bg}: ${ratio.toFixed(2)} (floor ${floor})`);
      if (ratio < floor) {
        found.push(`${theme} ${fg} on ${bg} is ${ratio.toFixed(2)}, below ${floor}`);
      }
    }
  }
  for (const [fg, label, pixels, floor] of MEASURED) {
    for (const theme of ["dark", "light"]) {
      const a = luminance(byName[fg][theme]);
      const b = hexLuminance(pixels[theme]);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      report.push(`${theme.padEnd(5)} ${fg} on ${label} ${pixels[theme]}: ${ratio.toFixed(2)} (floor ${floor})`);
      if (ratio < floor) {
        found.push(`${theme} ${fg} on ${label} ${pixels[theme]} is ${ratio.toFixed(2)}, below ${floor}`);
      }
    }
  }
  return { found, report };
}

const block = (entries, indent = "  ") =>
  entries.map(([name, value, note]) => `${indent}--${name}: ${value};${note ? ` /* ${note} */` : ""}`).join("\n");

function render() {
  const theme = (index) => COLORS.map(([name, ...values]) => [name, css(values[index]), hex(values[index])]);
  return `/* Generated by tools/design/tokens.mjs. Do not edit; change the generator and rerun it. */

:root,
::backdrop {
  color-scheme: light dark;
${block(Object.entries(STATIC))}
${block(theme(1))}
}

@media (prefers-color-scheme: dark) {
  :root,
  ::backdrop {
${block(theme(0), "    ")}
  }
}

@media (min-resolution: 2dppx) {
  :root,
  ::backdrop {
${block(Object.entries(RETINA), "    ")}
  }
}

@media (prefers-reduced-motion: reduce) {
  :root,
  ::backdrop {
${block(Object.entries(REDUCED), "    ")}
  }
}
`;
}

const args = new Set(process.argv.slice(2));
const { found, report } = problems();
if (args.has("--hex")) {
  const canvas = COLORS.find(([name]) => name === "canvas");
  console.log(`light-dark(${hex(canvas[2])}, ${hex(canvas[1])})`);
  process.exit(0);
}
const next = render();
if (args.has("--check")) {
  let current = "";
  try {
    current = readFileSync(OUT, "utf8");
  } catch {
    found.push("frontend/src/tokens.css is missing");
  }
  if (current && current !== next) {
    found.push("frontend/src/tokens.css is stale: run node tools/design/tokens.mjs");
  }
} else {
  writeFileSync(OUT, next);
  console.log(report.join("\n"));
}
if (found.length > 0) {
  console.error(found.join("\n"));
  process.exit(1);
}
console.log(args.has("--check") ? "tokens.css is current" : "wrote frontend/src/tokens.css");
