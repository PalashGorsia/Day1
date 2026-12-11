import { beforeAll, describe, expect, it } from 'vitest';
import { executeTool } from '../../src/agent/core/tool-executor.js';
import type { ToolContext } from '../../src/agent/core/tool-registry.js';
import { registerAllTools } from '../../src/domains/register.js';
import { clinicDomain } from '../../src/domains/clinic/definition.js';

beforeAll(() => registerAllTools());

const ctx = (over: Partial<ToolContext['conv']> = {}): ToolContext => ({
  conv: {
    sessionId: 's', intent: 'clinic', stage: 'COLLECTING', slots: {}, parkedDrafts: [], messages: [],
    summary: '', bookingRefs: [], turn: 1, version: 1, ...over,
  },
  domain: clinicDomain,
  services: {} as ToolContext['services'],
  today: '2026-12-11', tz: 'Asia/Kolkata', now: new Date(),
});

describe('executeTool', () => {
  it('rejects unknown tools', async () => {
    const r = await executeTool('drop_database', '{}', ctx());
    expect(JSON.parse(r.output).error.code).toBe('UNKNOWN_TOOL');
  });

  it('rejects malformed JSON', async () => {
    const r = await executeTool('update_booking_details', '{oops', ctx());
    expect(JSON.parse(r.output).error.code).toBe('BAD_JSON');
  });

  it('rejects arguments that fail the schema', async () => {
    const r = await executeTool('update_booking_details', '{"fields": "nope"}', ctx());
    expect(JSON.parse(r.output).error.code).toBe('INVALID_ARGUMENTS');
  });

  it('blocks confirm_and_book outside the confirmation stage', async () => {
    const r = await executeTool('confirm_and_book', '{}', ctx({ stage: 'COLLECTING' }));
    expect(JSON.parse(r.output).error.code).toBe('TOOL_NOT_ALLOWED');
    expect(r.rejected).toBe(true);
  });

  it('blocks domain tools when no domain is active', async () => {
    const r = await executeTool('update_booking_details', '{"fields":{}}', { ...ctx(), domain: null });
    expect(JSON.parse(r.output).error.code).toBe('TOOL_NOT_ALLOWED');
  });

  it('blocks florist tools in a clinic booking', async () => {
    const r = await executeTool('search_catalog', '{}', ctx());
    expect(JSON.parse(r.output).error.code).toBe('TOOL_NOT_ALLOWED');
  });
});

describe('tool JSON schemas', () => {
  it('are valid for every domain (no boolean exclusiveMinimum, no $schema)', async () => {
    const { toolsFor, toToolSpec } = await import('../../src/agent/core/tool-registry.js');
    const { floristDomain } = await import('../../src/domains/florist/definition.js');
    for (const d of [clinicDomain, floristDomain]) {
      for (const stage of ['COLLECTING', 'AWAITING_CONFIRMATION'] as const) {
        for (const t of toolsFor(stage, d)) {
          const json = JSON.stringify(toToolSpec(t, d).parameters);
          expect(json).not.toMatch(/"exclusiveM(in|ax)imum":(true|false)/);
          expect(json).not.toContain('$schema');
        }
      }
    }
  });
});
