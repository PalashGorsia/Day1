import { detectProvider, generateLlmResponse } from './llm.ts'
import { AGENT_TOOLS, executeTool } from './tools.ts'
import type { AgentTurnResult, ChatMessage, ProviderName, ToolExecutionLog } from './types.ts'

const MAX_TOOL_HOPS = 5

const SYSTEM_PROMPT = `You are a helpful, interactive multi-service AI Agent that replaces traditional static web forms.
You can handle two domains through your tools:
1. Clinical Appointments: checking open slots (get_clinic_slots), booking appointments (book_clinic_appointment), listing appointments (list_clinic_appointments), and cancelling appointments (cancel_clinic_appointment).
2. Florist Orders: placing flower orders (order_flowers) and listing flower orders (list_flower_orders).

Rules:
- First understand the user's intent (clinic vs florist).
- If required details are missing (e.g., patientName, service, date, time for clinic booking; or flowerType, recipientName, deliveryAddress for florist), ask concise, friendly follow-up questions to collect them before calling the write tool.
- When you have the required fields, call the appropriate tool so the data is persisted to the database.
- Never fabricate booking IDs or database records; always rely on tool results.`

export class InteractiveAgent {
  private readonly history: ChatMessage[]
  private readonly dbPath?: string
  private readonly forcedProvider?: ProviderName

  constructor(options?: { dbPath?: string; provider?: ProviderName }) {
    this.dbPath = options?.dbPath
    this.forcedProvider = options?.provider
    this.history = [{ role: 'system', content: SYSTEM_PROMPT }]
  }

  getProvider(): ProviderName {
    return this.forcedProvider ?? detectProvider()
  }

  getHistory(): ChatMessage[] {
    return [...this.history]
  }

  reset(): void {
    this.history.splice(1)
  }

  async chat(userInput: string): Promise<AgentTurnResult> {
    this.history.push({ role: 'user', content: userInput })
    const toolLogs: ToolExecutionLog[] = []
    let activeProvider = this.getProvider()

    for (let step = 0; step < MAX_TOOL_HOPS; step += 1) {
      const llmReply = await generateLlmResponse(this.history, AGENT_TOOLS, this.forcedProvider)
      activeProvider = llmReply.provider

      if (llmReply.toolCalls.length === 0) {
        const finalReply = llmReply.content || 'Done.'
        this.history.push({ role: 'assistant', content: finalReply })
        return {
          reply: finalReply,
          provider: activeProvider,
          toolLogs
        }
      }

      this.history.push({
        role: 'assistant',
        content: llmReply.content,
        toolCalls: llmReply.toolCalls
      })

      for (const tc of llmReply.toolCalls) {
        const result = executeTool(tc.name, tc.arguments, this.dbPath)
        toolLogs.push({
          toolName: tc.name,
          arguments: tc.arguments,
          result,
          timestamp: new Date().toISOString()
        })
        this.history.push({
          role: 'tool',
          toolCallId: tc.id,
          toolName: tc.name,
          content: JSON.stringify(result)
        })
      }
    }

    const fallback = 'I reached the maximum number of tool steps for this turn. Please try again.'
    this.history.push({ role: 'assistant', content: fallback })
    return {
      reply: fallback,
      provider: activeProvider,
      toolLogs
    }
  }
}
