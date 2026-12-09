# Throwaway: WCAG 2 ratio and APCA Lc (APCA-W3 0.0.98G) for text tokens on every opaque surface, both themes.
import re, sys, json
from pathlib import Path
T = Path(sys.argv[1]).read_text()
vals = {}
for name, hexv in re.findall(r'--([a-z0-9-]+): [^;]+; /\* (#[0-9a-f]{6})\b(?![0-9a-f])', T):
    vals.setdefault(name, []).append(hexv)  # first = light (:root), second = dark (media block)
theme = lambda n, i: (vals.get(n) or [None, None])[i] if len(vals.get(n) or []) > i else (vals.get(n) or [None])[0]
rgb = lambda h: [int(h[i:i+2], 16) / 255 for i in (1, 3, 5)]
def wcag(f, b):
    def L(h):
        return sum(w * (c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4) for w, c in zip((0.2126, 0.7152, 0.0722), rgb(h)))
    a, c = sorted([L(f), L(b)], reverse=True); return (a + 0.05) / (c + 0.05)
def apca(f, b):
    Y = lambda h: sum(w * c ** 2.4 for w, c in zip((0.2126729, 0.7151522, 0.0721750), rgb(h)))
    clamp = lambda y: y if y > 0.022 else y + (0.022 - y) ** 1.414
    yt, yb = clamp(Y(f)), clamp(Y(b))
    if abs(yb - yt) < 0.0005: return 0.0
    if yb > yt:
        s = (yb ** 0.56 - yt ** 0.57) * 1.14; out = 0 if s < 0.1 else s - 0.027
    else:
        s = (yb ** 0.65 - yt ** 0.62) * 1.14; out = 0 if s > -0.1 else s + 0.027
    return out * 100
TEXT = {'ink': 75, 'ink-secondary': 75, 'ink-muted': 60, 'primary-ink': 60, 'danger': 60, 'ink-subtle': 30}
BG = ['canvas', 'surface-panel', 'surface-raised', 'surface-overlay']
MEASURED = {'dark': '#252526', 'light': '#ebecee'}
rows, fails = [], []
for ti, th in ((0, 'light'), (1, 'dark')):
    for fg, lc_floor in TEXT.items():
        bgs = [(b, theme(b, ti)) for b in BG] + [('sidebar (measured)', MEASURED[th])]
        for bname, bh in bgs:
            fh = theme(fg, ti)
            if not fh or not bh: continue
            w, lc = wcag(fh, bh), abs(apca(fh, bh))
            wfloor = 3 if fg == 'ink-subtle' else 4.5
            ok = w >= wfloor and lc >= lc_floor
            rows.append((th, fg, bname, fh, bh, round(w, 2), round(lc, 1), wfloor, lc_floor, ok))
            if not ok: fails.append(rows[-1])
    for bg in ('primary', 'primary-hover', 'primary-active'):
        fh, bh = theme('on-primary', ti), theme(bg, ti)
        w, lc = wcag(fh, bh), abs(apca(fh, bh)); ok = w >= 4.5 and lc >= 60
        rows.append((th, 'on-primary', bg, fh, bh, round(w, 2), round(lc, 1), 4.5, 60, ok))
        if not ok: fails.append(rows[-1])
for r in rows: print(('PASS ' if r[-1] else 'FAIL ') + f'{r[0]:5} {r[1]:14} on {r[2]:19} {r[3]}/{r[4]}  WCAG {r[5]:5} (>= {r[7]})  APCA Lc {r[6]:5} (>= {r[8]})')
print('pairs', len(rows), 'fails', len(fails))
Path(sys.argv[2]).write_text(json.dumps({'rows': rows, 'fails': fails}, indent=1))
