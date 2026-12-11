export type Role = 'system' | 'user' | 'assistant' | 'tool'

export interface ToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
}

export interface ChatMessage {
  role: Role
  content: string
  toolCalls?: ToolCall[]
  toolCallId?: string
  toolName?: string
}

export interface ToolParameterSchema {
  type: 'object'
  properties: Record<
    string,
    {
      type: 'string'
      description: string
      enum?: string[]
    }
  >
  required: string[]
}

export interface ToolDefinition {
  name: string
  description: string
  parameters: ToolParameterSchema
}

export interface ToolExecutionLog {
  toolName: string
  arguments: Record<string, unknown>
  result: unknown
  timestamp: string
}

export interface AppointmentRecord {
  id: string
  patientName: string
  service: string
  date: string
  time: string
  phone?: string
  status: 'booked' | 'cancelled'
  createdAt: string
}

export interface FlowerOrderRecord {
  id: string
  flowerType: string
  recipientName: string
  deliveryAddress: string
  occasion?: string
  status: 'confirmed'
  createdAt: string
}

export interface DatabaseState {
  appointments: AppointmentRecord[]
  flowerOrders: FlowerOrderRecord[]
}

export type ProviderName = 'gemini' | 'openai' | 'ollama' | 'simulator'

export interface LlmResponse {
  provider: ProviderName
  content: string
  toolCalls: ToolCall[]
}

export interface AgentTurnResult {
  reply: string
  provider: ProviderName
  toolLogs: ToolExecutionLog[]
}
