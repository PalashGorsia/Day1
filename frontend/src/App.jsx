import React, { useEffect, useRef, useState } from 'react';
import { Bot, Calendar, Flower2, RotateCcw, Send, Sparkles } from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_BASE || '';

const ORDER_PROMPTS = [
  'Show flowers in stock',
  'Order 2 Wild Forest Red Roses to forest cabin',
  'Order 1 Rare Blue Forest Orchid',
  'My orders',
];

const APPT_PROMPTS = [
  'I need a doctor appointment for back pain',
  'Search Cardiology doctors and slots',
  'My appointments',
];

export default function App() {
  const [sessionId, setSessionId] = useState(null);
  const [activeAgent, setActiveAgent] = useState('Supervisor Agent');
  const [llmInfo, setLlmInfo] = useState({ configured: false, model: 'gpt-4o-mini' });
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  const endRef = useRef(null);

  useEffect(() => {
    init();
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function init() {
    try {
      const [hRes, sRes] = await Promise.all([
        fetch(`${API_BASE}/api/health`).then((r) => r.json()),
        fetch(`${API_BASE}/api/chat/start`, { method: 'POST' }).then((r) => r.json()),
      ]);
      setLlmInfo({ configured: Boolean(hRes.llm_configured), model: hRes.model || 'gpt-4o-mini' });
      setSessionId(sRes.session_id);
      setActiveAgent(sRes.active_agent || 'Supervisor Agent');
      setMessages([
        {
          role: 'assistant',
          agent: 'Supervisor Agent',
          content:
            "Hi! I'm your AI Assistant. I have two specialist helpers behind me:\n\n" +
            '1. Order Agent — can order anything (try ordering flowers in a forest or vitamins)\n' +
            '2. Appointment Agent — finds the right doctor, shows real open times, and books your visit\n\n' +
            'Try typing naturally or click any quick example below!',
          quickActions: [
            { label: 'Order flowers in a forest', message: 'Order 2 Wild Forest Red Roses to forest cabin' },
            { label: 'Book doctor for back pain', message: 'I need a doctor appointment for back pain' },
          ],
        },
      ]);
    } catch (err) {
      setMessages([{ role: 'assistant', agent: 'System', content: `Backend unreachable: ${err.message}` }]);
    }
  }

  async function handleResetDemo() {
    setSending(true);
    try {
      await fetch(`${API_BASE}/api/demo-reset`, { method: 'POST' });
      await init();
    } finally {
      setSending(false);
    }
  }

  async function sendMessage(presetText = null) {
    const text = (presetText ?? input).trim();
    if (!text || !sessionId || sending) return;
    setSending(true);
    if (presetText === null) setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: text }]);

    try {
      const res = await fetch(`${API_BASE}/api/chat/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId, message: text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Chat failed');

      setActiveAgent(data.active_agent);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          agent: data.active_agent,
          handoffs: data.handoffs,
          quickActions: data.quick_actions || [],
          content: data.reply,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'assistant', agent: 'System', content: `Error: ${err.message}` }]);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">
            <Bot size={20} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: '1rem' }}>Multi-Agent Chatbot Demo</div>
            <div className="muted">1 Supervisor + 2 Specialists (Order Agent & Appointment Agent)</div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="pill info">
            <Sparkles size={12} /> Talking to: {activeAgent}
          </span>
          <span className={`pill ${llmInfo.configured ? 'ok' : 'danger'}`}>
            {llmInfo.configured ? `LLM: ${llmInfo.model}` : 'Set OPENAI_API_KEY in backend/.env'}
          </span>
          <button className="chip" onClick={handleResetDemo} disabled={sending} title="Reset stock, slots, and chat">
            <RotateCcw size={12} /> Reset Demo
          </button>
        </div>
      </header>

      <main className="layout">
        <section className="card chat-card">
          <div className="card-header">
            <div className="title">
              <Bot size={17} color="#0f766e" />
              <span>Chat Assistant</span>
            </div>
            <span className="muted">Try typing in plain English — no codes needed!</span>
          </div>

          <div className="messages">
            {messages.map((m, idx) => (
              <div key={idx} className={`msg ${m.role}`}>
                <div className="msg-meta">
                  <span>{m.role === 'user' ? 'You' : m.agent}</span>
                  {m.handoffs?.length > 0 && <span className="pill info">Switched to {m.handoffs.join(' → ')}</span>}
                </div>
                <div className="bubble">{m.content}</div>
                {m.role === 'assistant' && m.quickActions?.length > 0 && idx === messages.length - 1 && (
                  <div className="inline-actions">
                    {m.quickActions.map((act) => (
                      <button
                        key={act.label}
                        className="action-btn"
                        onClick={() => sendMessage(act.message)}
                        disabled={sending}
                      >
                        {act.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {sending && (
              <div className="msg assistant">
                <div className="bubble">Thinking & checking database...</div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          <div className="chips-section">
            <div className="chip-row">
              <span className="chip-label">
                <Flower2 size={12} style={{ verticalAlign: 'middle' }} /> Try Ordering:
              </span>
              {ORDER_PROMPTS.map((p) => (
                <button key={p} className="chip" onClick={() => sendMessage(p)} disabled={sending}>
                  {p}
                </button>
              ))}
            </div>
            <div className="chip-row">
              <span className="chip-label">
                <Calendar size={12} style={{ verticalAlign: 'middle' }} /> Try Appointment:
              </span>
              {APPT_PROMPTS.map((p) => (
                <button key={p} className="chip" onClick={() => sendMessage(p)} disabled={sending}>
                  {p}
                </button>
              ))}
            </div>
          </div>

          <form
            className="input-bar"
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
          >
            <input
              className="input"
              placeholder="Type naturally, e.g. 'Order 2 red roses to forest cabin' or 'Book doctor for back pain'"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
            />
            <button className="btn" type="submit" disabled={sending || !input.trim()}>
              <Send size={15} /> Send
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
