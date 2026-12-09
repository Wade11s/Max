"""Throwaway: export real seed rows for the B-class prototype. Rerun: python3 .scratch/ui-b/export.py"""
import json, sqlite3
from pathlib import Path
HERE = Path(__file__).parent
db = sqlite3.connect('file:/tmp/max-reader-baseline/seed/reader.db?mode=ro', uri=True)
cols = 'content_id,content_type,title,author,source,reading_state,completion_kind,progress_bps,acquired_at_ms,shortlisted_at_ms,archived_at_ms,triaged_at_ms'.split(',')
items = [dict(zip(cols, r)) for r in db.execute(f'select {",".join(cols)} from content_items order by acquired_at_ms desc')]
(HERE / 'real.json').write_text(json.dumps({'items': items}, ensure_ascii=False, indent=1))
print(len(items), 'items;', sum(1 for i in items if i['shortlisted_at_ms']), 'shortlisted;', max(len(i['title']) for i in items), 'longest title')
