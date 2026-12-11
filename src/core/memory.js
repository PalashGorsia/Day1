// Conversation Memory: persists each session's full transcript (user text, assistant content
// blocks including tool calls and thinking, tool results) plus a small state object
// (turn counter, pending confirmation). The transcript is append-only: messages are never
// edited or removed, which keeps the model's replayed history valid and cache-friendly.
import crypto from 'node:crypto';

export class ConversationStore {
  constructor(db) {
    this.db = db;
    this.stmts = {
      insertSession: db.prepare('INSERT INTO sessions (id, environment, state) VALUES (?, ?, ?)'),
      getSession: db.prepare('SELECT id, environment, state, created_at FROM sessions WHERE id = ?'),
      updateState: db.prepare("UPDATE sessions SET state = ?, updated_at = datetime('now') WHERE id = ?"),
      insertMessage: db.prepare('INSERT INTO messages (session_id, role, content) VALUES (?, ?, ?)'),
      listMessages: db.prepare('SELECT role, content, created_at FROM messages WHERE session_id = ? ORDER BY id'),
    };
  }

  createSession(environment) {
    const id = crypto.randomUUID();
    const state = { turn: 0, pending: null };
    this.stmts.insertSession.run(id, environment, JSON.stringify(state));
    return { id, environment, state };
  }

  getSession(id) {
    const row = this.stmts.getSession.get(id);
    if (!row) return null;
    return { id: row.id, environment: row.environment, state: JSON.parse(row.state), createdAt: row.created_at };
  }

  saveState(id, state) {
    this.stmts.updateState.run(JSON.stringify(state), id);
  }

  append(sessionId, role, content) {
    this.stmts.insertMessage.run(sessionId, role, JSON.stringify(content));
  }

  /** Messages in LLM format: [{ role, content }] */
  messages(sessionId) {
    return this.stmts.listMessages.all(sessionId).map((r) => ({ role: r.role, content: JSON.parse(r.content) }));
  }

  /** Human-readable transcript for the UI: user/assistant text plus tool activity. */
  transcript(sessionId) {
    const out = [];
    for (const m of this.messages(sessionId)) {
      if (typeof m.content === 'string') {
        out.push({ type: 'message', role: m.role, text: m.content });
        continue;
      }
      for (const block of m.content) {
        if (block.type === 'text' && block.text.trim()) out.push({ type: 'message', role: m.role, text: block.text });
        else if (block.type === 'tool_use') out.push({ type: 'tool_call', name: block.name, input: block.input, id: block.id });
        else if (block.type === 'tool_result') {
          const text = Array.isArray(block.content) ? block.content.map((c) => c.text).join('') : block.content;
          out.push({ type: 'tool_result', id: block.tool_use_id, isError: !!block.is_error, output: safeParse(text) });
        }
      }
    }
    return out;
  }
}

function safeParse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
