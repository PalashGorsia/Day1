import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

describe('loadEnv', () => {
  it('applies defaults', () => {
    const e = loadEnv({} as NodeJS.ProcessEnv);
    expect(e.PORT).toBe(4000);
    expect(e.MAX_AGENT_STEPS).toBe(6);
  });

  it('rejects invalid values', () => {
    expect(() => loadEnv({ PORT: 'abc' } as NodeJS.ProcessEnv)).toThrow(/Invalid environment/);
  });
});
