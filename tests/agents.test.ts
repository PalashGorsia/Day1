/**
 * End-to-end tests of the agent graph without an LLM: the SDK's ScriptedModel plays the model's part,
 * while handoffs, tools, approvals, guardrails and the database are all real.
 */
import { Runner, type Handoff } from '@openai/agents';
import { ScriptedModel, assistantMessage, functionCall } from '@openai/agents/testing';
import { describe, expect, it } from 'vitest';
import { buildAgents } from '../src/agents/index.js';
import { ChatSession } from '../src/chat.js';
import { freshCtx, item, order } from './helpers.js';

function setup(steps: ConstructorParameters<typeof ScriptedModel>[0], customer?: string) {
  const model = new ScriptedModel(steps);
  const ctx = freshCtx(undefined, customer);
  const agents = buildAgents({ llmGuardrails: false });
  const chat = new ChatSession(ctx, agents, new Runner({ model, tracingDisabled: true }));
  return { model, ctx, agents, chat };
}

const handoffTool = (agents: ReturnType<typeof buildAgents>, name: string) =>
  (agents.concierge.handoffs as Handoff<any, any>[]).find((h) => h.agentName === name)!.toolName;

const funeralOrder = order({
  occasion: 'funeral', items: [item('FUN-WREATH-WHITE')], deliveryDateTime: '2026-12-12T08:00', eventDateTime: '2026-12-12T10:00',
  locationId: 'LOC-GREENLAWN', address: null, recipientName: 'Family of Rose Miller', cardMessage: 'With love, always.',
});

const brief = { occasion: 'funeral', eventDate: '2026-12-12', urgency: 'within_week', recipientType: 'funeral_home', knownDetails: "Grandmother's funeral tomorrow 10am at Greenlawn" };

