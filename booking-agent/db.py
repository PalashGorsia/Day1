"""Tiny CSV 'database'. Every table is data/<table>.csv.
Writes are atomic (temp file + rename) and guarded by a lock.
To move to a real database later, only this file needs to change."""
import csv
import os
import tempfile
import threading

from config import DATA_DIR

lock = threading.RLock()


def _path(table: str):
    return DATA_DIR / f"{table}.csv"


def fieldnames(table: str) -> list[str]:
    with open(_path(table), newline="", encoding="utf-8") as f:
        return next(csv.reader(f))


def read(table: str) -> list[dict]:
    with lock, open(_path(table), newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def write(table: str, rows: list[dict], fields: list[str] | None = None) -> None:
    fields = fields or fieldnames(table)
    with lock:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=DATA_DIR, suffix=".tmp")
        with os.fdopen(fd, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore", restval="")
            w.writeheader()
            w.writerows(rows)
        os.replace(tmp, _path(table))


def find(table: str, **filters) -> list[dict]:
    return [r for r in read(table)
            if all(str(r.get(k, "")).lower() == str(v).lower() for k, v in filters.items())]


def get(table: str, key: str, value: str) -> dict | None:
    rows = find(table, **{key: value})
    return rows[0] if rows else None


def insert(table: str, row: dict) -> dict:
    with lock:
        rows = read(table)
        rows.append({k: str(v) for k, v in row.items()})
        write(table, rows)
    return row


def update(table: str, key: str, value: str, changes: dict) -> dict | None:
    with lock:
        rows = read(table)
        hit = None
        for r in rows:
            if r[key].lower() == str(value).lower():
                r.update({k: str(v) for k, v in changes.items()})
                hit = r
        if hit:
            write(table, rows)
        return hit


def next_id(table: str, key: str, prefix: str, width: int) -> str:
    nums = [int(r[key][len(prefix):]) for r in read(table)
            if r[key].startswith(prefix) and r[key][len(prefix):].isdigit()]
    return f"{prefix}{(max(nums) + 1 if nums else 1):0{width}d}"
