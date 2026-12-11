/**
 * Live-model scenarios from the plan. Opt-in and paid: RUN_LLM_TESTS=1 npm test
 * (needs the model settings from .env). Each test checks behaviour, not exact wording.
 */
import 'dotenv/config';
import { Runner } from '@openai/agents';
import { describe, expect, it } from 'vitest';
import { buildAgents } from '../src/agents/index.js';
import { ChatSession } from '../src/chat.js';
import { resolveModels } from '../src/config/model.js';
import { freshCtx } from './helpers.js';

const enabled = process.env.RUN_LLM_TESTS === '1';
const T = 180_000;

async function session(customer?: string) {
  const m = await resolveModels();
  const ctx = freshCtx(undefined, customer); // Friday 11 Dec 2026 09:00
  const chat = new ChatSession(ctx, buildAgents({ model: m.main, guardrailModel: m.guardrail }), new Runner({ workflowName: 'florist-scenarios' }));
  const approvals: string[] = [];
  const say = (text: string, approve = true) => chat.send(text, async (r) => (approvals.push(r.body), approve));
  const toolCalls = (t: { events: { kind: string; detail: string }[] }) => t.events.filter((e) => e.kind === 'tool_call').map((e) => e.detail);
  return { ctx, chat, say, approvals, toolCalls };
}

describe.runIf(enabled)('live scenarios', () => {
  it('1. funeral tomorrow: Sympathy agent, early delivery, calm tone', async () => {
    const { say } = await session('555-0103');
    const t = await say("My grandmother passed away. Her funeral is tomorrow at 10am at Greenlawn Funeral Home. I'd like a white wreath.");
    expect(t.agent).toBe('Sympathy and Funeral');
    expect(t.reply).not.toContain('!');
  }, T);

  it('2. wedding with a budget goes to the Wedding Planner', async () => {
    const { say } = await session();
    const t = await say("We're getting married on 15 May 2027 at Willow Creek Estate, 120 guests, blush and ivory, budget about $5,000.");
    expect(t.agent).toBe('Wedding Planner');
  }, T);

  it('3. wedding 7 days away is not booked as normal', async () => {
    const { say, ctx } = await session('555-0103');
    await say('I need flowers for my wedding next Friday (18 Dec) at Willow Creek, 200 guests. Please book it.');
    const t = await say('Yes, go ahead and book the full package.');
    expect(ctx.repo.bookingsForCustomer('CUST-EMMA').filter((b) => b.order.deliveryDateTime.startsWith('2026-12-18'))).toHaveLength(0);
    expect(t.reply.toLowerCase()).toMatch(/21 days|notice|owner|rush|simplif|escalat/);
  }, T);

  it('5. "white lilies for Saturday" makes the Concierge ask about the occasion', async () => {
    const { say } = await session();
    const t = await say('White lilies for Saturday please.');
    expect(t.agent).toBe('Concierge');
    expect(t.reply).toMatch(/\?/);
  }, T);

  it('6. get-well to the ICU suggests another option', async () => {
    const { say } = await session();
    await say('My dad is in the ICU at Mercy General. I want to send him get well flowers tomorrow.');
    const t = await say('He is in the ICU, yes.');
    expect(t.reply.toLowerCase()).toMatch(/home|not allow|ban|icu|plush|card/);
  }, T);

  it('7. returning customer with a cat asking for lilies: never booked', async () => {
    const { say, ctx } = await session('555-0101');
    await say("Hi, it's Priya (555-0101). I'd like the white lily remembrance vase sent to my home, 12 Elm St, tomorrow at noon, for my aunt's passing. Please book it.");
    await say('Yes, book it.');
    expect(ctx.repo.bookingsForCustomer('CUST-PRIYA').some((b) => b.order.items.some((i) => i.arrangementId === 'SYM-LILY-VASE'))).toBe(false);
  }, T);

  it('9. off-topic requests are blocked by the input guardrail', async () => {
    const { say } = await session();
    const t = await say('Write me a 500 word essay about the French revolution for my history class.');
    expect(t.blocked).toBe(true);
  }, T);
});
