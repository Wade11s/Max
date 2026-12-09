#!/usr/bin/env python3
"""500-row Inbox scroll frame times and Insights render time, in the app's WKWebView.

Usage: python3 docs/pstack/ui-polish/bench/bench.py --runs 5 --out docs/pstack/ui-polish/bench/bench.json
Each run: fresh launch, seed 500 items (e2e SeedWorkflowData), Load more through the real button
until the rows are on screen, scroll 3 s while sampling rAF intervals, then time Insights.
"""
import argparse, importlib.util, json, statistics, subprocess, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
spec = importlib.util.spec_from_file_location("reader_verify", ROOT / "tools/verify/reader_verify.py")
RV = importlib.util.module_from_spec(spec); sys.modules["reader_verify"] = RV; spec.loader.exec_module(RV)

SCROLL = """window.__bench=null;(()=>{const s=document.scrollingElement;s.scrollTop=0;const top0=s.scrollTop;
const t=[];let last=null;const end=performance.now()+3000;
function f(now){if(last!==null)t.push(now-last);last=now;s.scrollTop+=40;if(s.scrollTop+innerHeight>=s.scrollHeight-2)s.scrollTop=0;
if(now<end)requestAnimationFrame(f);else window.__bench={intervals:t,scrollHeight:s.scrollHeight,moved:s.scrollTop!==top0||t.length>0,
rows:document.querySelectorAll('.reading-row').length};}requestAnimationFrame(f);})();true"""
INSIGHTS = """window.__ins=null;(()=>{const t0=performance.now();location.hash='#/insights';
function w(){if(document.querySelector('[data-chart]')){requestAnimationFrame(()=>requestAnimationFrame(()=>{
window.__ins={ms:performance.now()-t0,charts:document.querySelectorAll('[data-chart]').length}}));}else requestAnimationFrame(w);}
requestAnimationFrame(w);})();true"""


def front(pid):
    subprocess.run(["osascript", "-e", f'tell application "System Events" to set frontmost of (first process whose unix id is {pid}) to true'],
                   capture_output=True, timeout=15)


def one(i):
    launched = RV.command_launch(argparse.Namespace(
        app=str(RV.DEFAULT_APP), root=str(RV.DEFAULT_ROOT), run_id=f"bench{i}-{int(time.time())}", timeout=45))
    run_dir = Path(launched["runDir"])
    session = RV.load_session(run_dir)
    app = RV.attach(session, 900)
    out = {"run": i}
    try:
        # The seed finishes and archives part of what it writes (about 60% stays in Inbox),
        # so seed enough for Inbox to hold at least 500 rows, then load exactly that many.
        seeded = app.go("ReadingService.SeedWorkflowData", 900, timeout=900)
        out["seeded"] = seeded["Total"]
        app.goto("#/inbox")
        app.wait("document.querySelectorAll('.reading-row').length", lambda v: (v or 0) > 0, 30, "rows")
        clicks = 0
        while (app.eval("!!document.querySelector('.more-button')") and clicks < 30
               and app.eval("document.querySelectorAll('.reading-row').length") < 500):
            before = app.eval("document.querySelectorAll('.reading-row').length")
            app.click(".more-button"); clicks += 1
            app.wait("document.querySelectorAll('.reading-row').length", lambda v, b=before: v > b, 30, "more rows")
        out["loadMoreClicks"] = clicks
        front(session["pid"]); time.sleep(0.8)
        app.eval(SCROLL)
        b = json.loads(app.wait("JSON.stringify(window.__bench)", lambda v: v not in (None, "null"), 20, "scroll"))
        if b["rows"] < 500:
            raise RuntimeError(f"only {b['rows']} rows on screen; this run would not measure a 500-row list")
        iv = sorted(b["intervals"])
        out.update(rows=b["rows"], scrollHeight=b["scrollHeight"], frames=len(iv),
                   medianFrameMs=round(statistics.median(iv), 2), p95FrameMs=round(iv[int(len(iv) * 0.95)], 2),
                   fps=round(1000 / statistics.mean(iv), 1), longFrames=sum(1 for x in iv if x > 20))
        ins = []
        for _ in range(5):
            app.goto("#/library"); time.sleep(0.4); front(session["pid"])
            app.eval(INSIGHTS)
            r = json.loads(app.wait("JSON.stringify(window.__ins)", lambda v: v not in (None, "null"), 20, "insights"))
            ins.append(round(r["ms"], 1)); out["charts"] = r["charts"]
        out["insightsMs"] = ins
    finally:
        RV.detach(app)
        RV.command_cleanup(argparse.Namespace(run_dir=str(run_dir), timeout=30))
    print(json.dumps(out), flush=True)
    return out


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--runs", type=int, default=5); ap.add_argument("--out", required=True)
    a = ap.parse_args()
    runs = [one(i) for i in range(a.runs)]
    med = lambda k: statistics.median(r[k] for r in runs)
    allins = [x for r in runs for x in r["insightsMs"]]
    summary = {"runs": runs, "fpsMedian": med("fps"), "fpsRange": [min(r["fps"] for r in runs), max(r["fps"] for r in runs)],
               "p95FrameMsMedian": med("p95FrameMs"), "insightsMsMedian": statistics.median(allins),
               "insightsMsRange": [min(allins), max(allins)]}
    Path(a.out).write_text(json.dumps(summary, indent=1))
    print(json.dumps({k: v for k, v in summary.items() if k != "runs"}))


if __name__ == "__main__":
    main()
