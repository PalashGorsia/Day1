"""Confirm-before-write, enforced in code.

Tools that change data (book, reschedule, cancel, order...) never write directly.
They call propose(), which stores a pending action and returns a summary for the
user. Only confirm_action() writes, and it refuses if the proposal was created in
the same user turn - so the user must have seen the summary and replied first."""
from typing import Callable

EXECUTORS: dict[str, Callable[[dict], dict]] = {}


def executor(kind: str):
    def deco(fn):
        EXECUTORS[kind] = fn
        return fn
    return deco


def propose(session, kind: str, args: dict, summary: dict) -> dict:
    session.proposal_seq += 1
    pid = f"PR-{session.proposal_seq}"
    session.pending[pid] = {"kind": kind, "args": args, "summary": summary, "turn": session.turn}
    return {
        "status": "needs_confirmation",
        "proposal_id": pid,
        "summary": summary,
        "instruction": "Show this summary to the user and ask them to confirm. "
                       "Call confirm_action only after they say yes in their next message.",
    }


def confirm(session, proposal_id: str) -> dict:
    p = session.pending.get(proposal_id)
    if not p:
        return {"status": "error", "error": f"No pending proposal {proposal_id}. "
                f"Pending: {list(session.pending) or 'none'}."}
    if p["turn"] >= session.turn:
        return {"status": "error", "error": "The user has not confirmed yet. Show the summary "
                "and wait for their reply before calling confirm_action."}
    result = EXECUTORS[p["kind"]](p["args"])
    if result.get("status") not in ("failed", "error"):
        del session.pending[proposal_id]
        session.actions.append({"kind": p["kind"], "result": result})
    return result


def discard(session, proposal_id: str) -> dict:
    if session.pending.pop(proposal_id, None):
        return {"status": "discarded", "proposal_id": proposal_id}
    return {"status": "error", "error": f"No pending proposal {proposal_id}."}
