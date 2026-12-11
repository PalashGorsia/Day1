import OpenAI from 'openai';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import {
  LLMUnavailableError,
  type ChatMessage,
  type ChatRequest,
  type ChatResult,
  type LLMProvider,
} from './provider.js';

function toOpenAI(messages: ChatMessage[]): ChatCompletionMessageParam[] {
  return messages.map((m): ChatCompletionMessageParam => {
    switch (m.role) {
      case 'assistant':
        return {
          role: 'assistant',
          content: m.content,
          ...(m.toolCalls?.length
            ? {
                tool_calls: m.toolCalls.map((t) => ({
                  id: t.id,
                  type: 'function' as const,
                  function: { name: t.name, arguments: t.arguments },
                })),
              }
            : {}),
        };
      case 'tool':
        return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
      default:
        return { role: m.role, content: m.content };
    }
  });
}

export interface OpenAIProviderOptions {
  apiKey: string;
  timeoutMs?: number;
  /** SDK-level retries with backoff on 429 / 5xx / network errors. */
  maxRetries?: number;
  /** Consecutive failures before the circuit opens. */
  breakerThreshold?: number;
  breakerCooldownMs?: number;
}

export class OpenAIProvider implements LLMProvider {
  private client: OpenAI;
  private failures = 0;
  private openUntil = 0;

  constructor(private opts: OpenAIProviderOptions) {
    this.client = new OpenAI({
      apiKey: opts.apiKey,
      timeout: opts.timeoutMs ?? 30_000,
      maxRetries: opts.maxRetries ?? 3,
    });
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    if (Date.now() < this.openUntil) throw new LLMUnavailableError();
    try {
      const res = await this.client.chat.completions.create({
        model: req.model,
        messages: toOpenAI(req.messages),
        temperature: req.temperature ?? 0.2,
        ...(req.tools?.length
          ? {
              tools: req.tools.map((t) => ({
                type: 'function' as const,
                function: { name: t.name, description: t.description, parameters: t.parameters },
              })),
            }
          : {}),
        ...(req.jsonSchema
          ? {
              response_format: {
                type: 'json_schema' as const,
                json_schema: { name: req.jsonSchema.name, strict: true, schema: req.jsonSchema.schema },
              },
            }
          : {}),
      });
      this.failures = 0;
      const msg = res.choices[0]?.message;
      return {
        content: msg?.content ?? null,
        toolCalls: (msg?.tool_calls ?? [])
          .filter((t) => t.type === 'function')
          .map((t) => ({ id: t.id, name: t.function.name, arguments: t.function.arguments })),
        usage: {
          promptTokens: res.usage?.prompt_tokens ?? 0,
          completionTokens: res.usage?.completion_tokens ?? 0,
        },
      };
    } catch (err) {
      this.failures += 1;
      if (this.failures >= (this.opts.breakerThreshold ?? 5)) {
        this.openUntil = Date.now() + (this.opts.breakerCooldownMs ?? 30_000);
        this.failures = 0;
      }
      throw new LLMUnavailableError(err instanceof Error ? err.message : undefined);
    }
  }
}
