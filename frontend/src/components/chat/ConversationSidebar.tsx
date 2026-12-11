import { MessageSquarePlus, Trash2 } from 'lucide-react'
import type { Conversation } from '../../types'
import { relativeTime } from '../../utils/format'
import { cn } from '../../utils/cn'

export function ConversationSidebar({ conversations, activeId, onSelect, onNew, onDelete, loading }: { conversations: Conversation[]; activeId: number | null; onSelect: (id: number) => void; onNew: () => void; onDelete: (c: Conversation) => void; loading?: boolean }) {
  return (
    <aside className="flex h-full flex-col">
      <div className="p-3">
        <button onClick={onNew} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-line py-2.5 text-sm font-medium hover:border-indigo-400 hover:text-indigo-600">
          <MessageSquarePlus className="h-4 w-4" /> New conversation
        </button>
      </div>
      <p className="px-4 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">Recent</p>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3" aria-label="Conversations">
        {loading && <p className="px-2 py-3 text-xs text-muted">Loading…</p>}
        {!loading && conversations.length === 0 && <p className="px-2 py-3 text-xs text-muted">No conversations yet.</p>}
        {conversations.map((c) => (
          <div key={c.id} className={cn('group flex items-center rounded-lg', activeId === c.id ? 'bg-indigo-50 dark:bg-indigo-950/40' : 'hover:bg-surface-2')}>
            <button onClick={() => onSelect(c.id)} className="min-w-0 flex-1 px-3 py-2 text-left">
              <p className={cn('truncate text-sm', activeId === c.id && 'font-medium text-indigo-700 dark:text-indigo-300')}>{c.title}</p>
              <p className="text-[11px] text-muted">{relativeTime(c.updatedAt)}</p>
            </button>
            <button onClick={() => onDelete(c)} className="mr-1 rounded p-1.5 text-muted opacity-0 hover:text-red-600 group-hover:opacity-100 focus:opacity-100" aria-label={`Delete ${c.title}`}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </nav>
    </aside>
  )
}
