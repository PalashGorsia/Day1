'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import type { AgentEvent, ChatMessage } from '@/lib/types';
import { AgentTrace } from './AgentTrace';

const EXAMPLES = [
  'I want to travel from Delhi to Goa for 5 days with a budget of ₹30,000. I prefer beaches, good food, sightseeing, and affordable hotels.',
  'Plan a 4-day trip from Mumbai to Jaipur for 2 people next month, budget ₹45,000, we love forts and local food.',
  'What did my last saved trip cost?',
];

interface Props {
  messages: ChatMessage[];
  events: AgentEvent[];
  running: boolean;
  error: string | null;
  onSend: (text: string) => void;
}

export function ChatPanel({ messages, events, running, error, onSend }: Props) {
  const [input, setInput] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, events.length]);

  const submit = (text = input) => {
    const t = text.trim();
    if (!t || running) return;
    onSend(t);
    setInput('');
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="chat">
      <div className="messages">
        {messages.length === 0 && !running && (
          <div className="empty-state">
            <h2>Where do you want to go?</h2>
            <p>Describe your trip in plain language. The agent will ask for anything missing, search live data, check your budget and build an itinerary.</p>
            {EXAMPLES.map((ex) => (
              <button key={ex} className="example" onClick={() => submit(ex)}>{ex}</button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === 'assistant' ? <ReactMarkdown>{m.content}</ReactMarkdown> : m.content}
          </div>
        ))}
        <AgentTrace events={events} running={running} />
        {error && <div className="notice error">{error}</div>}
        <div ref={bottomRef} />
      </div>
      <div className="composer">
        <textarea
          rows={2}
          placeholder="e.g. Make the hotel cheaper, or add a day for water sports…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKey}
          disabled={running}
        />
        <button className="primary" onClick={() => submit()} disabled={running || !input.trim()}>
          {running ? 'Planning…' : 'Send'}
        </button>
      </div>
    </div>
  );
}
