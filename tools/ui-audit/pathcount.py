"""Path count: clicks, keystrokes and pointer travel per verify-reader feature.

Usage: python3 tools/ui-audit/pathcount.py --label base [--features a,b] [--corpus-cache DIR]

Each feature runs on a fresh launch through the unchanged driver. Every script the driver sends
is prefixed with an idempotent in-page counter, so the counts come from real DOM events:
- clicks: `click` events (capture phase), a `<select>` change counts 2 (open, pick), and a route
  change with no click in the previous 300 ms counts 1 (the nav click the driver skipped);
- keys: `keydown` events, plus the length change of each `input` event (the driver sets a value
  in one step, a person types it character by character);
- pointer px: straight-line distance between the centres of successive click targets, in CSS px.
Calls the driver makes straight to the backend (`window.mygo.call`) are not user actions and are
not counted. Counts live in sessionStorage, so they survive reloads during a drive.
"""
from __future__ import annotations

import argparse
import contextlib
import io
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "verify"))
import reader_verify as RV  # noqa: E402

FEATURES = ["capture-inbox", "reader-controls", "today-queue", "library-views", "notes-selections",
            "corpus-acceptance", "agent-summary-chat", "relations-tags", "relations-tags-perf"]

COUNTER = r"""(()=>{if(window.__pcOn)return;window.__pcOn=1;const S=sessionStorage;
const g=()=>JSON.parse(S.getItem('__pc')||'{"clicks":0,"keys":0,"px":0,"nav":0,"last":null,"lastClick":0}');
const p=o=>S.setItem('__pc',JSON.stringify(o));
const at=(el)=>{const r=el&&el.getBoundingClientRect?el.getBoundingClientRect():null;return r?[r.x+r.width/2,r.y+r.height/2]:null};
const move=(o,c)=>{if(!c)return;if(o.last)o.px+=Math.hypot(c[0]-o.last[0],c[1]-o.last[1]);o.last=c};
document.addEventListener('click',e=>{const o=g();o.clicks++;o.lastClick=Date.now();move(o,at(e.target));p(o)},true);
document.addEventListener('keydown',()=>{const o=g();o.keys++;p(o)},true);
document.addEventListener('input',e=>{const t=e.target;if(!t||t.tagName==='SELECT')return;const o=g();const n=(t.value||t.textContent||'').length;const prev=t.__pcLen||0;o.keys+=Math.max(1,Math.abs(n-prev));t.__pcLen=n;p(o)},true);
document.addEventListener('change',e=>{if(e.target&&e.target.tagName==='SELECT'){const o=g();o.clicks+=2;move(o,at(e.target));p(o)}},true);
window.addEventListener('hashchange',()=>{const o=g();if(Date.now()-o.lastClick>300){o.clicks++;o.nav++;const h=location.hash.replace(/^#\/?/,'').split('/')[0];const n=[...document.querySelectorAll('.nav-item')].find(b=>(b.innerText||'').trim().toLowerCase().startsWith(h==='item'?'reader':h));move(o,at(n));}p(o)});
})()
""".strip()


def install() -> None:
    orig = RV.H.AppRun.eval
    if getattr(orig, "_pc", False):
        return

    def eval_counted(self, script: str):
        return orig(self, "(" + COUNTER + ", (0, eval)(" + json.dumps(script) + "))")

    eval_counted._pc = True
    eval_counted.__wrapped__ = orig
    RV.H.AppRun.eval = eval_counted


def uninstall() -> None:
    cur = RV.H.AppRun.eval
    if getattr(cur, "_pc", False):
        RV.H.AppRun.eval = cur.__wrapped__


def cli(argv: list[str]) -> tuple[int, dict]:
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = RV.main(argv)
    text = buf.getvalue().strip()
    try:
        return code, json.loads(text)
    except json.JSONDecodeError:
        return code, {"raw": text[-2000:]}


def one(feature: str, label: str, cache: str, attempt: int) -> dict:
    run_id = f"pc-{label}-{feature}-{attempt}-{time.strftime('%H%M%S')}"[:60]
    code, launched = cli(["launch", "--run-id", run_id])
    if code != 0:
        return {"feature": feature, "ok": False, "error": f"launch {code}", "detail": launched}
    run_dir = launched["runDir"]
    started = time.time()
    try:
        install()
        try:
            code, drive = cli(["drive", "--run-dir", run_dir, "--feature", feature,
                               "--corpus-cache", cache, "--timeout", "900"])
        finally:
            uninstall()
        session = RV.load_session(Path(run_dir))
        run = RV.attach(session, 30)
        try:
            counts = json.loads(run.eval("sessionStorage.getItem('__pc')||'{}'") or "{}")
        finally:
            RV.detach(run)
    finally:
        cli(["cleanup", "--run-dir", run_dir])
    failed = [c["label"] + ": " + str(c.get("detail", ""))[:200] for c in drive.get("checks", []) if not c.get("ok")]
    return {"feature": feature, "ok": drive.get("ok") is True, "code": code, "attempt": attempt,
            "seconds": round(time.time() - started, 1), "checks": len(drive.get("checks", [])),
            "failed": failed, "clicks": counts.get("clicks", 0), "keys": counts.get("keys", 0),
            "pointerPx": round(counts.get("px", 0)), "hashNav": counts.get("nav", 0)}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--label", required=True)
    ap.add_argument("--features", default=",".join(FEATURES))
    ap.add_argument("--corpus-cache", default="/Users/hwj/Desktop/SI/Max/.cache/corpus")
    ap.add_argument("--out", default=str(ROOT / "docs/pstack/ui-polish/pathcount"))
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    rows = []
    for feature in args.features.split(","):
        row = one(feature, args.label, args.corpus_cache, 1)
        if not row["ok"]:
            row = {**one(feature, args.label, args.corpus_cache, 2), "firstAttempt": row}
        rows.append(row)
        print(json.dumps({k: row[k] for k in ("feature", "ok", "clicks", "keys", "pointerPx", "seconds") if k in row}), flush=True)
        (out / f"pathcount-{args.label}.json").write_text(json.dumps(rows, indent=1, ensure_ascii=False))
    md = [f"# Path count ({args.label})", "", "Generated by `tools/ui-audit/pathcount.py`. Counts are user actions the unchanged driver performs for each feature journey.", "",
          "| feature | drive ok | clicks | keys | pointer px | route changes without a click | checks |", "| --- | --- | --- | --- | --- | --- | --- |"]
    for r in rows:
        md.append(f"| {r['feature']} | {r['ok']} | {r.get('clicks')} | {r.get('keys')} | {r.get('pointerPx')} | {r.get('hashNav')} | {r.get('checks')} |")
    md.append(f"| **total** | | {sum(r.get('clicks', 0) for r in rows)} | {sum(r.get('keys', 0) for r in rows)} | {sum(r.get('pointerPx', 0) for r in rows)} | | |")
    (out / f"pathcount-{args.label}.md").write_text("\n".join(md) + "\n")
    return 0 if all(r["ok"] for r in rows) else 1


if __name__ == "__main__":
    sys.exit(main())
