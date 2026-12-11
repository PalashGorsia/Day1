import type { ChatMessage, LlmResponse, ProviderName, ToolCall, ToolDefinition } from './types.ts'

export function detectProvider(): ProviderName {
  if (process.env.GEMINI_API_KEY?.trim()) {
    return 'gemini'
  }
  if (process.env.OPENAI_API_KEY?.trim()) {
    return 'openai'
  }
  if (process.env.OLLAMA_MODEL?.trim()) {
    return 'ollama'
  }
  return 'simulator'
}

export async function generateLlmResponse(
  messages: ChatMessage[],
  tools: ToolDefinition[],
  forcedProvider?: ProviderName
): Promise<LlmResponse> {
  const provider = forcedProvider ?? detectProvider()

  switch (provider) {
    case 'gemini':
      return callGemini(messages, tools)
    case 'openai':
      return callOpenAi(messages, tools)
    case 'ollama':
      return callOllama(messages, tools)
    case 'simulator':
      return runLocalSimulator(messages)
  }
}

async function callOpenAi(messages: ChatMessage[], tools: ToolDefinition[]): Promise<LlmResponse> {
  const apiKey = process.env.OPENAI_API_KEY?.trim()
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not set')
  }
  const model = process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini'

  const openAiMessages = messages.map(msg => {
    if (msg.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: msg.content
      }
    }
    if (msg.role === 'assistant' && msg.toolCalls?.length) {
      return {
        role: 'assistant',
        content: msg.content || null,
        tool_calls: msg.toolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments)
          }
        }))
      }
    }
    return {
      role: msg.role,
      content: msg.content
    }
  })

  const openAiTools = tools.map(tool => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }
  }))

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model,
      messages: openAiMessages,
      tools: openAiTools,
      tool_choice: 'auto'
    })
  })

  if (!response.ok) {
    const errText = await response.text()
    throw new Error(`OpenAI API error (${response.status}): ${errText}`)
  }

  const data = (await response.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null
        tool_calls?: Array<{
          id: string
          function: { name: string; arguments: string }
        }>
      }
    }>
  }

  const msg = data.choices?.[0]?.message
  const toolCalls: ToolCall[] = (msg?.tool_calls ?? []).map(tc => ({
    id: tc.id,
    name: tc.function.name,
    arguments: safeJsonParse(tc.function.arguments)
  }))

  return {
    provider: 'openai',
    content: msg?.content ?? '',
    toolCalls
  }
}

async function callGemini(messages: ChatMessage[], tools: ToolDefinition[]): Promise<LlmResponse> {
  const apiKey = process.env.GEMINI_API_KEY?.trim()
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not set')
  }
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash'
  const systemMessage = messages.find(m => m.role === 'system')?.content

  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = []

  for (const msg of messages) {
    if (msg.role === 'system') {
      continue
    }
    if (msg.role === 'user') {
      contents.push({
        role: 'user',
        parts: [{ text: msg.content }]
      })
    } else if (msg.role === 'assistant') {
      const parts: Array<Record<string, unknown>> = []
      if (msg.content) {
        parts.push({ text: msg.content })
      }
      if (msg.toolCalls?.length) {
        for (const tc of msg.toolCalls) {
          parts.push({
            functionCall: {
              name: tc.name,
              args: tc.arguments
            }
          })
        }
      }
      contents.push({ role: 'model', parts })
    } else if (msg.role === 'tool') {
      contents.push({
        role: 'user',
        parts: [
          {
            functionResponse: {
              name: msg.toolName ?? 'tool',
              response: {
                result: safeJsonParse(msg.content)
              }
            }
          }
        ]
      })
    }
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(systemMessage ? { systemInstruction: { parts: [{ text: systemMessage }] } } : {}),
      contents,
      tools: [
        {
          functionDeclarations: tools.map(tool => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters
          }))
        }
      ]
    })
  })

  if (!response.ok) {
    const errText = await response.text()
    throw new Error(`Gemini API error (${response.status}): ${errText}`)
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string
          functionCall?: { name: string; args?: Record<string, unknown> }
        }>
      }
    }>
  }

  const parts = data.candidates?.[0]?.content?.parts ?? []
  const textParts = parts.filter(p => typeof p.text === 'string').map(p => p.text ?? '')
  const toolCalls: ToolCall[] = parts
    .filter(p => p.functionCall)
    .map((p, idx) => ({
      id: `gemini-call-${Date.now()}-${idx}`,
      name: p.functionCall!.name,
      arguments: p.functionCall!.args ?? {}
    }))

  return {
    provider: 'gemini',
    content: textParts.join('\n').trim(),
    toolCalls
  }
}

