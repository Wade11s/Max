#!/usr/bin/env python3
"""Blind review sheets, v2.
v1 was invalid: round3 'dark' shots were light (shoot.py passed no dark flag and the system was light),
triptych2 'linear' slots were the linear.app marketing page, and old red corner badges leaked letters.
v2: round3b (system dark mode forced, 24/24 dark facts true), Linear slots from this round's in-app shots
(dark only: light quads are 3-way and say so), corner badges masked."""
import json, random, shutil
from pathlib import Path
from PIL import Image, ImageDraw
MAX = Path('/Users/hwj/Desktop/SI/Max'); WT = MAX / '.worktrees/arena-ui-graft'
TRI = MAX / '.scratch/ui-redesign-evidence/triptych2'
KEY2 = json.loads((MAX / '.scratch/triptych2-key.json').read_text())
R3 = MAX / '.scratch/ui-redesign-evidence/round3b'
LIN = WT / '.scratch/ui-polish/linear/shots'
LINMAP = {'today': 'inbox-1440.png', 'library': 'projects-1440.png', 'reader-mixed': 'issue-detail.png', 'capture-dialog': 'create-dialog.png'}
PK = Path('/private/tmp/ui-review-packet-v2'); shutil.rmtree(PK, ignore_errors=True); (PK / 'sets').mkdir(parents=True); (PK / 'pairs').mkdir()
SIZE = (1600, 1005)
def fit(p, mask=False):
    im = Image.open(p).convert('RGB')
    if mask:  # old badge sits in the top-left ~48x36 px
        c = im.getpixel((60, 40)); ImageDraw.Draw(im).rectangle((0, 0, 52, 40), fill=c)
    im.thumbnail(SIZE); pad = Image.new('RGB', SIZE, (128, 128, 128)); pad.paste(im, ((SIZE[0]-im.width)//2, (SIZE[1]-im.height)//2)); return pad
rng = random.Random(20261209); key = {}
for name, letters in KEY2.items():
    theme, view = name.split('-', 1)
    src = {('previous-graft' if who == 'new' else who): (TRI / f'{name}-{L}.jpg', True) for L, who in letters.items() if who != 'linear'}
    src['round3'] = (R3 / f'{theme}-1440' / f'{view}.png', False)
    if theme == 'dark': src['linear'] = (LIN / LINMAP[view], False)
    order = sorted(src); rng.shuffle(order); key[name] = {}
    for L, who in zip('ABCD', order):
        fit(*src[who]).save(PK / 'sets' / f'{name}-{L}.jpg', quality=88); key[name][L] = who
rng2 = random.Random(9122026); key['pairs'] = {}
for name, (ours, lin) in {'chart': (WT / 'docs/pstack/ui-polish/verify/13-insights.png', LIN / 'project-chart-rest.png'), 'agent-streaming': (WT / 'docs/pstack/ui-polish/verify/06-running.png', LIN / 'agent-streaming.png')}.items():
    order = [('round3', ours), ('linear', lin)]; rng2.shuffle(order); key['pairs'][name] = {}
    for L, (who, p) in zip('AB', order):
        fit(p).save(PK / 'pairs' / f'{name}-{L}.jpg', quality=88); key['pairs'][name][L] = who
(WT / '.scratch/ui-polish/review-key-v2.json').write_text(json.dumps(key, indent=1))
print('sets', len(list((PK / 'sets').glob('*.jpg'))), 'pairs', len(list((PK / 'pairs').glob('*.jpg'))))
