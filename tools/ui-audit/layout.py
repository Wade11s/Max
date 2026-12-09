"""Layout audit of the running Reader app at 1440 and 1024, dark and light.

Usage: python3 tools/ui-audit/layout.py --run-dir <run> --label base

Attaches to a launched verify-reader run that already holds data (drive corpus-acceptance first).
Width: System Events resizes the app's own window (pid from session.json). Theme: every
`prefers-color-scheme` media rule is rewritten in the page to `all` or `not all`; this is a
measurement override, it changes which token block applies and nothing else, and it is undone
with a reload at the end. Per view it reports:
- alignLines: distinct left edges (rounded px) of visible text-bearing boxes in <main>;
- offToken: padding, margin, gap and row-gap values (px) not on the --space-* scale;
- baselineMisses: rows in flex containers whose children's first text baselines differ > 1px.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "verify"))
import reader_verify as RV  # noqa: E402

VIEWS = ["today", "inbox", "timeline", "library", "notes", "reader"]
WIDTHS = (1440, 1024)
HEIGHT = 900
THEMES = ("dark", "light")

THEME_JS = r"""((dark) => {
  if (!window.__themeRules) { window.__themeRules = []; const walk = (list) => { for (const r of list) {
    if (r.media && /prefers-color-scheme/.test(r.media.mediaText)) window.__themeRules.push([r, /dark/.test(r.media.mediaText)]);
    if (r.cssRules) walk(r.cssRules); } };
    for (const s of document.styleSheets) { try { walk(s.cssRules); } catch (e) {} } }
  for (const [r, wantsDark] of window.__themeRules) r.media.mediaText = (wantsDark === dark) ? 'all' : 'not all';
  return getComputedStyle(document.querySelector('main') || document.body).backgroundColor + ' | ' + getComputedStyle(document.body).color; })(DARK)"""

AUDIT_JS = r"""(() => {
const TOK = new Set([0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64]);
const main = document.querySelector('main'); if (!main) return JSON.stringify({ error: 'no main' });
const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > 0 && r.top < innerHeight * 3; };
const ownText = (el) => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
const all = [...main.querySelectorAll('*')].filter(vis);
const texty = all.filter(ownText);
const edges = new Map();
for (const el of texty) { const x = Math.round(el.getBoundingClientRect().left); edges.set(x, (edges.get(x) || 0) + 1); }
const off = new Map();
const PROPS = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginBottom', 'columnGap', 'rowGap'];
for (const el of all) { const s = getComputedStyle(el);
  for (const p of PROPS) { const v = parseFloat(s[p]); if (!Number.isFinite(v) || v <= 0) continue;
    if (p.startsWith('margin')) { const prev = el.style[p]; el.style[p] = 'auto'; const isAuto = parseFloat(getComputedStyle(el)[p]) === v; el.style[p] = prev; if (isAuto) continue; }
    if (!TOK.has(Math.round(v * 2) / 2)) { const k = p + ':' + (Math.round(v * 10) / 10); off.set(k, (off.get(k) || [])); if (off.get(k).length < 3) off.get(k).push(el.tagName.toLowerCase() + '.' + String(el.className).split(' ')[0]); } } }
const baselines = (el) => { const out = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: n => n.textContent.trim() ? 1 : 2 });
  let t; while ((t = w.nextNode()) && out.length < 12) { const rg = document.createRange(); rg.selectNodeContents(t);
    const fs = parseFloat(getComputedStyle(t.parentElement).fontSize);
    for (const r of rg.getClientRects()) out.push(r.bottom - fs * 0.22); }
  return out; };
const misses = [];
for (const c of all) { const s = getComputedStyle(c);
  if (!(s.display.includes('flex') && !s.flexDirection.startsWith('column'))) continue;
  const kids = [...c.children].filter(vis).filter(k => (k.innerText || '').trim());
  if (kids.length < 2) continue;
  const lines = []; for (const k of kids) { const r = k.getBoundingClientRect(); const ln = lines.find(l => r.top < l.bottom && r.bottom > l.top); if (ln) { ln.kids.push(k); ln.top = Math.min(ln.top, r.top); ln.bottom = Math.max(ln.bottom, r.bottom); } else lines.push({ top: r.top, bottom: r.bottom, kids: [k] }); }
  const line = lines.sort((a, b) => b.kids.length - a.kids.length)[0];
  const sets = line.kids.map(baselines).filter(b => b.length);
  if (sets.length < 2) continue;
  // anchor: the child with the fewest text lines; a miss is a sibling with no line within 1px of it
  sets.sort((a, b) => a.length - b.length);
  const anchor = sets[0][0];
  const spread = Math.max(...sets.slice(1).map(set => Math.min(...set.map(b => Math.abs(b - anchor)))));
  if (spread > 1 && spread < 40) misses.push({ at: c.tagName.toLowerCase() + '.' + String(c.className).split(' ')[0], spread: Math.round(spread * 10) / 10, align: s.alignItems }); }