async function callOllama(messages: ChatMessage[], tools: ToolDefinition[]): Promise<LlmResponse> {
  const model = process.env.OLLAMA_MODEL?.trim()
  if (!model) {
    throw new Error('OLLAMA_MODEL is not set')
  }
  const baseUrl = (process.env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434').replace(/\/$/, '')

  const ollamaMessages = messages.map(msg => {
    if (msg.role === 'tool') {
      return {
        role: 'tool',
        content: msg.content
      }
    }
    if (msg.role === 'assistant' && msg.toolCalls?.length) {
      return {
        role: 'assistant',
        content: msg.content,
        tool_calls: msg.toolCalls.map(tc => ({
          function: {
            name: tc.name,
            arguments: tc.arguments
          }
        }))
      }
    }
    return {
      role: msg.role,
      content: msg.content
    }
  })

  const ollamaTools = tools.map(tool => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }
  }))

  const response = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      messages: ollamaMessages,
      tools: ollamaTools
    })
  })

  if (!response.ok) {
    const errText = await response.text()
    throw new Error(`Ollama API error (${response.status}): ${errText}`)
  }

  const data = (await response.json()) as {
    message?: {
      content?: string
      tool_calls?: Array<{
        function: { name: string; arguments: Record<string, unknown> }
      }>
    }
  }

  const toolCalls: ToolCall[] = (data.message?.tool_calls ?? []).map((tc, idx) => ({
    id: `ollama-call-${Date.now()}-${idx}`,
    name: tc.function.name,
    arguments: tc.function.arguments ?? {}
  }))

  return {
    provider: 'ollama',
    content: data.message?.content ?? '',
    toolCalls
  }
}

function safeJsonParse(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return { value: parsed }
  } catch {
    return { raw }
  }
}

/**
 * Built-in local demo simulator used ONLY when no external LLM key or Ollama model is configured.
 * Demonstrates intent detection, interactive follow-up questions, and real tool calling.
 */
