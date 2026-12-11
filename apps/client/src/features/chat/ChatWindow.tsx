import { useEffect, useRef, useState } from 'react';
import type { UiMessage } from './useChat';

interface Props {
  messages: UiMessage[];
  busy: boolean;
  error: string | null;
  onSend: (text: string) => void;
}

export function ChatWindow({ messages, busy, error, onSend }: Props) {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setText('');
    onSend(t);
  };

  return (
    <section className="chat">
      <div className="messages">
        {messages.length === 0 && (
          <p className="hint">Try: "I need a dermatologist tomorrow evening" or "Send red roses to my mom for her birthday".</p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>{m.content}</div>
        ))}
        {busy && <div className="bubble assistant typing">Thinking…</div>}
        {error && <div className="error" role="alert">{error}</div>}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="composer">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message…" maxLength={2000} aria-label="Message" />
        <button disabled={busy || !text.trim()}>Send</button>
      </form>
    </section>
  );
}
