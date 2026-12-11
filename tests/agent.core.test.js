// Core orchestration tests: error handling, memory persistence and extensibility.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Agent } from '../src/core/agent.js';
import { ConversationStore } from '../src/core/memory.js';
import { ScriptedLLM } from '../src/core/llm/scripted.js';
import { ToolRegistry } from '../src/core/toolRegistry.js';
import { createTestSystem, silentLogger } from './helpers.js';

describe('agent core', () => {
  test('LLM failure produces a graceful reply and the conversation continues', async () => {
    const { agent } = await createTestSystem({ steps: [{ throw: new Error('network down') }, { text: 'Hello again!' }] });
    const s = agent.startSession('clinic');
    const t1 = await agent.chat(s.id, 'hi');
    assert.equal(t1.status, 'error');
    assert.match(t1.reply, /problem/i);
    const t2 = await agent.chat(s.id, 'hi again');
    assert.equal(t2.reply, 'Hello again!');
  });

  test('refusal and truncation are handled without leaving dangling tool calls', async () => {
    const { agent, store } = await createTestSystem({
      steps: [
        { content: [{ type: 'tool_use', id: 'toolu_x', name: 'searchDoctors', input: {} }], stopReason: 'max_tokens' },
        { content: [], stopReason: 'refusal' },
      ],
    });
    const s = agent.startSession('clinic');
    const t1 = await agent.chat(s.id, 'one');
    assert.equal(t1.status, 'error');
    const msgs = store.messages(s.id);
    assert.equal(msgs.at(-1).content[0].type, 'tool_result', 'unanswered tool_use got a result');
    const t2 = await agent.chat(s.id, 'two');
    assert.equal(t2.status, 'refused');
  });

  test('runaway tool loops stop at maxSteps', async () => {
    const { db, clock, environments, store } = await createTestSystem();
    const llm = new ScriptedLLM(Array.from({ length: 10 }, () => ({ toolCalls: [{ name: 'searchDoctors', input: {} }] })));
    const agent = new Agent({ llm, store, environments, db, clock, maxSteps: 3, logger: silentLogger });
    const s = agent.startSession('clinic');
    const res = await agent.chat(s.id, 'loop');
    assert.equal(res.status, 'incomplete');
    assert.equal(res.trace.length, 3);
  });

  test('conversation memory persists across agent restarts (same database)', async () => {
    const { db, clock, environments, agent } = await createTestSystem({ steps: [{ text: 'Noted, Jane.' }] });
    const s = agent.startSession('florist');
    await agent.chat(s.id, 'My name is Jane.');

    const llm2 = new ScriptedLLM([{ text: 'Yes, Jane.' }]);
    const restarted = new Agent({ llm: llm2, store: new ConversationStore(db), environments, db, clock, logger: silentLogger });
    await restarted.chat(s.id, 'Do you remember my name?');
    const sent = llm2.calls[0].messages;
    assert.equal(sent[0].content, 'My name is Jane.');
    assert.equal(sent.length, 3);
  });

  test('unknown session and empty message are rejected', async () => {
    const { agent } = await createTestSystem();
    await assert.rejects(agent.chat('nope', 'hi'), { code: 'UNKNOWN_SESSION' });
    const s = agent.startSession('clinic');
    await assert.rejects(agent.chat(s.id, '   '), { code: 'EMPTY_MESSAGE' });
    assert.throws(() => agent.startSession('bakery'), { code: 'UNKNOWN_ENVIRONMENT' });
  });

  test('concurrent messages in one session are serialised', async () => {
    const order = [];
    const { agent } = await createTestSystem({
      steps: [
        async () => { order.push('a-start'); await new Promise((r) => setTimeout(r, 30)); order.push('a-end'); return { text: 'A' }; },
        () => { order.push('b'); return { text: 'B' }; },
      ],
    });
    const s = agent.startSession('clinic');
    await Promise.all([agent.chat(s.id, 'first'), agent.chat(s.id, 'second')]);
    assert.deepEqual(order, ['a-start', 'a-end', 'b']);
  });

  test('extensibility: a brand-new environment runs on the unchanged core agent', async () => {
    const { db, clock } = await createTestSystem();
    const salon = {
      id: 'salon', name: 'Salon', businessName: 'Shear Joy Salon', assistantName: 'Sam',
      description: 'Hair salon bookings.', instructions: '- Haircuts only.', groundedFacts: 'stylists and times',
      alternativeNoun: 'stylists', transactionNoun: 'booking', requiredInformation: [],
      tools: [
        { name: 'listStylists', description: 'List stylists', inputSchema: { type: 'object', properties: {} }, execute: () => ({ stylists: ['Kim'] }) },
        { name: 'brokenTool', description: 'Always crashes', inputSchema: { type: 'object', properties: {} }, execute: () => { throw new Error('db exploded'); } },
      ],
      setupSchema() {}, seed() {},
    };
    const environments = new Map([['salon', { ...salon, registry: new ToolRegistry(salon.tools) }]]);
    const llm = new ScriptedLLM([
      { toolCalls: [{ name: 'listStylists' }, { name: 'brokenTool' }] },
      (req, h) => {
        const [ok, broken] = h.lastToolResults();
        assert.deepEqual(ok.data, { stylists: ['Kim'] });
        assert.equal(broken.data.error.code, 'INTERNAL_ERROR');
        assert.doesNotMatch(JSON.stringify(broken.data), /exploded/, 'internal details are not leaked');
        return { text: 'Kim is available.' };
      },
    ]);
    const agent = new Agent({ llm, store: new ConversationStore(db), environments, db, clock, logger: silentLogger });
    const res = await agent.chat(agent.startSession('salon').id, 'Who can cut my hair?');
    assert.equal(res.reply, 'Kim is available.');
    assert.match(llm.calls[0].system.stable, /Shear Joy Salon/);
  });
});
