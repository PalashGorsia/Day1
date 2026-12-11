import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Pencil, Trash2 } from 'lucide-react'
import type { AgentType, Conversation } from '../types'
import { useAsync } from '../hooks/useAsync'
import { conversationService } from '../services/agentService'
import { errorMessage } from '../services/api'
import { useToast } from '../contexts/ToastContext'
import { formatDateTime, relativeTime } from '../utils/format'
import { Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '../components/ui/Card'
import { Pagination } from '../components/ui/Pagination'
import { ConfirmDialog, Modal } from '../components/ui/Modal'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Field'
import { AgentAvatar } from '../components/chat/AgentAvatar'
import { cn } from '../utils/cn'

export default function ConversationsPage() {
  const toast = useToast()
  const [agent, setAgent] = useState<AgentType | ''>('')
  const [page, setPage] = useState(0)
  const { data, loading, error, reload } = useAsync(() => conversationService.list({ agent: agent || undefined, page, size: 15 }), [agent, page])
  const [toDelete, setToDelete] = useState<Conversation | null>(null)
  const [toRename, setToRename] = useState<Conversation | null>(null)
  const [title, setTitle] = useState('')

  const del = async () => {
    if (!toDelete) return
    try {
      await conversationService.remove(toDelete.id)
      toast.success('Conversation deleted')
      reload()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setToDelete(null)
    }
  }

  const rename = async () => {
    if (!toRename || !title.trim()) return
    try {
      await conversationService.rename(toRename.id, title.trim())
      toast.success('Conversation renamed')
      reload()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setToRename(null)
    }
  }

  return (
    <div>
      <PageHeader title="Conversation History" subtitle="Clinic and florist conversations are stored separately and only visible to you." />
      <div className="mb-4 flex gap-2">
        {(['', 'CLINIC', 'FLORIST'] as const).map((a) => (
          <button
            key={a || 'all'}
            onClick={() => {
              setAgent(a)
              setPage(0)
            }}
            className={cn('rounded-full px-3 py-1.5 text-sm', agent === a ? 'bg-indigo-600 text-white' : 'bg-surface-2 text-muted hover:text-fg')}
          >
            {a === '' ? 'All' : a === 'CLINIC' ? 'Clinic' : 'Florist'}
          </button>
        ))}
      </div>
      <Card>
        {error && <div className="p-4"><ErrorBanner message={error} onRetry={reload} /></div>}
        {loading ? (
          <Spinner />
        ) : !data?.content.length ? (
          <EmptyState title="No conversations" description="Your chats with the assistants will appear here." />
        ) : (
          <ul className="divide-y divide-line">
            {data.content.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-5 py-3">
                <AgentAvatar agent={c.agentType} size="sm" />
                <Link to={`/chat/${c.agentType.toLowerCase()}?c=${c.id}`} className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium hover:text-indigo-600">{c.title}</p>
                  <p className="text-xs text-muted" title={formatDateTime(c.updatedAt)}>
                    {c.agentType === 'CLINIC' ? 'Clinic' : 'Florist'} · last active {relativeTime(c.updatedAt)}
                  </p>
                </Link>
                <button onClick={() => { setToRename(c); setTitle(c.title) }} className="rounded p-1.5 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Rename">
                  <Pencil className="h-4 w-4" />
                </button>
                <button onClick={() => setToDelete(c)} className="rounded p-1.5 text-muted hover:bg-surface-2 hover:text-red-600" aria-label="Delete">
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {data && <Pagination page={data.page} totalPages={data.totalPages} totalElements={data.totalElements} onChange={setPage} />}
      </Card>
      <ConfirmDialog open={!!toDelete} title="Delete conversation?" message="This permanently deletes the conversation. Appointments and orders are not affected." confirmLabel="Delete" danger onConfirm={del} onClose={() => setToDelete(null)} />
      <Modal open={!!toRename} onClose={() => setToRename(null)} title="Rename conversation" footer={<><Button variant="outline" onClick={() => setToRename(null)}>Cancel</Button><Button onClick={rename} disabled={!title.trim()}>Save</Button></>}>
        <Input label="Title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      </Modal>
    </div>
  )
}
