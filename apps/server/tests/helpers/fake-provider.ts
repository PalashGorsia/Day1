import type { ChatRequest, ChatResult, LLMProvider, ToolCall } from '../../src/agent/llm/provider.js';

export type Step = ChatResult | ((req: ChatRequest) => ChatResult);

const usage = { promptTokens: 1, completionTokens: 1 };
let n = 0;

export const say = (text: string): ChatResult => ({ content: text, toolCalls: [], usage });

export const callTools = (...calls: [name: string, args: unknown][]): ChatResult => ({
  content: null,
  toolCalls: calls.map(([name, args]): ToolCall => ({ id: `call_${++n}`, name, arguments: JSON.stringify(args) })),
  usage,
});

export const routeTo = (intent: string, confidence = 0.95, isSwitch = false): ChatResult =>
  say(JSON.stringify({ intent, confidence, isSwitch, reason: 'test' }));

/** Last tool output the agent has seen, parsed. */
export const lastToolOutput = (req: ChatRequest): Record<string, unknown> => {
  const t = [...req.messages].reverse().find((m) => m.role === 'tool');
  return t && t.role === 'tool' ? (JSON.parse(t.content) as Record<string, unknown>) : {};
};

/** Plays back a fixed script of LLM responses, in order; fails loudly if the agent asks for more. */
export class FakeProvider implements LLMProvider {
  calls: ChatRequest[] = [];
  constructor(private script: Step[]) {}

  queue(...steps: Step[]) {
    this.script.push(...steps);
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    this.calls.push(req);
    const next = this.script.shift();
    if (!next) throw new Error(`FakeProvider: unexpected LLM call #${this.calls.length}`);
    return typeof next === 'function' ? next(req) : next;
  }
}
