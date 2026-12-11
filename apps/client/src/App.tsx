import { useState } from 'react';
import { ChatWindow } from './features/chat/ChatWindow';
import { useChat } from './features/chat/useChat';
import { AgentInspector } from './features/inspector/AgentInspector';
import { BookingsTable } from './features/bookings/BookingsTable';

export default function App() {
  const chat = useChat();
  const [tab, setTab] = useState<'chat' | 'bookings'>('chat');
  return (
    <div className="app">
      <header>
        <h1>Booking Agent</h1>
        <nav>
          <button className={tab === 'chat' ? 'active' : ''} onClick={() => setTab('chat')}>Chat</button>
          <button className={tab === 'bookings' ? 'active' : ''} onClick={() => setTab('bookings')}>Bookings</button>
          <button onClick={chat.reset}>New conversation</button>
        </nav>
      </header>
      {tab === 'chat' ? (
        <main className="layout">
          <ChatWindow messages={chat.messages} busy={chat.busy} error={chat.error} onSend={chat.send} />
          <AgentInspector state={chat.state} />
        </main>
      ) : (
        <main><BookingsTable sessionId={chat.sessionId} refreshKey={chat.state?.bookingRef} /></main>
      )}
    </div>
  );
}
