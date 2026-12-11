import { useState } from 'react'
import { Search } from 'lucide-react'
import type { RoleName, User } from '../types'
import { useAsync } from '../hooks/useAsync'
import { useDebounce } from '../hooks/useDebounce'
import { useToast } from '../contexts/ToastContext'
import { authService } from '../services/authService'
import { errorMessage } from '../services/api'
import { formatDateTime } from '../utils/format'
import { Badge, Card, ErrorBanner, PageHeader, Spinner } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input, Toggle } from '../components/ui/Field'
import { Modal } from '../components/ui/Modal'
import { Pagination } from '../components/ui/Pagination'

const ROLES: RoleName[] = ['CUSTOMER', 'STAFF', 'ADMIN']

export default function AdminUsersPage() {
  const toast = useToast()
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const dq = useDebounce(q)
  const users = useAsync(() => authService.listUsers({ q: dq || undefined, page, size: 20 }), [dq, page])
  const [editing, setEditing] = useState<User | null>(null)
  const [roles, setRoles] = useState<RoleName[]>([])
  const [enabled, setEnabled] = useState(true)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    if (!editing) return
    setSaving(true)
    try {
      await authService.updateUser(editing.id, { roles, enabled })
      toast.success('User updated')
      setEditing(null)
      users.reload()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <PageHeader title="User Management" subtitle="Grant staff access and enable or disable accounts." />
      <Card className="mb-4 p-4">
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-[34px] h-4 w-4 text-muted" />
          <Input label="Search" className="pl-9" placeholder="Name or email" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} />
        </div>
      </Card>
      <Card>
        {users.error && <div className="p-4"><ErrorBanner message={users.error} onRetry={users.reload} /></div>}
        {users.loading ? <Spinner /> : (
          <ul className="divide-y divide-line">
            {users.data?.content.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{u.fullName} {!u.enabled && <Badge tone="red">Disabled</Badge>}</p>
                  <p className="text-xs text-muted">{u.email} · joined {formatDateTime(u.createdAt)}</p>
                </div>
                <div className="flex gap-1">{u.roles.map((r) => <Badge key={r} tone="violet">{r.toLowerCase()}</Badge>)}</div>
                <Button size="sm" variant="outline" onClick={() => { setEditing(u); setRoles(u.roles); setEnabled(u.enabled) }}>Edit</Button>
              </li>
            ))}
          </ul>
        )}
        {users.data && <Pagination page={users.data.page} totalPages={users.data.totalPages} totalElements={users.data.totalElements} onChange={setPage} />}
      </Card>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Edit ${editing?.fullName ?? ''}`} footer={<><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button loading={saving} disabled={!roles.length} onClick={save}>Save</Button></>}>
        <p className="mb-2 text-sm font-medium">Roles</p>
        <div className="mb-4 flex gap-2">
          {ROLES.map((r) => (
            <label key={r} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={roles.includes(r)} onChange={(e) => setRoles(e.target.checked ? [...roles, r] : roles.filter((x) => x !== r))} />
              {r.toLowerCase()}
            </label>
          ))}
        </div>
        <Toggle label="Account enabled" checked={enabled} onChange={setEnabled} />
      </Modal>
    </div>
  )
}
