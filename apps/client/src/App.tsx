import { useEffect, useState } from 'react';
import { ChatWindow } from './features/chat/ChatWindow';
import { useChat } from './features/chat/useChat';
import { AgentInspector } from './features/inspector/AgentInspector';
import { BookingsTable } from './features/bookings/BookingsTable';
import { MoonIcon, PlusIcon, SparkIcon, SunIcon } from './lib/icons';

type Theme = 'light' | 'dark';
const readTheme = (): Theme => {
  try {
    const saved = localStorage.getItem('theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* storage unavailable */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};

export default function App() {
  const chat = useChat();
  const [tab, setTab] = useState<'chat' | 'bookings'>('chat');
  const [theme, setTheme] = useState<Theme>(readTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('theme', theme); } catch { /* ignore */ }
  }, [theme]);

  return (
    <div className="shell">
      <div className="aurora" aria-hidden />
      <header className="topbar">
        <div className="brand"><span className="logo"><SparkIcon /></span><div><strong>Bookly</strong><small>AI booking assistant</small></div></div>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'chat'} className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')}>Chat</button>
          <button role="tab" aria-selected={tab === 'bookings'} className={tab === 'bookings' ? 'on' : ''} onClick={() => setTab('bookings')}>Bookings</button>
        </div>
        <div className="actions">
          <button className="ghost" onClick={chat.reset}><PlusIcon /><span>New chat</span></button>
          <button className="ghost icon" aria-label="Toggle theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <SunIcon /> : <MoonIcon />}</button>
        </div>
      </header>

      {tab === 'chat' ? (
        <main className="layout">
          <ChatWindow messages={chat.messages} state={chat.state} busy={chat.busy} error={chat.error} onSend={chat.send} />
          <AgentInspector state={chat.state} />
        </main>
      ) : (
        <main className="page"><BookingsTable sessionId={chat.sessionId} refreshKey={chat.state?.bookingRef} /></main>
      )}
    </div>
  );
}
