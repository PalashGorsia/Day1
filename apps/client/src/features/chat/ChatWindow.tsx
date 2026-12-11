import { useEffect, useRef, useState } from 'react';
import type { ChatResponse } from '@booking/shared';
import type { UiMessage } from './useChat';
import { renderText } from '../../lib/format';
import { CheckIcon, FlowerIcon, SendIcon, SparkIcon, StethoscopeIcon } from '../../lib/icons';

interface Props {
  messages: UiMessage[];
  state: ChatResponse | null;
  busy: boolean;
  error: string | null;
  onSend: (text: string) => void;
}

const STARTERS = [
  { icon: <StethoscopeIcon />, title: 'Book a clinic visit', text: 'I need a dermatologist for a skin rash', hint: 'Doctors · live slots' },
  { icon: <FlowerIcon />, title: 'Order flowers', text: 'I want a bouquet of red roses for my mom’s birthday', hint: 'Delivery or pickup' },
];

export function ChatWindow({ messages, state, busy, error, onSend }: Props) {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  const send = (t: string) => {
    const v = t.trim();
    if (!v || busy) return;
    setText('');
    onSend(v);
  };

  const awaiting = state?.stage === 'AWAITING_CONFIRMATION' && !busy;

  return (
    <section className="chat glass" aria-label="Chat">
      <div className="messages">
        {messages.length === 0 && (
          <div className="hero">
            <div className="hero-orb"><SparkIcon /></div>
            <h2>How can I help you today?</h2>
            <p>I can book doctor appointments and flower orders. Just tell me what you need, in your own words.</p>
            <div className="starters">
              {STARTERS.map((s) => (
                <button key={s.title} className="starter" onClick={() => send(s.text)}>
                  <span className="starter-icon">{s.icon}</span>
                  <span><strong>{s.title}</strong><small>{s.hint}</small></span>
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, i) => (
          <div key={i} className={`row ${m.role}`}>
            {m.role === 'assistant' && <div className="avatar"><SparkIcon /></div>}
            <div className="stack">
              <div className={`bubble ${m.role}`}>{renderText(m.content)}</div>
              {m.bookingRef && (
                <div className="ticket">
                  <span className="ticket-check"><CheckIcon /></span>
                  <div><small>Booking confirmed</small><strong>{m.bookingRef}</strong></div>
                </div>
              )}
            </div>
          </div>
        ))}

        {busy && (
          <div className="row assistant">
            <div className="avatar"><SparkIcon /></div>
            <div className="bubble assistant typing" aria-label="Assistant is typing"><i /><i /><i /></div>
          </div>
        )}
        {error && <div className="error" role="alert">{error}</div>}
        <div ref={end} />
      </div>

      {awaiting && (
        <div className="chips">
          <button className="chip primary" onClick={() => send('Yes, confirm')}>✓ Yes, confirm</button>
          <button className="chip" onClick={() => send('I want to change something')}>Change something</button>
        </div>
      )}

      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message the booking assistant…" maxLength={2000} aria-label="Message" autoFocus />
        <button className="send" disabled={busy || !text.trim()} aria-label="Send"><SendIcon /></button>
      </form>
    </section>
  );
}
