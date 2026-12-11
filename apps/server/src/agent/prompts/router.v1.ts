import type { DomainDefinition } from '../../domains/types.js';

export const ROUTER_PROMPT_VERSION = 'v1';

export function buildRouterPrompt(domains: DomainDefinition[], currentIntent: string): string {
  return `You classify the user's latest message for a booking assistant.

Intents:
${domains.map((d) => `- ${d.id}: ${d.description} Examples: ${d.examples.map((e) => `"${e}"`).join('; ')}`).join('\n')}
- status: asking about the status of an existing booking
- cancel: wants to cancel an existing booking
- smalltalk: greeting, thanks, or chit-chat
- unclear: cannot tell what they want

Current conversation intent: ${currentIntent}.
Rules:
- Short replies like "yes", "tomorrow", "5pm", a name or a phone number continue the current intent; do not treat them as a new intent.
- Set isSwitch=true only when the user clearly moves to a different booking type than the current one.
- confidence is 0 to 1. Use below 0.6 when you are guessing.
Reply with JSON only.`;
}
