/** Provider-neutral LLM contracts. Swap vendors by writing one adapter implementing LLMProvider. */

export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON string, exactly as produced by the model. */
  arguments: string;
}

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ToolSpec[];
  temperature?: number;
  /** Ask for a JSON reply conforming to this schema (structured output). */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
}

export interface ChatResult {
  content: string | null;
  toolCalls: ToolCall[];
  usage: { promptTokens: number; completionTokens: number };
}

export interface LLMProvider {
  chat(req: ChatRequest): Promise<ChatResult>;
}

export class LLMUnavailableError extends Error {
  constructor(message = 'The language model is temporarily unavailable') {
    super(message);
  }
}
