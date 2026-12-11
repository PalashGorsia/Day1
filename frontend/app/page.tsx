'use client';

/**
 * Main planner screen: conversations | chat + live agent trace | plan panel.
 */
import { useCallback, useEffect, useState } from 'react';
import { Header } from '@/components/Header';
import { ConversationSidebar } from '@/components/ConversationSidebar';
import { ChatPanel } from '@/components/ChatPanel';
import { PlanPanel } from '@/components/PlanPanel';
import { api, streamMessage } from '@/lib/api';
import { useRequireAuth } from '@/lib/auth';
import type { AgentEvent, ChatMessage, Conversation, PlanSnapshot } from '@/lib/types';

export default function PlannerPage() {
  const { user, loading } = useRequireAuth();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [snapshot, setSnapshot] = useState<PlanSnapshot | null>(null);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const refreshConversations = useCallback(async () => {
    const r = await api.listConversations();
    setConversations(r.conversations);
  }, []);

  useEffect(() => {
    if (user) refreshConversations().catch((e) => setError(e.message));
  }, [user, refreshConversations]);

  const reset = () => {
    setActiveId(null);
    setMessages([]);
    setSnapshot(null);
    setEvents([]);
    setError(null);
    setSavedMessage(null);
  };

  const selectConversation = async (id: string) => {
    if (running) return;
    reset();
    setActiveId(id);
    try {
      const r = await api.getConversation(id);
      setMessages(r.messages);
      setSnapshot(r.snapshot);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const deleteConversation = async (id: string) => {
    await api.deleteConversation(id);
    if (id === activeId) reset();
    await refreshConversations();
  };

  const send = async (text: string) => {
    setError(null);
    setSavedMessage(null);
    setEvents([]);
    setRunning(true);
    setMessages((m) => [...m, { role: 'user', content: text }]);

    try {
      let id = activeId;
      if (!id) {
        id = (await api.createConversation()).conversation.id;
        setActiveId(id);
      }
      await streamMessage(id, text, (e) => {
        setEvents((prev) => [...prev, e]);
        if (e.type === 'final') {
          setSnapshot(e.snapshot);
          if (e.snapshot.reply) setMessages((m) => [...m, { role: 'assistant', content: e.snapshot.reply }]);
        }
        if (e.type === 'error') setError(e.message);
      });
      await refreshConversations();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const save = async () => {
    if (!activeId) return;
    setSaving(true);
    try {
      const r = await api.saveTrip(activeId);
      setSavedMessage(`Saved "${r.trip.title}" to My trips. The agent can now recall it in future conversations.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (loading || !user) return null;

  return (
    <>
      <Header />
      <main className="planner">
        <ConversationSidebar
          conversations={conversations}
          activeId={activeId}
          onSelect={selectConversation}
          onNew={reset}
          onDelete={deleteConversation}
        />
        <ChatPanel messages={messages} events={events} running={running} error={error} onSend={send} />
        <PlanPanel snapshot={snapshot} onSave={save} saving={saving} savedMessage={savedMessage} />
      </main>
    </>
  );
}
