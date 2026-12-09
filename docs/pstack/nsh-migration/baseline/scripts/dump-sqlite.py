#!/usr/bin/env python3
"""Dump a Reader SQLite database read-only in normalized form.

Usage: dump-sqlite.py <db-path> <out-dir>

Writes schema.sql, tables.json (rows sorted by primary key, BLOBs replaced
by length+sha256), and summary.json (integrity, counts, source sha256).
The source is opened with mode=ro and immutable=0; nothing is written to it.
"""
import hashlib
import json
import sqlite3
import sys
from pathlib import Path


def norm_value(v):
    if isinstance(v, bytes):
        return {"$blob": {"bytes": len(v), "sha256": hashlib.sha256(v).hexdigest()}}
    return v


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: dump-sqlite.py <db-path> <out-dir>", file=sys.stderr)
        return 2
    db_path = Path(sys.argv[1]).resolve()
    out = Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    uri = f"file:{db_path}?mode=ro"
    con = sqlite3.connect(uri, uri=True)
    con.row_factory = sqlite3.Row
    try:
        integrity = [r[0] for r in con.execute("PRAGMA integrity_check")]
        fk = [list(r) for r in con.execute("PRAGMA foreign_key_check")]
        schema_rows = con.execute(
            "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name"
        ).fetchall()
        schema_sql = "\n".join(
            (r["sql"] or f"-- {r['type']} {r['name']} (no sql)") + ";"
            for r in schema_rows
        )
        tables = {}
        counts = {}
        for r in schema_rows:
            if r["type"] != "table":
                continue
            name = r["name"]
            cols = [c[1] for c in con.execute(f"PRAGMA table_info({json.dumps(name)})")]
            pk_cols = [c[1] for c in con.execute(f"PRAGMA table_info({json.dumps(name)})") if c[5]]
            order = ", ".join(json.dumps(c) for c in pk_cols) if pk_cols else "rowid"
            rows = con.execute(f"SELECT * FROM {json.dumps(name)} ORDER BY {order}").fetchall()
            norm_rows = [[norm_value(v) for v in row] for row in rows]
            # Stable byte-order-independent sort on the JSON encoding as a tiebreak.
            norm_rows.sort(key=lambda row: json.dumps(row, sort_keys=True, ensure_ascii=False))
            tables[name] = {"columns": cols, "primaryKey": pk_cols, "rows": norm_rows}
            counts[name] = len(norm_rows)
        pragmas = {}
        for key in ("user_version", "schema_version", "application_id", "journal_mode", "encoding"):
            try:
                pragmas[key] = [r[0] for r in con.execute(f"PRAGMA {key}")]
            except sqlite3.Error as exc:  # pragma: no cover
                pragmas[key] = str(exc)
        versions = []
        if "schema_migrations" in tables:
            versions = sorted({row[0] for row in tables["schema_migrations"]["rows"]})
    finally:
        con.close()
    src_sha = hashlib.sha256(db_path.read_bytes()).hexdigest()
    (out / "schema.sql").write_text(schema_sql + "\n")
    (out / "tables.json").write_text(
        json.dumps(tables, ensure_ascii=False, indent=1, sort_keys=True) + "\n"
    )
    summary = {
        "sourceDb": str(db_path),
        "sourceSha256": src_sha,
        "sourceBytes": db_path.stat().st_size,
        "integrityCheck": integrity,
        "foreignKeyCheck": fk,
        "pragmas": pragmas,
        "schemaMigrationVersions": versions,
        "counts": counts,
        "tableCount": len(counts),
        "totalRows": sum(counts.values()),
    }
    (out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1, sort_keys=True) + "\n")
    print(json.dumps(summary, ensure_ascii=False, indent=1, sort_keys=True))
    ok = integrity == ["ok"] and fk == []
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
