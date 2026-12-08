#!/usr/bin/env node
// Fails when a design literal appears outside frontend/src/tokens.css.
// CSS: every declaration value is checked for colors, lengths, durations and easings.
// TS/TSX: string contents are checked for colors.
// Media query preludes are not declarations, so breakpoints stay literal.
//
//   node tools/design/lint-literals.mjs
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SRC = join(ROOT, "frontend/src");
const TOKENS = join(SRC, "tokens.css");

const COLOR = [
  [/#[0-9a-f]{3,8}\b/i, "hex color"],
  [/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(/i, "color function"],
];
const CSS = [
  ...COLOR,
  [/(?<![\w-])(?:white|black|red|green|blue|gray|grey|silver)(?![\w-])/i, "named color"],
  [/(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ch|ex|pt|ms|s|vh|vw|dvh|svh|lvh|vmin|vmax)(?![\w-])/i, "length or time"],
  [/\b(?:cubic-bezier|steps)\(/i, "easing"],
];

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}

const lineOf = (text, index) => text.slice(0, index).split("\n").length;
const blank = (text) => text.replace(/[^\n]/g, " ");

const found = [];
for (const path of files(SRC)) {
  if (path === TOKENS) {
    continue;
  }
  const name = relative(ROOT, path);
  const raw = readFileSync(path, "utf8");
  if (path.endsWith(".css")) {
    const text = raw.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/@import[^;]*;/g, blank);
    for (const match of text.matchAll(/([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
      for (const [rule, kind] of CSS) {
        const hit = match[2].match(rule);
        if (hit) {
          found.push(`${name}:${lineOf(text, match.index)}: ${kind} "${hit[0]}" in ${match[1]}`);
        }
      }
    }
  } else if (/\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path)) {
    for (const match of raw.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
      for (const [rule, kind] of COLOR) {
        const hit = match[2].match(rule);
        if (hit) {
          found.push(`${name}:${lineOf(raw, match.index)}: ${kind} "${hit[0]}"`);
        }
      }
    }
  }
}

if (found.length > 0) {
  console.error(found.join("\n"));
  console.error(`${found.length} design literal(s) outside frontend/src/tokens.css`);
  process.exit(1);
}
console.log("no design literals outside frontend/src/tokens.css");
