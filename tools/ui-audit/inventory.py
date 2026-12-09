"""Interaction inventory of the running Reader app.

Usage: python3 tools/ui-audit/inventory.py --run-dir <run> --out <dir> [--label base]

Attaches to a launched verify-reader run (read-only: it navigates and opens dialogs, it never
submits a form). For every view it lists each interactive element: role, accessible name, tab
position, keyboard reachability, and which state rules apply to it. State rules are the CSS rules
whose selector, with the state pseudo-class removed, matches the element. They are declared
differences, read from the live stylesheets, not forced pseudo-states.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "verify"))
import reader_verify as RV  # noqa: E402

VIEWS = ["today", "inbox", "timeline", "library", "notes"]
# (name, route, button text) for dialogs opened from a view. Missing triggers are reported.
# (name, route, trigger selector, close selector inside the dialog)
DIALOGS = [
    ("capture-dialog", "#/today", ".capture-button", "[aria-label='Close capture']"),
    ("tag-manager", "#/library", "button:is([data-action='manage-tags'], .manage-tags)", ""),
]
NO_ACTIVE_ROLES = {"textbox", "combobox", "checkbox", "radio", "slider", "switch"}

SCAN_JS = r"""(() => {
const ROOTSEL = arguments_root;
const SEL = 'a[href],button,input,select,textarea,summary,[tabindex],[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=switch],[role=radio],[contenteditable=true]';
const STATES = {hover: ':hover', focus: ':focus-visible', active: ':active', disabled: ':disabled', loading: '[aria-busy="true"]'};
const rules = [];
const walk = (list) => { for (const r of list) {
  if (r.selectorText) { rules.push(r); continue; }
  if (r.media && !matchMedia(r.media.mediaText).matches) continue;
  if (r.cssRules) walk(r.cssRules); } };
for (const s of document.styleSheets) { try { walk(s.cssRules); } catch (e) {} }
const byState = {}; for (const k of Object.keys(STATES)) byState[k] = [];
const busyRe = /\[aria-busy=("|')?true("|')?\]/g;
for (const r of rules) for (const part of r.selectorText.split(',')) {
  for (const [k, p] of Object.entries(STATES)) {
    const hit = k === 'loading' ? busyRe.test(part) : part.includes(p);
    busyRe.lastIndex = 0;
    if (!hit) continue;
    let base = k === 'loading' ? part.replace(busyRe, '') : part.split(p).join('');
    base = base.replace(/:not\(\s*\)/g, '').replace(/::?(before|after|placeholder|marker)\b/g, '').trim() || '*';
    const props = [...r.style].filter(n => !n.startsWith('--') || true);
    byState[k].push({ base, props });
  }
}
const implicit = (el) => { const t = el.tagName.toLowerCase();
  if (t === 'a') return 'link'; if (t === 'button' || t === 'summary') return 'button';
  if (t === 'select') return 'combobox'; if (t === 'textarea') return 'textbox';
  if (t === 'input') { const ty = (el.type || 'text'); return ty === 'checkbox' ? 'checkbox' : ty === 'radio' ? 'radio' : ty === 'range' ? 'slider' : ty === 'button' || ty === 'submit' ? 'button' : 'textbox'; }
  return el.isContentEditable ? 'textbox' : 'generic'; };
const nameOf = (el) => {
  const al = el.getAttribute('aria-label'); if (al && al.trim()) return al.trim();
  const lb = el.getAttribute('aria-labelledby'); if (lb) { const t = lb.split(/\s+/).map(id => (document.getElementById(id) || {}).textContent || '').join(' ').trim(); if (t) return t; }
  if (el.labels && el.labels.length) { const t = [...el.labels].map(l => l.textContent).join(' ').trim(); if (t) return t; }
  const t = (el.innerText || '').trim().replace(/\s+/g, ' '); if (t) return t.slice(0, 60);
  return (el.getAttribute('title') || el.getAttribute('placeholder') || el.getAttribute('alt') || '').trim();
};
const visible = (el) => { if (el.closest('dialog:not([open]), [hidden], [inert]')) return false; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
const root = ROOTSEL ? document.querySelector(ROOTSEL) : document;
if (!root) return JSON.stringify({ error: 'root not found: ' + ROOTSEL });
const els = [...root.querySelectorAll(SEL)].filter(visible);
const reachable = els.filter(el => !el.disabled && el.tabIndex >= 0);
const order = [...reachable.filter(e => e.tabIndex > 0).sort((a, b) => a.tabIndex - b.tabIndex), ...reachable.filter(e => e.tabIndex === 0)];
const canDisable = (el) => ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName);
const rows = els.map(el => {
  const st = {};
  for (const k of Object.keys(STATES)) {
    if (k === 'disabled' && !canDisable(el)) { st[k] = 'n/a'; continue; }
    if ((k === 'hover' || k === 'active') && el.disabled) { st[k] = 'n/a (disabled)'; continue; }
    if (k === 'loading' && !(el.tagName === 'BUTTON' || el.getAttribute('role') === 'button')) { st[k] = 'n/a'; continue; }
    if (k === 'active' && ['textbox','combobox','checkbox','radio','slider','switch'].includes(el.getAttribute('role') || implicit(el))) { st[k] = 'n/a'; continue; }
    const props = new Set();
    for (const r of byState[k]) { try { if (el.matches(r.base)) r.props.forEach(p => props.add(p)); } catch (e) {} }
    st[k] = [...props].filter(p => !p.startsWith('--')).sort().join(' ');
  }
  const r = el.getBoundingClientRect();
  return { cls: String(el.className || '').slice(0, 60), tag: el.tagName.toLowerCase(), role: el.getAttribute('role') || implicit(el), name: nameOf(el), action: el.dataset.action || '', tab: order.indexOf(el) >= 0 ? order.indexOf(el) + 1 : null, reachable: order.indexOf(el) >= 0, disabled: !!el.disabled, rect: [r.x, r.y, r.width, r.height].map(Math.round), states: st };
});
const text = (s) => [...document.querySelectorAll(s)].filter(visible).map(e => (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 120));
return JSON.stringify({ hash: location.hash, w: innerWidth, h: innerHeight, rows,
  empty: text('.empty, .empty-state, [data-empty]'), errors: text('[role=alert], .error, .error-state, [data-error]'), busy: text('[aria-busy="true"]') });
})()"""


def scan(run, root: str = "") -> dict:
    raw = run.eval(SCAN_JS.replace("arguments_root", json.dumps(root)))
    return json.loads(raw)


def settle(run) -> None:
    """Wait for idle, no busy main, and an interactive-element count stable across 3 polls."""
    import time
    run.auto.call("idle", {"window": run.window, "timeout": 5000})
    probe = ("(document.querySelector('main[aria-busy=\"true\"]') ? -1 : "
             "document.querySelectorAll('button,a[href],input,select,textarea').length)")
    last, same, deadline = None, 0, time.time() + 10
    while time.time() < deadline:
        n = run.eval(probe)
        same = same + 1 if (n == last and n != -1) else 0
        last = n
        if same >= 2:
            return
        time.sleep(0.15)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run-dir", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--label", default="base")
    args = ap.parse_args()
    session = RV.load_session(Path(args.run_dir))
    run = RV.attach(session, 30)
    result = {"label": args.label, "gitHead": session.get("gitHead"), "appSha256": session.get("appSha256"), "views": {}}
    try:
        # Reset React state left by any earlier session (a natively closed dialog keeps its flag).
        run.eval("location.hash = '#/today'; location.reload(); true")
        run.wait("document.documentElement.dataset.appReady === 'true' && document.readyState === 'complete'", bool, 20, "reload")
        settle(run)
        for view in VIEWS:
            run.goto(f"#/{view}")
            settle(run)
            result["views"][view] = scan(run)
        run.goto("#/library")
        settle(run)
        item = run.eval("(document.querySelector('[data-item-id]')||{dataset:{}}).dataset.itemId || ''")
        if item:
            run.goto(f"#/item/{item}")
            settle(run)
            result["views"]["reader"] = scan(run)
        for name, route, trigger, close in DIALOGS:
            run.goto(route)
            settle(run)
            opened = run.eval(
                "(() => { let b = document.querySelector(" + json.dumps(trigger) + ");"
                " if (!b) b = [...document.querySelectorAll('button')].find(x => (x.innerText||'').trim() === 'Manage tags');"
                " if (!b) return false; b.focus(); b.click(); return true; })()"
            )
            if not opened:
                result["views"][name] = {"error": f"trigger {trigger!r} not found on {route}"}
                continue
            try:
                run.wait("!!document.querySelector('dialog[open]')", bool, 5, f"open {name}")
            except Exception as err:  # noqa: BLE001
                result["views"][name] = {"error": f"dialog did not open: {err}"}
                continue
            settle(run)
            result["views"][name] = scan(run, "dialog[open]")
            result["views"][name]["focusOnOpen"] = run.eval("(document.activeElement && (document.activeElement.getAttribute('aria-label') || document.activeElement.innerText || document.activeElement.tagName) || '').trim().slice(0,40)")
            closer = close or "button[aria-label^='Close']"
            run.eval("(() => { const d = document.querySelector('dialog[open]'); const c = d && d.querySelector(" + json.dumps(closer) + "); if (c) { c.click(); return 'button'; } const t = d.querySelector('input,button') || d; t.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true})); return 'escape'; })()")
            settle(run)
            result["views"][name]["focusAfterClose"] = run.eval("(document.activeElement && (document.activeElement.getAttribute('aria-label') || document.activeElement.innerText || document.activeElement.tagName) || '').trim().slice(0,40)")
            result["views"][name]["stillOpen"] = run.eval("!!document.querySelector('dialog[open]')")
    finally:
        RV.detach(run)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / f"inventory-{args.label}.json").write_text(json.dumps(result, indent=1, ensure_ascii=False))
    (out / f"inventory-{args.label}.md").write_text(render(result))
    gaps = summary(result)
    print(json.dumps({"ok": True, "views": {k: len(v.get("rows", [])) for k, v in result["views"].items()}, "gaps": gaps}, indent=1))
    return 0


GAP_KEYS = ("unnamed", "unreachable", "hover", "focus", "active", "disabled", "loading")


def summary(result: dict) -> dict:
    g = {k: 0 for k in GAP_KEYS}
    g["elements"] = 0
    for v in result["views"].values():
        for r in v.get("rows", []):
            g["elements"] += 1
            g["unnamed"] += not r["name"]
            g["unreachable"] += not r["reachable"] and not r["disabled"]
            for k in ("hover", "focus", "active", "disabled", "loading"):
                g[k] += r["states"][k] == ""
    return g


def cell(v: str) -> str:
    return v.replace("|", "/") if v else " "


def render(result: dict) -> str:
    lines = [f"# Interaction inventory ({result['label']})", "",
             f"git `{result['gitHead']}`, app sha `{str(result['appSha256'])[:12]}`. Generated by `tools/ui-audit/inventory.py`.",
             "", "A blank cell is a gap: no accessible name, not keyboard reachable, or no declared state rule. `n/a` means the state does not apply to that element.",
             "", "## Gap totals", "", "| " + " | ".join(["elements", *GAP_KEYS]) + " |", "|" + " --- |" * (len(GAP_KEYS) + 1)]
    g = summary(result)
    lines.append("| " + " | ".join(str(g[k]) for k in ["elements", *GAP_KEYS]) + " |")
    for view, v in result["views"].items():
        lines += ["", f"## {view}", ""]
        if "error" in v:
            lines.append(f"Not scanned: {v['error']}.")
            continue
        lines.append(f"Viewport {v['w']} x {v['h']}. Empty-state text: {v['empty'] or 'none visible'}. Error text: {v['errors'] or 'none visible'}. Busy: {v['busy'] or 'none'}.")
        if "focusOnOpen" in v:
            lines.append(f"\nFocus on open: `{v['focusOnOpen']}`. Focus after close: `{v['focusAfterClose']}`. Still open after close: {v['stillOpen']}.")
        lines += ["", "| tab | role | name | action | reachable | hover | focus-visible | active | disabled | loading |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
        for r in v["rows"]:
            s = r["states"]
            lines.append("| " + " | ".join([
                str(r["tab"] or " "), r["role"], cell(r["name"]), cell(r["action"]),
                "yes" if r["reachable"] else ("disabled" if r["disabled"] else " "),
                cell(s["hover"]), cell(s["focus"]), cell(s["active"]), cell(s["disabled"]), cell(s["loading"])]) + " |")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    sys.exit(main())
