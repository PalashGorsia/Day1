"""Conversation sessions and their visible message history."""
from __future__ import annotations

import json
import uuid
from typing import Optional

from database.connection import get_connection


def create_session(business_type: Optional[str]) -> dict:
    sid = uuid.uuid4().hex
    with get_connection(write=True) as conn:
        conn.execute("INSERT INTO conversation_sessions(id, business_type, title) VALUES (?,?,?)",
                     (sid, business_type, "New conversation"))
    return get_session(sid)


def get_session(session_id: str) -> Optional[dict]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM conversation_sessions WHERE id=?", (session_id,)).fetchone()
    return dict(row) if row else None


def list_sessions(limit: int = 30) -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT s.*, (SELECT COUNT(*) FROM conversation_messages m WHERE m.session_id=s.id) AS message_count
               FROM conversation_sessions s ORDER BY s.updated_at DESC, s.created_at DESC LIMIT ?""", (limit,)).fetchall()
    return [dict(r) for r in rows]


def add_message(session_id: str, role: str, content: str, meta: Optional[dict] = None) -> None:
    with get_connection(write=True) as conn:
        conn.execute("INSERT INTO conversation_messages(session_id, role, content, meta) VALUES (?,?,?,?)",
                     (session_id, role, content, json.dumps(meta, default=str) if meta else None))
        if role == "user":
            conn.execute(
                """UPDATE conversation_sessions SET title = CASE WHEN title='New conversation' THEN substr(?,1,60) ELSE title END,
                   updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=?""", (content, session_id))


def update_session(session_id: str, business_type: Optional[str] = None, last_booking_id: Optional[str] = None) -> None:
    with get_connection(write=True) as conn:
        conn.execute(
            """UPDATE conversation_sessions SET business_type=COALESCE(?, business_type),
               last_booking_id=COALESCE(?, last_booking_id), updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=?""",
            (business_type, last_booking_id, session_id))


def get_messages(session_id: str) -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute("SELECT role, content, meta, created_at FROM conversation_messages WHERE session_id=? ORDER BY id",
                            (session_id,)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["meta"] = json.loads(d["meta"]) if d["meta"] else None
        out.append(d)
    return out
