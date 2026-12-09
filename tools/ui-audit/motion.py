"""Motion premise test: does WebKit run CSS motion on a visible, unoccluded Reader window?

Usage: python3 tools/ui-audit/motion.py --run-dir <run> --out <dir>

For each window condition (front = frontmost and visible; hidden = app hidden, so the window is
occluded) it runs two probes and samples every rAF frame:
- selection: a temporary 100ms background transition is injected on .nav-item and list rows
  (measurement only, removed afterwards); a nav click starts it;
- dialog: the existing Capture dialog entry animation (sheet-in) via the Capture button.
It records frame intervals, getAnimations() play states, and whether the final computed value
was reached within 1s. The hidden condition polls from Python because rAF may not tick.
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

INJECT = ("(() => { let s = document.getElementById('motion-probe'); if (!s) { s = document.createElement('style'); s.id = 'motion-probe'; document.head.appendChild(s); }"
          " s.textContent = '.nav-item, .reading-row, .today-row { transition: background-color 100ms cubic-bezier(0.25,0.46,0.45,0.94) !important; }'; return true; })()")
REMOVE = "(() => { const s = document.getElementById('motion-probe'); if (s) s.remove(); return true; })()"

ARM = r"""((sel, ms) => { window.__m = { frames: [], anims: {}, vals: [], t0: performance.now(), done: false };
 const m = window.__m; let last = m.t0;
 const tick = (now) => { m.frames.push(Math.round((now - last) * 10) / 10); last = now;
   for (const a of document.getAnimations()) { const k = (a.animationName || a.transitionProperty || 'anim'); m.anims[k] = m.anims[k] || []; if (m.anims[k].length < 40) m.anims[k].push([Math.round(now - m.t0), a.playState, Math.round((a.currentTime || 0))]); }
   const el = document.querySelector(sel); if (el) { const s = getComputedStyle(el); m.vals.push([Math.round(now - m.t0), s.backgroundColor, s.opacity, s.transform]); }
   if (now - m.t0 < ms) requestAnimationFrame(tick); else m.done = true; };
 requestAnimationFrame(tick); return true; })"""

STATE = r"""((sel) => { const el = document.querySelector(sel); if (!el) return null; const s = getComputedStyle(el);
  return { bg: s.backgroundColor, opacity: s.opacity, transform: s.transform, anims: document.getAnimations().map(a => [a.animationName || a.transitionProperty, a.playState, Math.round(a.currentTime || 0)]) }; })"""


def osa(script: str) -> None:
    subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=15)


def set_condition(pid: int, cond: str) -> None:
    proc = f"(first process whose unix id is {pid})"
    if cond == "front":
        osa(f'tell application "System Events" to set visible of {proc} to true')
        osa(f'tell application "System Events" to set frontmost of {proc} to true')
    else:
        osa(f'tell application "System Events" to set visible of {proc} to false')
    time.sleep(1.0)


def probe(run, cond: str, kind: str) -> dict:
    sel = ".nav-item.active" if kind == "selection" else "dialog[open]"
    if kind == "selection":
        run.eval(INJECT)
        run.goto("#/today")
        time.sleep(0.5)
    run.eval(f"{ARM}({json.dumps(sel)}, 1000)")
    t_action = time.time()
    if kind == "selection":
        run.eval("(() => { const b = [...document.querySelectorAll('.nav-item')].find(x => (x.innerText||'').trim().startsWith('Library')); b.click(); return true; })()")
    else:
        run.eval("(() => { document.querySelector('.capture-button').click(); return true; })()")
    polls = []
    for _ in range(12):
        time.sleep(0.1)
        polls.append([round((time.time() - t_action) * 1000), run.eval(f"{STATE}({json.dumps(sel)})")])
    m = run.eval("JSON.stringify(window.__m)")
    m = json.loads(m) if m else {}
    final = polls[-1][1]
    if kind == "dialog":
        run.eval("(() => { const c = document.querySelector(\"dialog[open] [aria-label='Close capture']\"); if (c) c.click(); return true; })()")
        time.sleep(0.4)
    else:
        run.eval(REMOVE)
    frames = m.get("frames", [])[1:]
    return {
        "condition": cond, "kind": kind, "rafFrames": len(frames),
        "frameMedianMs": sorted(frames)[len(frames) // 2] if frames else None,
        "frameMaxMs": max(frames) if frames else None,
        "animations": m.get("anims", {}), "rafValues": m.get("vals", [])[:30],
        "polls": polls, "finalAt1200ms": final,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run-dir", required=True)
    ap.add_argument("--out", default=str(ROOT / "docs/pstack/ui-polish/motion"))
    args = ap.parse_args()
    session = RV.load_session(Path(args.run_dir))
    run = RV.attach(session, 30)
    rows = []
    try:
        for cond in ("front", "hidden", "front"):
            set_condition(session["pid"], cond)
            for kind in ("selection", "dialog"):
                rows.append(probe(run, cond, kind))
        set_condition(session["pid"], "front")
    finally:
        RV.detach(run)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "motion.json").write_text(json.dumps(rows, indent=1))
    for r in rows:
        print(json.dumps({k: r[k] for k in ("condition", "kind", "rafFrames", "frameMedianMs", "frameMaxMs")},),
              "final=", json.dumps(r["finalAt1200ms"])[:200])
    return 0


if __name__ == "__main__":
    sys.exit(main())
