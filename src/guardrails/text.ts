import type { AgentInputItem } from '@openai/agents';

/** Plain text of a message item (user or assistant), or '' for tool calls etc. */
export function textOf(item: AgentInputItem): string {
  const it = item as any;
  if (it.type && it.type !== 'message') return '';
  if (typeof it.content === 'string') return it.content;
  if (Array.isArray(it.content)) return it.content.map((c: any) => c.text ?? '').join('');
  return '';
}

/** The latest user message and the assistant message just before it. */
export function lastExchange(input: string | AgentInputItem[]): { user: string; previousAssistant: string } {
  if (typeof input === 'string') return { user: input, previousAssistant: '' };
  let user = '';
  let previousAssistant = '';
  for (let i = input.length - 1; i >= 0; i--) {
    const role = (input[i] as any).role;
    if (!user && role === 'user') user = textOf(input[i]);
    else if (user && role === 'assistant') {
      previousAssistant = textOf(input[i]);
      break;
    }
  }
  return { user, previousAssistant };
}
