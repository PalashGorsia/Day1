// Agent Orchestration Layer — identical for every business environment.
// Responsibilities: run the LLM <-> tool loop, enforce input validation and the confirmation
// gate on state-changing tools, persist conversation memory, and turn failures into graceful
// replies. It never decides the conversation flow itself: the LLM chooses which tools to call.
import crypto from 'node:crypto';
import { BusinessError } from './errors.js';
import { buildSystemPrompt } from './prompt.js';
import { buildScopes, AUTO } from './scope.js';

const DEFAULT_MAX_STEPS = 12;

export class Agent {
  constructor({ llm, store, environments, db, clock, maxSteps = DEFAULT_MAX_STEPS, logger = console, describeError = () => null }) {
    Object.assign(this, { llm, store, environments, db, clock, maxSteps, logger, describeError });
    this.scopes = buildScopes(environments);
    this.locks = new Map();
  }

  /** Start a conversation. "auto" (default) serves every business and detects intent; an env id pins one. */
  startSession(scopeId = AUTO) {
    const scope = this.scopes.get(scopeId);
    if (!scope) throw new BusinessError('UNKNOWN_ENVIRONMENT', `Unknown environment "${scopeId}". Use "${AUTO}" or one of: ${[...this.environments.keys()].join(', ')}.`);
    return this.store.createSession(scope.id);
  }

  /** Process one user message. Serialised per session so double-submits can't interleave. */
  chat(sessionId, userText) {
    const prev = this.locks.get(sessionId) || Promise.resolve();
    const run = prev.catch(() => {}).then(() => this.#chat(sessionId, userText));
    this.locks.set(sessionId, run);
    run.finally(() => {
      if (this.locks.get(sessionId) === run) this.locks.delete(sessionId);
    }).catch(() => {});
    return run;
  }

  async #chat(sessionId, userText) {
    const session = this.store.getSession(sessionId);
    if (!session) throw new BusinessError('UNKNOWN_SESSION', 'Conversation not found. Start a new one.');
    const scope = this.scopes.get(session.environment) ?? this.scopes.get(AUTO);
    const text = String(userText ?? '').trim();
    if (!text) throw new BusinessError('EMPTY_MESSAGE', 'Message is empty.');

    const state = session.state;
    state.turn += 1;
    this.store.append(sessionId, 'user', text);

    const trace = [];
    let reply = null;
    let status = 'ok';

    for (let step = 0; step < this.maxSteps; step++) {
      let response;
      try {
        response = await this.llm.complete({
          system: buildSystemPrompt(scope, this.clock),
          messages: this.store.messages(sessionId),
          tools: scope.registry.definitions(),
          environment: scope.id,
          members: scope.members.map((e) => e.id),
        });
      } catch (err) {
        this.logger.error?.('[agent] LLM call failed:', err?.message || err);
        reply = this.describeError(err) || 'Sorry — I ran into a problem reaching the AI service. Please try again.';
        status = 'error';
        break;
      }

      const content = response.content || [];
      if (content.length) this.store.append(sessionId, 'assistant', content);
      const toolCalls = content.filter((b) => b.type === 'tool_use');

      if (response.stopReason === 'pause_turn') continue;

      if (response.stopReason === 'tool_use' && toolCalls.length) {
        const results = [];
        for (const call of toolCalls) {
          const outcome = await this.#runTool(scope, session, call);
          trace.push(outcome.trace);
          results.push({
            type: 'tool_result',
            tool_use_id: call.id,
            content: JSON.stringify(outcome.output),
            ...(outcome.isError ? { is_error: true } : {}),
          });
        }
        this.store.append(sessionId, 'user', results);
        this.store.saveState(sessionId, state);
        continue;
      }

      // Terminal stop. Any tool_use left unanswered (truncation/refusal) must still get a result
      // so the stored history stays valid for the next request.
      if (toolCalls.length) {
        this.store.append(sessionId, 'user', toolCalls.map((c) => ({
          type: 'tool_result', tool_use_id: c.id, is_error: true,
          content: JSON.stringify({ error: { code: 'NOT_EXECUTED', message: 'Tool call was not executed.' } }),
        })));
      }
      if (response.stopReason === 'refusal') {
        reply = "I'm sorry, I can't help with that request.";
        status = 'refused';
      } else if (response.stopReason === 'max_tokens') {
        reply = 'Sorry, my response was cut off. Could you rephrase or ask again?';
        status = 'error';
      } else {
        reply = content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim() || 'How else can I help?';
      }
      break;
    }

    if (reply === null) {
      reply = "Sorry, I couldn't finish that request. Could you tell me a bit more about what you need?";
      status = 'incomplete';
    }
    this.store.saveState(sessionId, state);
    const activeEnvironment = state.activeEnvironment ?? (scope.multi ? null : scope.members[0].id);
    return { sessionId, environment: scope.id, activeEnvironment, reply, status, trace, pendingConfirmation: state.pending?.summary ?? null };
  }