function runLocalSimulator(messages: ChatMessage[]): LlmResponse {
  const lastMsg = messages[messages.length - 1]

  // If we just executed a tool, summarize its real output for the user
  if (lastMsg?.role === 'tool') {
    const parsed = safeJsonParse(lastMsg.content)
    switch (lastMsg.toolName) {
      case 'get_clinic_slots': {
        const slots = Array.isArray(parsed.availableSlots) ? parsed.availableSlots.join(', ') : 'none'
        return {
          provider: 'simulator',
          content: `Available clinic slots on ${String(parsed.date)} for ${String(parsed.service)}: ${slots}. Which time would you like to book?`,
          toolCalls: []
        }
      }
      case 'book_clinic_appointment': {
        if (parsed.success === false) {
          const alts = Array.isArray(parsed.availableSlots) ? parsed.availableSlots.join(', ') : 'none'
          return {
            provider: 'simulator',
            content: `${String(parsed.error)} Available slots for that day: ${alts}. Please pick another slot.`,
            toolCalls: []
          }
        }
        const apt = parsed.appointment as Record<string, unknown>
        return {
          provider: 'simulator',
          content: `Booked! Appointment ${String(apt.id)} confirmed for ${String(apt.patientName)} (${String(apt.service)}) on ${String(apt.date)} at ${String(apt.time)}.`,
          toolCalls: []
        }
      }
      case 'cancel_clinic_appointment': {
        if (parsed.success === false) {
          return { provider: 'simulator', content: String(parsed.error), toolCalls: [] }
        }
        const apt = parsed.appointment as Record<string, unknown>
        return {
          provider: 'simulator',
          content: `Cancelled appointment ${String(apt.id)} for ${String(apt.patientName)}.`,
          toolCalls: []
        }
      }
      case 'list_clinic_appointments': {
        const list = Array.isArray(parsed.appointments) ? (parsed.appointments as Array<Record<string, unknown>>) : []
        if (!list.length) {
          return { provider: 'simulator', content: 'No clinic appointments found in the database yet.', toolCalls: [] }
        }
        const summary = list
          .map(
            a =>
              `- ${String(a.id)}: ${String(a.patientName)} | ${String(a.service)} | ${String(a.date)} ${String(a.time)} (${String(a.status)})`
          )
          .join('\n')
        return { provider: 'simulator', content: `Here are the clinic appointments:\n${summary}`, toolCalls: [] }
      }
      case 'order_flowers': {
        const order = parsed.order as Record<string, unknown>
        return {
          provider: 'simulator',
          content: `Florist order ${String(order.id)} confirmed! Sending ${String(order.flowerType)} to ${String(order.recipientName)} at ${String(order.deliveryAddress)}.`,
          toolCalls: []
        }
      }
      case 'list_flower_orders': {
        const orders = Array.isArray(parsed.flowerOrders) ? (parsed.flowerOrders as Array<Record<string, unknown>>) : []
        if (!orders.length) {
          return { provider: 'simulator', content: 'No flower orders found in the database yet.', toolCalls: [] }
        }
        const summary = orders
          .map(
            o =>
              `- ${String(o.id)}: ${String(o.flowerType)} for ${String(o.recipientName)} -> ${String(o.deliveryAddress)}`
          )
          .join('\n')
        return { provider: 'simulator', content: `Here are the florist orders:\n${summary}`, toolCalls: [] }
      }
      default:
        return { provider: 'simulator', content: JSON.stringify(parsed), toolCalls: [] }
    }
  }

  // Gather recent user messages since last completed action
  const userTexts = collectActiveTurnUserTexts(messages)
  const combined = userTexts.join(' | ')
  const lower = combined.toLowerCase()

  // 1. List orders / appointments
  if (/\b(list|show|my|view|all)\b/.test(lower) && /\b(flower|florist|bouquet|rose|order)\b/.test(lower)) {
    return {
      provider: 'simulator',
      content: '',
      toolCalls: [{ id: `sim-${Date.now()}`, name: 'list_flower_orders', arguments: {} }]
    }
  }

  if (/\b(list|show|my|view|all)\b/.test(lower) && /\b(appointment|booking|clinic|schedule)\b/.test(lower)) {
    return {
      provider: 'simulator',
      content: '',
      toolCalls: [{ id: `sim-${Date.now()}`, name: 'list_clinic_appointments', arguments: {} }]
    }
  }

  // 2. Cancel appointment
  if (/\bcancel\b/.test(lower)) {
    const idMatch = combined.match(/\b(APT-\d+)\b/i)
    if (!idMatch) {
      return {
        provider: 'simulator',
        content: 'Sure, please share the appointment ID you want to cancel (for example, APT-001).',
        toolCalls: []
      }
    }
    return {
      provider: 'simulator',
      content: '',
      toolCalls: [
        {
          id: `sim-${Date.now()}`,
          name: 'cancel_clinic_appointment',
          arguments: { appointmentId: idMatch[1].toUpperCase() }
        }
      ]
    }
  }

  // 3. Check slots
  if (/\b(slot|slots|availability|available)\b/.test(lower) && !/\bbook\b/.test(lower)) {
    const date = extractDate(combined)
    if (!date) {
      return {
        provider: 'simulator',
        content: 'Which date would you like me to check clinic slots for? (e.g. tomorrow or 2026-12-12)',
        toolCalls: []
      }
    }
    const service = extractClinicService(combined)
    return {
      provider: 'simulator',
      content: '',
      toolCalls: [
        {
          id: `sim-${Date.now()}`,
          name: 'get_clinic_slots',
          arguments: service ? { date, service } : { date }
        }
      ]
    }
  }

  // 4. Florist intent (matches the transcript's clinic vs florist example)
  if (/\b(florist|flower|flowers|roses|rose|lily|lilies|bouquet|tulip)\b/.test(lower)) {
    const flowerType = extractFlowerType(combined)
    const recipientName = extractField(combined, ['for ', 'recipient ', 'to '], ['at ', 'address ', 'for '])
    const deliveryAddress = extractAddress(combined)

    const missing: string[] = []
    if (!flowerType) missing.push('flower type (e.g. red roses)')
    if (!recipientName) missing.push('recipient name')
    if (!deliveryAddress) missing.push('delivery address')

    if (missing.length) {
      return {
        provider: 'simulator',
        content: `I can place that florist order for you! Please tell me the ${missing.join(', ')}.`,
        toolCalls: []
      }
    }

    return {
      provider: 'simulator',
      content: '',
      toolCalls: [
        {
          id: `sim-${Date.now()}`,
          name: 'order_flowers',
          arguments: {
            flowerType,
            recipientName,
            deliveryAddress
          }
        }
      ]
    }
  }

  // 5. Clinic appointment booking intent
  if (/\b(clinic|appointment|book|cleaning|checkup|dental|doctor|consultation|visit)\b/.test(lower)) {
    const patientName = extractPatientName(combined)
    const service = extractClinicService(combined)
    const date = extractDate(combined)
    const time = extractTime(combined)

    const missing: string[] = []
    if (!patientName) missing.push('your full name')
    if (!service) missing.push('the service (e.g. teeth cleaning or checkup)')
    if (!date) missing.push('preferred date (e.g. tomorrow or 2026-12-12)')
    if (!time) missing.push('preferred time slot (09:30, 11:00, 14:30, or 16:00)')

    if (missing.length) {
      return {
        provider: 'simulator',
        content: `I'd be happy to help book your clinical appointment. Could you provide ${missing.join(', ')}?`,
        toolCalls: []
      }
    }

    return {
      provider: 'simulator',
      content: '',
      toolCalls: [
        {
          id: `sim-${Date.now()}`,
          name: 'book_clinic_appointment',
          arguments: { patientName, service, date, time }
        }
      ]
    }
  }

  return {
    provider: 'simulator',
    content:
      'Hi! I am your interactive service agent. I can:\n1) Check clinic slots or book/cancel a clinical appointment (e.g. teeth cleaning)\n2) Place a florist order (e.g. send roses)\nWhat would you like to do?',
    toolCalls: []
  }
}