describe('agent graph (scripted model)', () => {
  it('concierge hands a funeral to the Sympathy specialist with a brief', async () => {
    const { agents, chat, ctx } = setup([]);
    const model = (chat.runner.config as any).model as ScriptedModel;
    model.enqueue(
      [functionCall(handoffTool(agents, 'Sympathy and Funeral'), brief, { callId: 'h1' })],
      [assistantMessage("I'm so sorry for your loss. Would you like something for the service at Greenlawn?")],
    );
    const turn = await chat.send("My grandmother's funeral is tomorrow at 10am at Greenlawn", async () => true);
    expect(turn.agent).toBe('Sympathy and Funeral');
    expect(ctx.brief?.occasion).toBe('funeral');
    expect(turn.events.some((e) => e.kind === 'handoff')).toBe(true);
    // the next turn starts with the specialist, not the concierge
    expect(chat.current.name).toBe('Sympathy and Funeral');
  });

  it('books only after the customer approves, and shows them the real quote', async () => {
    const { chat, ctx } = setup(
      [
        [functionCall('create_booking', { order: funeralOrder, acknowledgedWarningCodes: [] }, { callId: 'b1' })],
        [assistantMessage('Thank you. The wreath will be at Greenlawn by 8:00.')],
      ],
      '555-0103',
    );
    chat.current = chat.agents.specialists.sympathy;
    let shown = '';
    const turn = await chat.send('Yes, please book it.', async ({ body }) => {
      shown = body;
      expect(ctx.repo.bookingsForCustomer('CUST-EMMA').filter((b) => b.occasion === 'funeral')).toHaveLength(0); // nothing yet
      return true;
    });
    expect(shown).toMatch(/Classic white wreath/);
    expect(shown).toMatch(/TOTAL\s+\$\d+/);
    expect(turn.events.find((e) => e.kind === 'approval')?.detail).toMatch(/approved/);
    expect(ctx.repo.bookingsForCustomer('CUST-EMMA').filter((b) => b.occasion === 'funeral')).toHaveLength(1);
  });

  it('does not book when the customer declines', async () => {
    const { chat, ctx, model } = setup(
      [
        [functionCall('create_booking', { order: funeralOrder, acknowledgedWarningCodes: [] }, { callId: 'b1' })],
        [assistantMessage('Of course. What would you like to change?')],
      ],
      '555-0103',
    );
    chat.current = chat.agents.specialists.sympathy;
    await chat.send('Book it', async () => false);
    expect(ctx.repo.bookingsForCustomer('CUST-EMMA').filter((b) => b.occasion === 'funeral')).toHaveLength(0);
    // the model was told the customer declined
    expect(JSON.stringify(model.lastCall?.request.input)).toMatch(/declined/);
  });

  it('never asks to approve a policy-breaking order: lilies for a customer with a cat are refused by code', async () => {
    const lilies = { ...funeralOrder, occasion: 'sympathy', items: [item('SYM-LILY-VASE')], locationId: null, address: '5 Oak Rd', eventDateTime: null, deliveryDateTime: '2026-12-12T12:00' };
    const { chat, ctx, model } = setup(
      [
        [functionCall('create_booking', { order: lilies, acknowledgedWarningCodes: ['PET_TOXIC'] }, { callId: 'b1' })],
        [assistantMessage('Lilies are very dangerous for cats, so I would suggest the white rose Serenity vase instead.')],
      ],
      '555-0101',
    );
    chat.current = chat.agents.specialists.sympathy;
    let asked = false;
    await chat.send('Send the lily vase please', async () => ((asked = true), true));
    expect(asked).toBe(false);
    expect(ctx.repo.bookingsForCustomer('CUST-PRIYA')).toHaveLength(0);
    expect(JSON.stringify(model.lastCall?.request.input)).toMatch(/PET_TOXIC/);
  });

  it('tone guardrail: an exclamation mark in a sympathy reply is caught and rewritten before the customer sees it', async () => {
    const { chat } = setup([
      [assistantMessage("So sorry for your loss! Let's find something lovely!")],
      [assistantMessage('I am so sorry for your loss. When is the service?')],
    ]);
    chat.current = chat.agents.specialists.sympathy;
    const turn = await chat.send('My father passed away.', async () => true);
    expect(turn.reply).toBe('I am so sorry for your loss. When is the service?');
    expect(turn.events.some((e) => e.kind === 'guardrail' && /exclamation/.test(e.detail))).toBe(true);
    // the private correction note is not kept in the conversation
    expect(JSON.stringify(chat.history)).not.toMatch(/Shop note/);
    expect(JSON.stringify(chat.history)).not.toMatch(/lovely!/);
  });

  it('cancelling a wedding inside 30 days asks for approval and keeps the deposit', async () => {
    const { chat, ctx } = setup([], '555-0103');
    (ctx as any).now = () => new Date('2027-06-05T09:00');
    const model = (chat.runner.config as any).model as ScriptedModel;
    model.enqueue(
      [functionCall('get_cancellation_terms', { bookingId: 'BK-SEED-W1' }, { callId: 't1' })],
      [assistantMessage('Cancelling now means the $126.36 deposit is non-refundable. Do you still want to cancel?')],
      [functionCall('cancel_booking', { bookingId: 'BK-SEED-W1' }, { callId: 'c1' })],
      [assistantMessage('Your booking has been cancelled.')],
    );
    chat.current = chat.agents.specialists.wedding;
    const t1 = await chat.send('I need to cancel my wedding flowers BK-SEED-W1', async () => true);
    expect(t1.reply).toMatch(/non-refundable/);
    expect(ctx.repo.booking('BK-SEED-W1')!.status).toBe('deposit_paid');
    let title = '';
    await chat.send('Yes, cancel it.', async (r) => ((title = r.title), true));
    expect(title).toMatch(/Cancel booking BK-SEED-W1/);
    expect(ctx.repo.booking('BK-SEED-W1')!.status).toBe('cancelled');
  });
});
