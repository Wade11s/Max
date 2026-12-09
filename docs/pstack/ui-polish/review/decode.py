#!/usr/bin/env python3
"""Decode blind ranks from REVIEW-v2-*.md with key-v2.json. Rerun: python3 decode.py"""
import json, re
from pathlib import Path
key = json.loads(Path('key-v2.json').read_text())
rows = {}
for f in sorted(Path('.').glob('REVIEW-v2-*.md')):
    judge = f.stem.replace('REVIEW-v2-', '')
    for m in re.finditer(r'\|\s*(?:sets/|pairs/)?([a-z-]+)-([A-D])\.jpg\s*\|(.*)\|\s*$', f.read_text(), re.M):
        screen, L, rest = m.groups()
        cells = [c.strip() for c in rest.split('|')]
        rank = cells[-1]
        k = key['pairs'].get(screen) if screen in key['pairs'] else key.get(screen)
        if not k or L not in k: continue
        rows.setdefault(screen, {}).setdefault(k[L], {})[judge] = rank
out = ['| screen | design | ' + ' | '.join(sorted({j for s in rows.values() for d in s.values() for j in d})) + ' |']
judges = sorted({j for s in rows.values() for d in s.values() for j in d})
out.append('|' + '---|' * (2 + len(judges)))
firsts = {}
for s in rows:
    for d, r in sorted(rows[s].items()):
        out.append(f'| {s} | {d} | ' + ' | '.join(r.get(j, '') for j in judges) + ' |')
        for j in judges:
            v = r.get(j, '')
            if v.startswith('1') or v == 'pick': firsts.setdefault(d, []).append(f'{s}/{j}')
out.append('')
out.append('First places (incl. ties and pair picks):')
for d, l in sorted(firsts.items()): out.append(f'- {d}: {len(l)} ({", ".join(l)})')
Path('decoded.md').write_text('\n'.join(out) + '\n'); print('\n'.join(out))
