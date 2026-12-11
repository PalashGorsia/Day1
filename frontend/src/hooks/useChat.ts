import { useCallback, useRef, useState } from 'react'
import { agentService, conversationService } from '../services/agentService'
import { errorMessage } from '../services/api'
import type { AgentType, ChatMessage } from '../types'

/** Chat state for one agent: messages, the active conversation, sending state and errors. */
export function useChat(agent: AgentType, onConversationChange?: (id: number | null, title?: string) => void) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [conversationId, setConversationId] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)

  const reset = useCallback(() => {
    setMessages([])
    setConversationId(null)
    setError(null)
    onConversationChange?.(null)
  }, [onConversationChange])

  const load = useCallback(async (id: number) => {
    setLoadingHistory(true)
    setError(null)
    try {
      const detail = await conversationService.get(id)
      if (detail.conversation.agentType !== agent) {
        setError('That conversation belongs to a different assistant.')
        return
      }
      setMessages(detail.messages)
      setConversationId(id)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setLoadingHistory(false)
    }
  }, [agent])

  const send = useCallback(
    async (text: string, retryOf?: string | number) => {
      const message = text.trim()
      if (!message || inFlight.current) return
      inFlight.current = true
      setError(null)
      const tempId = retryOf ?? `local-${Date.now()}`
      setMessages((m) =>
        retryOf
          ? m.map((x) => (x.id === retryOf ? { ...x, failed: false } : x))
          : [...m, { id: tempId, role: 'user', content: message, createdAt: new Date().toISOString() }],
      )
      setSending(true)
      try {
        const res = await agentService.chat(agent, message, conversationId)
        setMessages((m) => [...m, res.reply])
        if (res.conversationId !== conversationId) {
          setConversationId(res.conversationId)
          onConversationChange?.(res.conversationId, res.title)
        }
      } catch (e) {
        setMessages((m) => m.map((x) => (x.id === tempId ? { ...x, failed: true } : x)))
        setError(errorMessage(e))
      } finally {
        setSending(false)
        inFlight.current = false
      }
    },
    [agent, conversationId, onConversationChange],
  )

  return { messages, conversationId, sending, loadingHistory, error, send, load, reset, setError }
}