function collectActiveTurnUserTexts(messages: ChatMessage[]): string[] {
  const texts: string[] = []
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]
    if (m.role === 'system') continue
    if (m.role === 'tool') break
    if (m.role === 'user') {
      texts.unshift(m.content)
    }
  }
  return texts
}

function extractDate(text: string): string | null {
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/)
  if (iso) return iso[1]
  if (/\btoday\b/i.test(text)) {
    return new Date().toISOString().slice(0, 10)
  }
  if (/\btomorrow\b/i.test(text)) {
    const d = new Date()
    d.setDate(d.getDate() + 1)
    return d.toISOString().slice(0, 10)
  }
  return null
}

function extractTime(text: string): string | null {
  const hhmm = text.match(/\b(09:30|11:00|14:30|16:00|\d{1,2}:\d{2})\b/)
  if (hhmm) return hhmm[1].padStart(5, '0')
  const ampm = text.match(/\b(\d{1,2})\s*(am|pm)\b/i)
  if (!ampm) return null
  let hour = Number(ampm[1])
  const period = ampm[2].toLowerCase()
  if (period === 'pm' && hour < 12) hour += 12
  if (period === 'am' && hour === 12) hour = 0
  return `${String(hour).padStart(2, '0')}:00`
}

function extractClinicService(text: string): string | null {
  const services = ['teeth cleaning', 'dental cleaning', 'cleaning', 'dental checkup', 'checkup', 'consultation']
  const lower = text.toLowerCase()
  for (const s of services) {
    if (lower.includes(s)) return s
  }
  return null
}

function extractPatientName(text: string): string | null {
  const explicit = text.match(/\b(?:my name is|name is|name:|i am|i'm|patient)\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)/i)
  if (explicit) return capitalizeWords(explicit[1])

  const forMatch = text.match(
    /\bfor\s+([A-Za-z]{2,20}(?:\s+[A-Za-z]{2,20})?)(?=\s+(?:on|at|tomorrow|today|for)\b|,|\||$)/i
  )
  if (forMatch && !/\b(teeth|dental|cleaning|checkup|consultation|clinic|tomorrow|today)\b/i.test(forMatch[1])) {
    return capitalizeWords(forMatch[1])
  }

  const segments = text.split('|').map(s => s.trim())
  for (const seg of segments) {
    if (
      /^[a-zA-Z]{2,20}(?:\s+[a-zA-Z]{2,20})?$/.test(seg) &&
      !/\b(today|tomorrow|cleaning|checkup|book|clinic)\b/i.test(seg)
    ) {
      return capitalizeWords(seg)
    }
    const commaFirst = seg.match(/^([A-Za-z]+(?:\s+[A-Za-z]+)?)\s*,/)
    if (commaFirst && !/\b(hi|hello|please|book|today|tomorrow|yes|no)\b/i.test(commaFirst[1])) {
      return capitalizeWords(commaFirst[1])
    }
  }
  return null
}

function extractFlowerType(text: string): string | null {
  const match = text.match(/\b(red roses|white roses|roses|lilies|tulips|mixed bouquet|orchids)\b/i)
  return match ? match[1].toLowerCase() : null
}

function extractField(text: string, prefixes: string[], stops: string[]): string | null {
  const lower = text.toLowerCase()
  for (const prefix of prefixes) {
    const idx = lower.indexOf(prefix)
    if (idx === -1) continue
    let rest = text.slice(idx + prefix.length).trim()
    for (const stop of stops) {
      const stopIdx = rest.toLowerCase().indexOf(` ${stop}`)
      if (stopIdx !== -1) {
        rest = rest.slice(0, stopIdx).trim()
      }
    }
    const cleaned = rest.split(/[,|]/)[0]?.trim()
    if (cleaned && cleaned.length >= 2 && !/\b(birthday|anniversary|delivery)\b/i.test(cleaned)) {
      return cleaned
    }
  }
  return null
}

function extractAddress(text: string): string | null {
  const match = text.match(/\b(?:address(?:\s+is)?|at|to)\s+(\d+\s+[A-Za-z0-9\s,.-]{4,50})/i)
  if (match) {
    return match[1].split('|')[0].trim()
  }
  return null
}

function capitalizeWords(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map(w => w[0].toUpperCase() + w.slice(1).toLowerCase())
    .join(' ')
}
