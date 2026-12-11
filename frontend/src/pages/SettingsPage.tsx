import { Link } from 'react-router-dom'
import { Monitor, Moon, Sun } from 'lucide-react'
import { useSettings, type Theme } from '../contexts/SettingsContext'
import { useAuth } from '../contexts/AuthContext'
import { useAsync } from '../hooks/useAsync'
import { agentService } from '../services/agentService'
import { isAdmin } from '../utils/roles'
import { Card, PageHeader } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Toggle } from '../components/ui/Field'
import { cn } from '../utils/cn'

export default function SettingsPage() {
  const { settings, update, reset } = useSettings()
  const { user } = useAuth()
  const agents = useAsync(() => agentService.list(), [])
  const themes: { value: Theme; label: string; icon: typeof Sun }[] = [
    { value: 'light', label: 'Light', icon: Sun },
    { value: 'dark', label: 'Dark', icon: Moon },
    { value: 'system', label: 'System', icon: Monitor },
  ]
  return (
    <div className="max-w-3xl">
      <PageHeader title="Settings" subtitle="Preferences are stored on this device." />
      <Card className="mb-6 p-6">
        <h2 className="mb-3 font-semibold">Appearance</h2>
        <div className="grid grid-cols-3 gap-3">
          {themes.map((t) => (
            <button key={t.value} onClick={() => update({ theme: t.value })} aria-pressed={settings.theme === t.value}
              className={cn('flex flex-col items-center gap-2 rounded-xl border p-4 text-sm', settings.theme === t.value ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300' : 'border-line hover:bg-surface-2')}>
              <t.icon className="h-5 w-5" /> {t.label}
            </button>
          ))}
        </div>
      </Card>
      <Card className="mb-6 divide-y divide-line p-6">
        <h2 className="pb-2 font-semibold">Chat</h2>
        <Toggle label="Send with Enter" description="When off, use Ctrl/⌘ + Enter to send and Enter for a new line." checked={settings.sendOnEnter} onChange={(v) => update({ sendOnEnter: v })} />
        <Toggle label="Show suggested questions" checked={settings.showSuggestions} onChange={(v) => update({ showSuggestions: v })} />
        <Toggle label="Compact messages" checked={settings.compactMessages} onChange={(v) => update({ compactMessages: v })} />
      </Card>
      <Card className="mb-6 p-6">
        <h2 className="mb-3 font-semibold">AI service</h2>
        {agents.data && (
          <p className={cn('text-sm', agents.data[0]?.aiConfigured ? 'text-emerald-600' : 'text-amber-600')}>
            {agents.data[0]?.aiConfigured ? 'The AI service is configured on the server.' : 'The AI service is not configured. Set OPENAI_API_KEY in the backend environment.'}
          </p>
        )}
        <p className="mt-2 text-xs text-muted">API keys are stored only on the server and are never sent to the browser.</p>
      </Card>
      {isAdmin(user) && (
        <Card className="mb-6 flex items-center justify-between p-6">
          <div>
            <h2 className="font-semibold">Administration</h2>
            <p className="text-sm text-muted">Manage user roles and account access.</p>
          </div>
          <Link to="/admin/users"><Button variant="outline">Manage users</Button></Link>
        </Card>
      )}
      <Button variant="ghost" onClick={reset}>Reset preferences</Button>
    </div>
  )
}
