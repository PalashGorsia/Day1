import { api } from './api'
import type { AgentInfo, AgentType, ChatResponse, Conversation, ConversationDetail, Page } from '../types'

export const agentService = {
  list: () => api.get<AgentInfo[]>('/api/agents').then((r) => r.data),
  chat: (agent: AgentType, message: string, conversationId?: number | null) =>
    api
      .post<ChatResponse>(`/api/agents/${agent.toLowerCase()}/chat`, {
        message,
        conversationId: conversationId ?? undefined,
      })
      .then((r) => r.data),
}

export const conversationService = {
  list: (params: { agent?: AgentType; page?: number; size?: number }) =>
    api
      .get<Page<Conversation>>('/api/conversations', {
        params: { ...params, agent: params.agent?.toLowerCase() },
      })
      .then((r) => r.data),
  get: (id: number) => api.get<ConversationDetail>(`/api/conversations/${id}`).then((r) => r.data),
  rename: (id: number, title: string) =>
    api.patch<Conversation>(`/api/conversations/${id}`, { title }).then((r) => r.data),
  remove: (id: number) => api.delete(`/api/conversations/${id}`),
}
