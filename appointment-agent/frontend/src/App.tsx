import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { MessageBubble, TypingIndicator } from "./components/MessageBubble";
import { Sidebar } from "./components/Sidebar";
import { SummaryPanel } from "./components/SummaryPanel";
import type { Appointment, ChatMessage, Health, LastBooking, PendingAction, Session } from "./types";

const SUGGESTIONS = [
  "Book a cardiologist tomorrow afternoon",
  "I need a florist for my wedding on Saturday morning",
  "Book a flower arrangement consultation on Saturday",
  "Reschedule my appointment BK-DEMO01",
  "Cancel my booking BK-DEMO02",
  "Check my existing booking, my number is 9123456780",
];

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [lastBooking, setLastBooking] = useState<LastBooking | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const refreshSide = useCallback(() => {
    api.sessions().then(setSessions).catch(() => undefined);
    api.appointments().then(setAppointments).catch(() => undefined);
  }, []);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setError("Backend not reachable — is the API running on port 8000?"));
    refreshSide();
  }, [refreshSide]);

  useEffect(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), [messages, busy]);

  // Single chat interface: the agent infers clinic vs florist from the conversation.
  const startConversation = async () => {
    setError(null);
    try {
      const { session, messages } = await api.createSession(null);
      setSessionId(session.id);
      setMessages(messages);
      setPending(null);
      setLastBooking(null);
      refreshSide();
      setTimeout(() => inputRef.current?.focus(), 0);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const openSession = async (id: string) => {
    setError(null);
    try {
      const data = await api.getSession(id);
      setSessionId(id);
      setMessages(data.messages);
      setPending(data.state.pending_action);
      setLastBooking(data.state.last_booking);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const send = async (text?: string) => {
    const message = (text ?? input).trim();
    if (!message || busy) return;
    let sid = sessionId;
    if (!sid) {
      const created = await api.createSession(null);
      sid = created.session.id;
      setSessionId(sid);
      setMessages(created.messages);
    }
    setInput("");
    setError(null);
    setMessages((m) => [...m, { role: "user", content: message }]);
    setBusy(true);
    try {
      const res = await api.chat(sid, message, null, simulateFailure ? 3 : 0);
      setSimulateFailure(false);
      setMessages((m) => [...m, { role: "assistant", content: res.reply, meta: { tool_trace: res.tool_trace } }]);
      setPending(res.pending_action);
      setLastBooking(res.last_booking);
    } catch (e) {
      setMessages((m) => [...m, { role: "assistant", content: `⚠️ ${(e as Error).message}`, error: true }]);
    } finally {
      setBusy(false);
      refreshSide();
      inputRef.current?.focus();
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">◷</span>
          <div>
            <h1>Appointment Booking Agent</h1>
            <p>CareWell Family Clinic & Petal &amp; Stem Floral Studio · LangGraph tool-calling agent</p>
          </div>
        </div>
        {health && (
          <span className={`pill ${health.mock_llm ? "pill-warn" : "pill-ok"}`} title="LLM used by the backend agent">
            {health.mock_llm ? "Mock LLM (no API key)" : `${health.llm_provider} · ${health.llm_model}`}
          </span>
        )}
      </header>

      <div className="layout">
        <Sidebar sessions={sessions} activeId={sessionId} onSelect={openSession} onNew={() => startConversation()} />

        <main className="chat">
          <div className="messages">
            {!sessionId && (
              <div className="welcome">
                <h2>👋 Welcome!</h2>
                <p>
                  I can book, reschedule, cancel or look up appointments at <strong>CareWell Family Clinic</strong>{" "}
                  (doctor consultations) and <strong>Petal &amp; Stem Floral Studio</strong> (floral &amp; wedding
                  consultations). Just tell me what you need — I'll check real availability and only book after you
                  confirm.
                </p>
              </div>
            )}
            {messages.map((m, i) => (
              <MessageBubble key={i} message={m} />
            ))}
            {busy && <TypingIndicator />}
            <div ref={endRef} />
          </div>

          {error && <div className="error-banner">{error}</div>}

          {!busy && messages.filter((m) => m.role === "user").length === 0 && (
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} className="chip" onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          )}

          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <textarea
              ref={inputRef}
              value={input}
              rows={1}
              placeholder="Type your request — e.g. “Book a dermatologist on Monday at 11am”"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              disabled={busy}
            />
            <button className="btn btn-primary" type="submit" disabled={busy || !input.trim()}>
              Send
            </button>
          </form>
          <label className="sim-toggle" title="Demo: the next availability lookups will fail (3 times), exceeding automatic retries">
            <input type="checkbox" checked={simulateFailure} onChange={(e) => setSimulateFailure(e.target.checked)} />
            Simulate scheduling-API outage on next message
          </label>
        </main>

        <SummaryPanel
          pending={pending}
          lastBooking={lastBooking}
          appointments={appointments}
          busy={busy}
          onSend={(t) => void send(t)}
          onRefresh={refreshSide}
        />
      </div>
    </div>
  );
}