const lines = [...edges.entries()].sort((a, b) => a[0] - b[0]);
return JSON.stringify({ hash: location.hash, w: innerWidth, alignLines: lines.length, edges: lines, texty: texty.length,
  offToken: Object.fromEntries(off), offTokenCount: off.size, baselineMisses: misses.slice(0, 40), baselineMissCount: misses.length,
  overflowX: document.documentElement.scrollWidth > innerWidth });
})()"""


def settle(run) -> None:
    run.auto.call("idle", {"window": run.window, "timeout": 5000})
    time.sleep(0.4)


def resize(pid: int, width: int, run) -> None:
    proc = f"(first process whose unix id is {pid})"
    script = (f'tell application "System Events" to tell {proc} to tell window 1 '
              f"to set {{position, size}} to {{{{0, 25}}, {{{width}, {HEIGHT}}}}}")
    err = ""
    for attempt in range(4):
        subprocess.run(["osascript", "-e", f'tell application "System Events" to set frontmost of {proc} to true'],
                       capture_output=True, text=True, timeout=15)
        time.sleep(0.3 + attempt)
        r = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=15)
        if r.returncode == 0:
            break
        err = r.stderr.strip()
    else:
        raise RuntimeError(f"resize {width} failed: {err}")
    run.wait("innerWidth", lambda v: v == width, 10, f"innerWidth {width}")
    settle(run)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run-dir", required=True)
    ap.add_argument("--label", required=True)
    ap.add_argument("--out", default=str(ROOT / "docs/pstack/ui-polish/layout"))
    args = ap.parse_args()
    session = RV.load_session(Path(args.run_dir))
    run = RV.attach(session, 30)
    result = {"label": args.label, "gitHead": session.get("gitHead"), "appSha256": session.get("appSha256"), "cells": []}
    try:
        run.goto("#/library")
        settle(run)
        item = run.eval("(document.querySelector('[data-item-id]')||{dataset:{}}).dataset.itemId || ''")
        for width in WIDTHS:
            resize(session["pid"], width, run)
            for theme in THEMES:
                bg = run.eval(THEME_JS.replace("DARK", "true" if theme == "dark" else "false"))
                for view in VIEWS:
                    run.goto(f"#/item/{item}" if view == "reader" else f"#/{view}")
                    settle(run)
                    cell = json.loads(run.eval(AUDIT_JS))
                    cell.update({"width": width, "theme": theme, "view": view, "bodyBg": bg})
                    result["cells"].append(cell)
        run.eval("location.reload(); true")
    finally:
        RV.detach(run)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / f"layout-{args.label}.json").write_text(json.dumps(result, indent=1, ensure_ascii=False))
    md = [f"# Layout audit ({args.label})", "", f"git `{result['gitHead']}`. Generated by `tools/ui-audit/layout.py`.", "",
          "| width | theme | view | align lines | off-token spacing values | baseline misses | horizontal overflow |",
          "| --- | --- | --- | --- | --- | --- | --- |"]
    for c in result["cells"]:
        md.append(f"| {c['width']} | {c['theme']} | {c['view']} | {c.get('alignLines')} | {c.get('offTokenCount')} | {c.get('baselineMissCount')} | {c.get('overflowX')} |")
    tot = lambda k: sum(c.get(k, 0) or 0 for c in result["cells"])
    md.append(f"| **total** | | | {tot('alignLines')} | {tot('offTokenCount')} | {tot('baselineMissCount')} | |")
    (out / f"layout-{args.label}.md").write_text("\n".join(md) + "\n")
    print(json.dumps({"ok": True, "alignLines": tot("alignLines"), "offToken": tot("offTokenCount"), "baselineMisses": tot("baselineMissCount")}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
