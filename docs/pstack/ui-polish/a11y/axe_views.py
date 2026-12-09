#!/usr/bin/env python3
"""axe-core on the live app, every view, both system themes.

Usage (from the repo root, on a run that corpus-acceptance already drove, before cleanup):
    python3 docs/pstack/ui-polish/a11y/axe_views.py --run-dir RUN_DIR --out docs/pstack/ui-polish/a11y/axe-after.json

Reads only. It never writes to the app's data. Exit 0 means zero violations.
"""
import argparse
import importlib.util
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
spec = importlib.util.spec_from_file_location("reader_verify", ROOT / "tools/verify/reader_verify.py")
RV = importlib.util.module_from_spec(spec)
sys.modules["reader_verify"] = RV
spec.loader.exec_module(RV)

AXE = Path.home() / ".bun/install/cache/axe-core@4.14.0@@@1/axe.min.js"
RUN = (
    "window.__axe=null; axe.run(document,{resultTypes:['violations']}).then(r=>{window.__axe=r.violations.map(v=>({"
    "id:v.id,impact:v.impact,n:v.nodes.length,target:v.nodes.slice(0,4).map(x=>x.target.join(' ')),"
    "summary:(v.nodes[0]&&v.nodes[0].failureSummary||'').slice(0,240)}))},e=>{window.__axe={error:String(e)}}); true"
)


def front(pid: int) -> None:
    # An occluded window pauses WebKit's animation clock; axe would see mid-transition colours.
    subprocess.run(["osascript", "-e",
                    f'tell application "System Events" to set frontmost of (first process whose unix id is {pid}) to true'],
                   capture_output=True, timeout=15)


def settle(app) -> None:
    time.sleep(0.6)
    try:
        app.wait("document.getAnimations().every(a => a.playState !== 'running' || "
                 "(a.effect && a.effect.getTiming().iterations === Infinity))", lambda v: v is True, 5, "settled")
    except Exception:
        pass


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-dir", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    session = RV.load_session(Path(args.run_dir))
    app = RV.attach(session, 60)
    axe = AXE.read_text()
    results: dict = {}

    out = Path(args.out)

    shots = Path(args.out).with_suffix("")
    shots.mkdir(parents=True, exist_ok=True)

    def measured_sidebar(theme: str, view: str) -> str:
        # axe composites the sidebar's translucent tint over the page colour and cannot see
        # the native vibrancy under it. Sample what is actually on screen instead.
        from PIL import Image
        path = shots / f"{theme}-{view}.png"
        app.shot(path)
        im = Image.open(path).convert("RGB")
        w, h = im.size
        px = [im.getpixel((int(w * 0.015), int(h * f))) for f in (0.55, 0.7, 0.85)]
        r, g, b = (sorted(c[i] for c in px)[1] for i in range(3))
        return f"#{r:02x}{g:02x}{b:02x}"

    def check(theme: str, view: str) -> None:
        front(session["pid"])
        settle(app)
        bg = measured_sidebar(theme, view)
        results[f"{theme}/{view}#sidebar-measured"] = bg
        app.eval("(()=>{let s=document.getElementById('axe-measured');if(!s){s=document.createElement('style');"
                 "s.id='axe-measured';document.head.appendChild(s)}"
                 f"s.textContent='.sidebar{{background-color:{bg} !important}}';return true}})()")
        if app.eval("typeof axe") != "object":
            app.eval(axe + "; true")
        app.eval(RUN)
        raw = app.wait("JSON.stringify(window.__axe)", lambda v: v not in (None, "null"), 90, f"axe {view}")
        results[f"{theme}/{view}"] = json.loads(raw)
        app.eval("document.getElementById('axe-measured')?.remove(); true")
        found = results[f"{theme}/{view}"]
        print(theme, view, [(v["id"], v["impact"], v["n"], v["target"][:2]) for v in found]
              if isinstance(found, list) else found, flush=True)
        out.write_text(json.dumps(results, indent=1, ensure_ascii=False))

    def step(theme: str, view: str, action) -> None:
        # One broken view is recorded, not allowed to hide the rest.
        try:
            action()
            check(theme, view)
        except Exception as err:  # noqa: BLE001
            results[f"{theme}/{view}"] = {"error": str(err)[:300]}
            print(theme, view, "ERROR", str(err)[:200], flush=True)
            app.eval("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true")

    def wait_for(selector: str, label: str) -> None:
        app.wait(f"!!document.querySelector({json.dumps(selector)})", lambda v: v is True, 20, label)

    try:
        for theme, dark in (("light", False), ("dark", True)):
            with RV.system_dark_mode(dark):
                app.wait("matchMedia('(prefers-color-scheme: dark)').matches", lambda v, d=dark: v is d, 15, theme)
                for view in ("today", "inbox", "timeline", "library", "notes", "insights"):
                    def go(view=view):
                        app.goto(f"#/{view}")
                        wait_for("[data-item-id], .empty-state, .notes-view, [data-chart], .chart-empty", view)
                    step(theme, view, go)
                item = {}

                def detail():
                    app.goto("#/library")
                    wait_for(".item-card", "library cards")
                    item["id"] = app.eval("document.querySelector('.item-card[data-item-id]').dataset.itemId")
                    app.click(f".item-card[data-item-id='{item['id']}']")
                    wait_for(".agent-panel", "detail panel")
                step(theme, "detail-panel", detail)

                def tags():
                    app.click("[data-action='manage-tags']")
                    wait_for("[data-testid='tag-manager']", "tag manager")
                step(theme, "tag-manager", tags)
                app.eval("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true")

                def reader():
                    app.goto(f"#/item/{item['id']}")
                    wait_for(".reading-column", "reader")
                step(theme, "reader", reader)

                def capture():
                    app.goto("#/inbox")
                    wait_for(".capture-button", "capture button")
                    app.click(".capture-button")
                    wait_for(".capture-dialog[open]", "capture dialog")
                step(theme, "capture-dialog", capture)
                # Close the way a user does, so React state follows; dialog.close() left it stuck open.
                app.eval("document.querySelector('.capture-dialog[open]')?.dispatchEvent("
                         "new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true")
                app.wait("!document.querySelector('.capture-dialog[open]')", lambda v: v is True, 10, "capture closed")
    finally:
        RV.detach(app)

    out.write_text(json.dumps(results, indent=1, ensure_ascii=False))
    lists = {k: v for k, v in results.items() if "#" not in k and isinstance(v, list)}
    errors = {k: v for k, v in results.items() if "#" not in k and not isinstance(v, list)}
    rules = sum(len(v) for v in lists.values())
    nodes = sum(x["n"] for v in lists.values() for x in v)
    print("DONE views", len(results), "violation rules", rules, "nodes", nodes, "errors", len(errors))
    return 0 if rules == 0 and not errors else 1


if __name__ == "__main__":
    sys.exit(main())
