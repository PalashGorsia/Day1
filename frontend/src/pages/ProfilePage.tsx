import { useState, type FormEvent } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { authService } from '../services/authService'
import { toApiError } from '../services/api'
import { formatDateTime } from '../utils/format'
import { Badge, Card, PageHeader } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Field'

export default function ProfilePage() {
  const { user, setUser } = useAuth()
  const toast = useToast()
  const [profile, setProfile] = useState({ fullName: user?.fullName ?? '', phone: user?.phone ?? '' })
  const [pErrors, setPErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' })
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({})
  const [changing, setChanging] = useState(false)

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setPErrors({})
    try {
      setUser(await authService.updateProfile({ fullName: profile.fullName.trim(), phone: profile.phone.trim() || undefined }))
      toast.success('Profile updated')
    } catch (err) {
      const apiErr = toApiError(err)
      setPErrors(apiErr.fieldErrors ?? {})
      toast.error(apiErr.message)
    } finally {
      setSaving(false)
    }
  }

  const changePassword = async (e: FormEvent) => {
    e.preventDefault()
    if (pw.next !== pw.confirm) {
      setPwErrors({ confirm: 'Passwords do not match' })
      return
    }
    setChanging(true)
    setPwErrors({})
    try {
      await authService.changePassword(pw.current, pw.next)
      setPw({ current: '', next: '', confirm: '' })
      toast.success('Password changed')
    } catch (err) {
      const apiErr = toApiError(err)
      setPwErrors(apiErr.fieldErrors ? { next: apiErr.fieldErrors.newPassword ?? '' } : { current: apiErr.message })
    } finally {
      setChanging(false)
    }
  }

  return (
    <div className="max-w-3xl">
      <PageHeader title="Profile" subtitle="Your account details. Your phone number helps assistants prefill bookings and orders." />
      <Card className="mb-6 p-6">
        <div className="mb-6 flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-indigo-100 text-xl font-semibold text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300">
            {user?.fullName.charAt(0).toUpperCase()}
          </div>
          <div>
            <p className="font-semibold">{user?.email}</p>
            <div className="mt-1 flex gap-1">{user?.roles.map((r) => <Badge key={r} tone="violet">{r.toLowerCase()}</Badge>)}</div>
            <p className="mt-1 text-xs text-muted">Member since {formatDateTime(user?.createdAt)}</p>
          </div>
        </div>
        <form onSubmit={saveProfile} className="grid gap-4 sm:grid-cols-2">
          <Input label="Full name" value={profile.fullName} onChange={(e) => setProfile({ ...profile, fullName: e.target.value })} error={pErrors.fullName} />
          <Input label="Phone" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} error={pErrors.phone} />
          <div className="sm:col-span-2">
            <Button type="submit" loading={saving}>Save changes</Button>
          </div>
        </form>
      </Card>
      <Card className="p-6">
        <h2 className="mb-4 font-semibold">Change password</h2>
        <form onSubmit={changePassword} className="grid gap-4 sm:grid-cols-3">
          <Input label="Current password" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} error={pwErrors.current} />
          <Input label="New password" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} error={pwErrors.next} hint="8+ characters, letters and digits" />
          <Input label="Confirm new password" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} error={pwErrors.confirm} />
          <div className="sm:col-span-3">
            <Button type="submit" loading={changing} disabled={!pw.current || !pw.next}>Update password</Button>
          </div>
        </form>
      </Card>
    </div>
  )
}
