import { logger } from '../../config/logger.js';
import { TraceModel } from '../../models/index.js';
import type { ToolRun } from '../core/tool-executor.js';
import { PROMPT_VERSION } from '../prompts/system.v1.js';

const REDACT = /phone|email|address/i;

function redactArgs(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redactArgs);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, val]) => [k, REDACT.test(k) ? '[REDACTED]' : redactArgs(val)]),
    );
  }
  return v;
}

export class Tracer {
  readonly steps: { tool: string; ok: boolean; ms: number; args: unknown }[] = [];
  promptTokens = 0;
  completionTokens = 0;
  private started = Date.now();

  constructor(
    readonly turnId: string,
    readonly sessionId: string,
    readonly model: string,
  ) {}

  addUsage(u: { promptTokens: number; completionTokens: number }) {
    this.promptTokens += u.promptTokens;
    this.completionTokens += u.completionTokens;
  }

  recordTool(run: ToolRun) {
    this.steps.push({ tool: run.tool, ok: run.ok, ms: run.ms, args: redactArgs(run.args) });
  }

  summary() {
    return this.steps.map((s) => ({ tool: s.tool, ok: s.ok, ms: s.ms }));
  }

  async persist(): Promise<void> {
    try {
      await TraceModel.create({
        turnId: this.turnId,
        sessionId: this.sessionId,
        promptVersion: PROMPT_VERSION,
        model: this.model,
        steps: this.steps,
        promptTokens: this.promptTokens,
        completionTokens: this.completionTokens,
        latencyMs: Date.now() - this.started,
      });
    } catch (err) {
      logger.warn({ err }, 'Failed to persist trace');
    }
  }
}
