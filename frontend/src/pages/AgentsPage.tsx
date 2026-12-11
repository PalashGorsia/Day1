import { Link } from 'react-router-dom'
import { CheckCircle2, AlertTriangle, Wrench } from 'lucide-react'
import { useAsync } from '../hooks/useAsync'
import { agentService } from '../services/agentService'
import { Card, ErrorBanner, PageHeader, Spinner } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { AgentAvatar } from '../components/chat/AgentAvatar'

export default function AgentsPage() {
  const { data, loading, error, reload } = useAsync(() => agentService.list(), [])
  return (
    <div>
      <PageHeader title="AI Assistants" subtitle="Each assistant has its own expertise, tools and conversation history." />
      {loading && <Spinner />}
      {error && <ErrorBanner message={error} onRetry={reload} />}
      <div className="grid gap-6 lg:grid-cols-2">
        {data?.map((a) => (
          <Card key={a.type} className="flex flex-col p-6">
            <div className="flex items-center gap-4">
              <AgentAvatar agent={a.type} size="lg" />
              <div>
                <h2 className="text-lg font-semibold">{a.name}</h2>
                <p className="text-sm text-muted">{a.description}</p>
              </div>
            </div>
            <p className={`mt-4 inline-flex items-center gap-1.5 text-xs ${a.aiConfigured ? 'text-emerald-600' : 'text-amber-600'}`}>
              {a.aiConfigured ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
              {a.aiConfigured ? 'AI service connected' : 'AI service not configured on the server'}
            </p>
            <div className="mt-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Try asking</p>
              <ul className="space-y-1 text-sm">
                {a.suggestedPrompts.slice(0, 4).map((p) => (
                  <li key={p} className="rounded-lg bg-surface-2 px-3 py-1.5">“{p}”</li>
                ))}
              </ul>
            </div>
            <details className="mt-4 text-sm">
              <summary className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
                <Wrench className="h-3.5 w-3.5" /> {a.tools.length} backend tools
              </summary>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {a.tools.map((t) => (
                  <code key={t} className="rounded bg-surface-2 px-1.5 py-0.5 text-xs">{t}</code>
                ))}
              </div>
            </details>
            <div className="mt-6 flex-1" />
            <Link to={`/chat/${a.type.toLowerCase()}`}>
              <Button className="w-full">Start chatting</Button>
            </Link>
          </Card>
        ))}
      </div>
    </div>
  )
}
