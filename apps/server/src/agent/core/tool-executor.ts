import { logger } from '../../config/logger.js';
import {
  getTool,
  isToolAllowed,
  ToolError,
  type ToolContext,
} from './tool-registry.js';

export interface ToolRun {
  tool: string;
  ok: boolean;
  ms: number;
  args: unknown;
  /** JSON string returned to the model. */
  output: string;
  /** True when the failure was a validation / gate error rather than a business error. */
  rejected?: boolean;
}

const fail = (code: string, message: string, hint?: string, details?: unknown) =>
  JSON.stringify({ ok: false, error: { code, message, ...(hint ? { hint } : {}), ...(details ? { details } : {}) } });

function withTimeout<T>(p: Promise<T>, ms: number, name: string): Promise<T> {
  let t: NodeJS.Timeout;
  const timeout = new Promise<never>((_, rej) => {
    t = setTimeout(() => rej(new ToolError('TOOL_TIMEOUT', `${name} timed out`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}

/**
 * Runs one model-requested tool call: gate by stage/domain -> parse JSON -> validate with zod
 * -> execute with timeout. Never throws; always returns something safe to hand back to the model.
 */
export async function executeTool(
  name: string,
  rawArgs: string,
  ctx: ToolContext,
): Promise<ToolRun> {
  const started = Date.now();
  const done = (ok: boolean, output: string, args: unknown, rejected = false): ToolRun => ({
    tool: name,
    ok,
    ms: Date.now() - started,
    args,
    output,
    rejected,
  });

  const tool = getTool(name);
  if (!tool) return done(false, fail('UNKNOWN_TOOL', `No such tool: ${name}`), rawArgs, true);

  if (!isToolAllowed(tool, ctx.conv.stage, ctx.domain)) {
    return done(
      false,
      fail('TOOL_NOT_ALLOWED', `${name} cannot be used in stage ${ctx.conv.stage}.`, 'Follow the stage instructions in the system prompt.'),
      rawArgs,
      true,
    );
  }

  let json: unknown;
  try {
    json = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return done(false, fail('BAD_JSON', 'Arguments were not valid JSON.'), rawArgs, true);
  }

  const parsed = tool.input.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return done(false, fail('INVALID_ARGUMENTS', 'Arguments failed validation.', undefined, issues), json, true);
  }

  try {
    const data = await withTimeout(tool.handler(parsed.data, ctx), tool.timeoutMs ?? 10_000, name);
    return done(true, JSON.stringify({ ok: true, ...data }), json);
  } catch (err) {
    if (err instanceof ToolError) {
      return done(false, fail(err.code, err.message, err.hint, err.details), json);
    }
    logger.error({ err, tool: name }, 'Tool crashed');
    return done(false, fail('INTERNAL', 'The tool failed unexpectedly.'), json);
  }
}
