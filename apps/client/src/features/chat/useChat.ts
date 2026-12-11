import { useCallback, useEffect, useState } from 'react';
import type { ChatResponse } from '@booking/shared';
import { fetchSession, sendMessage } from '../../lib/api';

export interface UiMessage {
  role: 'user' | 'assistant';
  content: string;
  bookingRef?: string;
}

const KEY = 'booking-agent-session';
const read = () => {
  try { return localStorage.getItem(KEY) ?? undefined; } catch { return undefined; }
};
const write = (id: string) => {
  try { localStorage.setItem(KEY, id); } catch { /* storage unavailable */ }
};

export function useChat() {
  const [sessionId, setSessionId] = useState<string | undefined>(read);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [state, setState] = useState<ChatResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    fetchSession(sessionId).then((s) => setMessages(s.messages)).catch(() => setSessionId(undefined));
  }, []);

  const send = useCallback(
    async (text: string) => {
      setError(null);
      setBusy(true);
      setMessages((m) => [...m, { role: 'user', content: text }]);
      try {
        const res = await sendMessage(text, sessionId);
        setSessionId(res.sessionId);
        write(res.sessionId);
        setState(res);
        setMessages((m) => [...m, { role: 'assistant', content: res.reply, bookingRef: res.bookingRef }]);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Something went wrong');
      } finally {
        setBusy(false);
      }
    },
    [sessionId],
  );

  const reset = useCallback(() => {
    try { localStorage.removeItem(KEY); } catch { /* ignore */ }
    setSessionId(undefined);
    setMessages([]);
    setState(null);
  }, []);

  return { sessionId, messages, state, busy, error, send, reset };
}
