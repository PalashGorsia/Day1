import { useState } from "react";
import ReactMarkdown from "react-markdown";
import type { ChatMessage, ToolTrace } from "../types";

function ToolTraceView({ trace }: { trace: ToolTrace[] }) {
  const [open, setOpen] = useState(false);
  if (!trace.length) return null;
  const failed = trace.filter((t) => !t.ok).length;
  return (
    <div className="trace">
      <button className="trace-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="trace-icon">⚙</span>
        {trace.length} tool call{trace.length > 1 ? "s" : ""}
        {failed > 0 && <span className="trace-failed"> · {failed} failed/blocked</span>}
        <span className="chev">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <ol className="trace-list">
          {trace.map((t, i) => (
            <li key={i} className={t.ok ? "ok" : t.blocked ? "blocked" : "err"}>
              <code className="tool-name">{t.name}</code>
              <span className="tool-args">({Object.entries(t.args).map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`).join(", ")})</span>
              <div className="tool-summary">{t.ok ? "✓" : t.blocked ? "⛔" : "✗"} {t.summary}</div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function MessageBubble({ message }: { message: ChatMessage }) {
  const isUser = message.role === "user";
  return (
    <div className={`msg-row ${isUser ? "user" : "assistant"}`}>
      {!isUser && <div className="avatar">AI</div>}
      <div className={`bubble ${isUser ? "bubble-user" : "bubble-agent"} ${message.error ? "bubble-error" : ""}`}>
        {isUser ? <p>{message.content}</p> : <ReactMarkdown>{message.content}</ReactMarkdown>}
        {!isUser && message.meta?.tool_trace && <ToolTraceView trace={message.meta.tool_trace} />}
      </div>
    </div>
  );
}

export function TypingIndicator() {
  return (
    <div className="msg-row assistant" aria-live="polite" aria-label="Agent is thinking">
      <div className="avatar">AI</div>
      <div className="bubble bubble-agent typing">
        <span />
        <span />
        <span />
        <em>checking tools…</em>
      </div>
    </div>
  );
}
