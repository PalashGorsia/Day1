import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { History, AlertTriangle, PanelLeft, X } from 'lucide-react'
import type { AgentInfo, AgentType, Conversation } from '../types'
import { agentService, conversationService } from '../services/agentService'
import { errorMessage } from '../services/api'
import { useChat } from '../hooks/useChat'
import { useSettings } from '../contexts/SettingsContext'
import { useToast } from '../contexts/ToastContext'
import { AgentAvatar, AGENT_THEME } from '../components/chat/AgentAvatar'
import { MessageBubble } from '../components/chat/MessageBubble'
import { TypingIndicator } from '../components/chat/TypingIndicator'
import { SuggestedPrompts } from '../components/chat/SuggestedPrompts'
import { ChatInput } from '../components/chat/ChatInput'
import { ConversationSidebar } from '../components/chat/ConversationSidebar'
import { RichText } from '../components/chat/RichText'
import { ConfirmDialog } from '../components/ui/Modal'
import { ErrorBanner } from '../components/ui/Card'
import { cn } from '../utils/cn'

export default function AgentChatPage({ agent }: { agent: AgentType }) {
  const theme = AGENT_THEME[agent]
  const { settings } = useSettings()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const [info, setInfo] = useState<AgentInfo | null>(null)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [toDelete, setToDelete] = useState<Conversation | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const refreshList = useCallback(() => {
    conversationService
      .list({ agent, size: 50 })
      .then((p) => setConversations(p.content))
      .catch(() => undefined)
      .finally(() => setListLoading(false))
  }, [agent])

  const onConversationChange = useCallback(
    (id: number | null) => {
      setParams(id ? { c: String(id) } : {}, { replace: true })
      refreshList()
    },
    [setParams, refreshList],
  )

  const chat = useChat(agent, onConversationChange)
  const { messages, sending, send, load, reset, conversationId } = chat

  useEffect(() => {
    agentService
      .list()
      .then((all) => setInfo(all.find((a) => a.type === agent) ?? null))
      .catch((e) => toast.error(errorMessage(e)))
    refreshList()
  }, [agent, refreshList, toast])

  // Load the conversation referenced in the URL (e.g. from history), once.
  const requested = params.get('c')
  useEffect(() => {
    const id = requested ? Number(requested) : null
    if (id && id !== conversationId) load(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages.length, sending])

  const onDeleteConfirmed = async () => {
    if (!toDelete) return
    try {
      await conversationService.remove(toDelete.id)
      if (toDelete.id === conversationId) reset()
      refreshList()
      toast.success('Conversation deleted')
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setToDelete(null)
    }
  }

  const select = (id: number) => {
    setSidebarOpen(false)
    setParams({ c: String(id) }, { replace: true }) // the URL effect loads it
  }

  const lastUserFailed = messages.length > 0 && messages[messages.length - 1].role === 'user' && messages[messages.length - 1].failed

  return (
    <div className="relative flex h-full">
      {/* Conversation list */}
      <div className={cn('fixed inset-y-0 left-0 z-40 w-72 border-r border-line bg-surface transition-transform lg:static lg:z-auto lg:translate-x-0', sidebarOpen ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex items-center justify-between border-b border-line px-4 py-3 lg:hidden">
          <span className="text-sm font-semibold">Conversations</span>
          <button onClick={() => setSidebarOpen(false)} aria-label="Close conversations">
            <X className="h-5 w-5" />
          </button>
        </div>
        <ConversationSidebar
          conversations={conversations}
          activeId={conversationId}
          loading={listLoading}
          onSelect={select}
          onNew={() => {
            reset()
            setSidebarOpen(false)
          }}
          onDelete={setToDelete}
        />
      </div>
      {sidebarOpen && <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setSidebarOpen(false)} />}

      {/* Chat */}
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-line bg-surface px-4 py-3">
          <button className="rounded-lg p-1.5 text-muted hover:bg-surface-2 lg:hidden" onClick={() => setSidebarOpen(true)} aria-label="Show conversations">
            <PanelLeft className="h-5 w-5" />
          </button>
          <AgentAvatar agent={agent} />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold">{info?.name ?? theme.name}</h1>
            <p className="truncate text-xs text-muted">{sending ? `${theme.short} is typing…` : info?.description}</p>
          </div>
          <span className={cn('ml-auto hidden items-center gap-1 rounded-full px-2 py-0.5 text-[11px] sm:inline-flex', theme.soft, theme.text)}>
            <History className="h-3 w-3" /> {conversations.length} saved
          </span>
        </header>

        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          <div className="mx-auto flex max-w-4xl flex-col gap-5">
            {info && !info.aiConfigured && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                The AI service is not configured on the server (OPENAI_API_KEY is missing). Messages cannot be answered until an administrator configures it.
              </div>
            )}

            {chat.loadingHistory && <p className="text-center text-sm text-muted">Loading conversation…</p>}

            {messages.length === 0 && !chat.loadingHistory && (
              <div className="animate-fade-up flex flex-col items-center py-6 text-center">
                <AgentAvatar agent={agent} size="lg" />
                <h2 className="mt-4 text-xl font-semibold">{info?.name ?? theme.name}</h2>
                <div className="mt-3 max-w-xl rounded-2xl border border-line bg-surface px-5 py-4 text-left text-sm">
                  <RichText text={info?.welcomeMessage ?? 'Hello! How can I help you today?'} />
                </div>
                {settings.showSuggestions && info && (
                  <div className="mt-5 flex justify-center">
                    <SuggestedPrompts prompts={info.suggestedPrompts} onPick={(p) => send(p)} disabled={sending} />
                  </div>
                )}
              </div>
            )}

            {messages.map((m) => (
              <MessageBubble
                key={m.id}
                message={m}
                avatar={<AgentAvatar agent={agent} size="sm" />}
                onAction={(t) => send(t)}
                onRetry={m.failed ? () => send(m.content ?? '', m.id) : undefined}
                busy={sending}
                compact={settings.compactMessages}
              />
            ))}

            {sending && <TypingIndicator label={theme.short} />}
            {chat.error && !lastUserFailed && <ErrorBanner message={chat.error} />}
            {chat.error && lastUserFailed && <p className="text-center text-xs text-red-600">{chat.error}</p>}
          </div>
        </div>

        <div className="border-t border-line bg-app px-4 py-3 sm:px-6">
          <div className="mx-auto max-w-4xl space-y-2">
            {settings.showSuggestions && messages.length > 0 && messages.length < 3 && info && (
              <SuggestedPrompts scroll prompts={info.suggestedPrompts.slice(0, 3)} onPick={(p) => send(p)} disabled={sending} />
            )}
            <ChatInput
              onSend={(t) => send(t)}
              disabled={sending}
              sendOnEnter={settings.sendOnEnter}
              placeholder={agent === 'CLINIC' ? 'Ask about doctors or appointments…' : 'Ask about flowers, delivery or your order…'}
            />
            <p className="text-center text-[11px] text-muted">
              {agent === 'CLINIC'
                ? 'Clara cannot give medical advice. In an emergency, call your local emergency number.'
                : 'Prices, stock and delivery dates are always checked live before ordering.'}
            </p>
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={!!toDelete}
        title="Delete conversation?"
        message={`"${toDelete?.title}" will be permanently deleted. Bookings and orders made in it are not affected.`}
        confirmLabel="Delete"
        danger
        onConfirm={onDeleteConfirmed}
        onClose={() => setToDelete(null)}
      />
    </div>
  )
}
