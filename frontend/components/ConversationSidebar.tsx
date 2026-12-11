'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { Conversation } from '@/lib/types';

interface Props {
  conversations: Conversation[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
}

export function ConversationSidebar({ conversations, activeId, onSelect, onNew, onDelete }: Props) {
  const [providers, setProviders] = useState<Record<string, { provider: string; configured: boolean }> | null>(null);

  useEffect(() => {
    api.health().then((h) => setProviders(h.providers)).catch(() => setProviders(null));
  }, []);

  return (
    <aside className="sidebar">
      <button className="primary" style={{ width: '100%' }} onClick={onNew}>+ New trip</button>

      <h4>Conversations</h4>
      {conversations.length === 0 && <p className="small muted" style={{ padding: '0 4px' }}>No conversations yet.</p>}
      {conversations.map((c) => (
        <div key={c.id} className={`conv-item ${c.id === activeId ? 'active' : ''}`} onClick={() => onSelect(c.id)}>
          <span className="title" title={c.title}>{c.title}</span>
          <button
            className="ghost small"
            title="Delete conversation"
            onClick={(e) => {
              e.stopPropagation();
              if (window.confirm('Delete this conversation?')) onDelete(c.id);
            }}
          >
            ✕
          </button>
        </div>
      ))}

      {providers && (
        <>
          <h4>Live data sources</h4>
          {Object.entries(providers).map(([k, v]) => (
            <div key={k} className="provider-row">
              <span style={{ textTransform: 'capitalize' }}>{k}</span>
              <span>{v.configured ? '🟢' : '⚪'} {v.provider}</span>
            </div>
          ))}
          <p className="small muted" style={{ padding: '4px' }}>⚪ = no API key: the agent reports that data as unavailable instead of inventing it.</p>
        </>
      )}
    </aside>
  );
}