  async #runTool(scope, session, call) {
    const started = Date.now();
    const state = session.state;
    const tool = scope.registry.get(call.name);
    const owner = scope.ownerOf.get(call.name);
    const input = call.input ?? {};
    const trace = { name: call.name, input, environment: owner?.id ?? null };
    const finish = (output, isError, extra = {}) => {
      Object.assign(trace, { output, isError, durationMs: Date.now() - started }, extra);
      return { output, isError, trace };
    };

    if (!tool) {
      return finish({ error: { code: 'UNKNOWN_TOOL', message: `No tool named ${call.name} is available in this conversation.` } }, true);
    }
    state.activeEnvironment = owner.id; // the business the agent is currently helping with
    const ctx = { db: this.db, clock: this.clock, sessionId: session.id, environment: owner.id };

    try {
      scope.registry.validateInput(call.name, input);

      if (!tool.requiresConfirmation) return finish(await tool.execute(input, ctx), false);

      // Confirmation gate: execute only if the identical operation was previewed in an
      // earlier turn and the user has replied since.
      const fingerprint = fingerprintOf(call.name, input);
      const pending = state.pending;
      if (pending && pending.tool === call.name && pending.fingerprint === fingerprint && pending.turn < state.turn) {
        state.pending = null;
        const idempotencyKey = sha256(`${session.id}:${fingerprint}`);
        // Commit exactly what the user saw and confirmed, not the re-sent copy.
        const result = await tool.execute(pending.input, { ...ctx, idempotencyKey });
        return finish(result, false, { confirmation: 'executed' });
      }

      const sameTurnRepeat = pending && pending.fingerprint === fingerprint && pending.turn === state.turn;
      const summary = await tool.preview(input, ctx);
      state.pending = { tool: call.name, fingerprint, turn: state.turn, summary, input };
      return finish({
        status: 'awaiting_confirmation',
        summary,
        instructions: sameTurnRepeat
          ? 'The user has NOT confirmed yet. Stop calling tools, show the summary and ask the user to confirm.'
          : 'Nothing has been saved yet. Show this summary to the user and ask for explicit confirmation. After the user confirms, call this tool again with exactly the same arguments.',
      }, false, { confirmation: 'pending' });
    } catch (err) {
      if (err instanceof BusinessError) {
        if (tool.requiresConfirmation && state.pending?.tool === call.name) state.pending = null;
        return finish({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } }, true);
      }
      this.logger.error?.(`[agent] tool ${call.name} crashed:`, err);
      return finish({ error: { code: 'INTERNAL_ERROR', message: 'The system hit an unexpected error running this operation. Nothing was changed.' } }, true);
    }
  }
}

/** Canonical form of tool input so cosmetic differences (key order, case, spacing) don't matter. */
export function fingerprintOf(name, input) {
  const canon = (v) => {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v).sort()
        .filter((k) => v[k] !== null && v[k] !== undefined && v[k] !== '')
        .map((k) => [k, canon(v[k])]));
    }
    if (typeof v === 'string') return v.trim().replace(/\s+/g, ' ').toLowerCase();
    return v;
  };
  return sha256(`${name}:${JSON.stringify(canon(input))}`);
}

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}
