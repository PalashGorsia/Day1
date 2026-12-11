// LLM Layer — local mode. A deterministic, rule-based stand-in for the model that needs no
// API key, no network and no model download. It implements the same adapter contract as the
// Claude adapter, so the orchestrator, tools, confirmation gate and backend are unchanged:
//   complete({ system, messages, tools, environment, members }) -> { content, stopReason }
//
// In a multi-business conversation it first routes: each user message is scored with every
// environment's `localIntent(text)`; the matching business handles it, neutral follow-ups
// ("yes", a phone number) stay with the current business, and unclear requests get a
// clarifying question. The chosen environment's `localPlanner(ctx)` then decides the next step
// (tool calls or a reply) from the part of the conversation that belongs to it. Everything it
// knows comes from the stored transcript and tool results.
import crypto from 'node:crypto';
import { readClock, isAffirmative, isClosing, isGreeting, listJoin } from '../nlu.js';

const STRONG = 1; // intent score needed to pick a business without asking

export class LocalLLM {
  constructor({ environments } = {}) {
    this.envs = new Map();
    for (const env of environments?.values() ?? []) if (env.localPlanner) this.envs.set(env.id, env);
    this.name = 'local (rule-based, no API key)';
  }

  async complete({ system, messages, tools, environment, members }) {
    const ids = (members?.length ? members : [environment]).filter((id) => this.envs.has(id));
    if (!ids.length) {
      return text(`Local mode isn't available for the "${environment}" environment. Set ANTHROPIC_API_KEY to use the AI model.`);
    }
    const envs = ids.map((id) => this.envs.get(id));
    const full = buildContext({ system, messages });
    if (isClosing(full.lastUserText) && !full.pending && !full.calls.some((c) => c.turn === full.turn)) {
      return text("You're welcome! Is there anything else I can help you with?");
    }

    if (envs.length === 1) return this.#plan(envs[0], { system, messages, tools });

    const route = routeConversation(full, envs);
    if (!route.target) return text(clarify(full.lastUserText, envs, route));

    const target = this.envs.get(route.target);
    const own = new Set(target.tools.map((t) => t.name));
    const result = await this.#plan(target, {
      system,
      messages: filterMessages(messages, route.labels, route.target, own),
      tools: tools.filter((t) => own.has(t.name)),
    });

    // Tell the user what comes next when one message asked for several businesses.
    if (result.stopReason === 'end_turn' && route.queue.length) {
      const next = this.envs.get(route.queue[0]);
      const confirmedNow = full.calls.some((c) => c.turn === full.turn && own.has(c.name) && c.ok && c.data?.status === 'confirmed');
      const note = confirmedNow
        ? `\n\nShall we move on to ${next.capability || next.businessName} now?`
        : route.mixedNow ? `\n\n(After this, I'll also help you with ${next.capability || next.businessName}.)` : '';
      result.content[0].text += note;
    }
    return result;
  }

  #plan(env, { system, messages, tools }) {
    const step = env.localPlanner(buildContext({ system, messages }));
    const allowed = new Set(tools.map((t) => t.name));
    const calls = (step.toolCalls || []).filter((c) => allowed.has(c.name));
    if (calls.length) {
      return {
        content: calls.map((c) => ({ type: 'tool_use', id: `toolu_local_${crypto.randomBytes(6).toString('hex')}`, name: c.name, input: c.input ?? {} })),
        stopReason: 'tool_use',
      };
    }
    return text(step.text || 'How can I help?');
  }
}

/**
 * Decide which business each user message belongs to.
 * Returns { labels: Set<envId>[] per user message, target, queue, mixedNow }.
 */
export function routeConversation(full, envs) {
  const ownerOf = new Map(envs.flatMap((e) => e.tools.map((t) => [t.name, e.id])));
  const labels = [];
  let active = null;
  let queue = [];
  let unassigned = [];
  let mixedNow = false;

  full.userTexts.forEach((t, i) => {
    const scores = envs.map((e) => ({ id: e.id, ...e.localIntent(t) }));
    const strong = scores.filter((x) => x.score >= STRONG).sort((a, b) => a.index - b.index);
    labels[i] = new Set();
    mixedNow = false;

    if (strong.length) {
      active = strong[0].id;
      strong.forEach((x) => labels[i].add(x.id));
      queue = [...queue.filter((id) => id !== active), ...strong.slice(1).map((x) => x.id).filter((id) => !queue.includes(id))];
      mixedNow = strong.length > 1;
    } else if (active) {
      // "Shall we move on to …?" — "yes" after a completed booking/order switches to the next business.
      const doneLastTurn = full.calls.some((c) => c.turn === i - 1 && ownerOf.get(c.name) === active && c.ok && c.data?.status === 'confirmed');
      if (queue.length && doneLastTurn && isAffirmative(t)) active = queue.shift();
      labels[i].add(active);
    } else {
      unassigned.push(i); // unclear: wait until the user tells us which business
      return;
    }
    // Earlier unclear messages ("something for tomorrow") belong to the business chosen now.
    unassigned.forEach((j) => labels[j].add(active));
    unassigned = [];
  });

  const last = full.userTexts.length - 1;
  const target = labels[last]?.size ? active : null;
  return { labels, target, queue: queue.filter((id) => id !== target), mixedNow: target ? mixedNow : false };
}

function clarify(lastText, envs, route) {
  const options = envs.map((e) => `- ${capitalise(e.capability || e.businessName)}`).join('\n');
  if (isGreeting(lastText)) return `Hi! I can help you with:\n${options}\n\nWhat would you like to do?`;
  const weak = envs.filter((e) => e.localIntent(lastText).score > 0);
  if (weak.length) {
    return `Just to make sure I help with the right thing — are you looking for ${listJoin(weak.map((e) => e.capability || e.businessName)).replace(/ and ([^,]*)$/, ' or $1')}${weak.length === 1 ? ', or something else' : ''}?`;
  }
  void route;
  return `I'm not sure I understood what you need. I can help you with:\n${options}\n\nWhich of these are you looking for?`;
}

const capitalise = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Keep only the user messages and tool calls that belong to one business. */
function filterMessages(messages, labels, envId, toolNames) {
  const out = [];
  const kept = new Set();
  let idx = -1;
  for (const m of messages) {
    if (m.role === 'user' && typeof m.content === 'string') {
      idx += 1;
      if (labels[idx]?.has(envId)) out.push(m);
      continue;
    }
    if (!Array.isArray(m.content)) continue;
    const blocks = m.content.filter((b) => {
      if (b.type === 'tool_use' && toolNames.has(b.name)) {
        kept.add(b.id);
        return true;
      }
      return b.type === 'tool_result' && kept.has(b.tool_use_id);
    });
    if (blocks.length) out.push({ role: m.role, content: blocks });
  }
  return out;
}

function text(t) {
  return { content: [{ type: 'text', text: t }], stopReason: 'end_turn' };
}

const canon = (v) => JSON.stringify(v, (k, val) => (val && typeof val === 'object' && !Array.isArray(val)
  ? Object.fromEntries(Object.keys(val).sort().filter((key) => val[key] !== undefined && val[key] !== null && val[key] !== '').map((key) => [key, val[key]]))
  : val));

/** Turn the raw transcript into a planner-friendly view. */
export function buildContext({ system, messages }) {
  const userTexts = [];
  const calls = [];
  const byId = new Map();

  for (const m of messages) {
    if (m.role === 'user' && typeof m.content === 'string') {
      userTexts.push(m.content);
      continue;
    }
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type === 'tool_use') {
        const call = { name: b.name, input: b.input ?? {}, turn: userTexts.length - 1, ok: false, data: null };
        byId.set(b.id, call);
        calls.push(call);
      } else if (b.type === 'tool_result' && byId.has(b.tool_use_id)) {
        const call = byId.get(b.tool_use_id);
        call.ok = !b.is_error;
        try {
          call.data = JSON.parse(typeof b.content === 'string' ? b.content : b.content.map((c) => c.text).join(''));
        } catch {
          call.data = null;
        }
      } else if (b.type === 'text' && m.role === 'user') {
        userTexts.push(b.text);
      }
    }
  }

  const turn = userTexts.length - 1;
  // Pending confirmation: the latest preview not followed by an execution/error of the same tool.
  let pending = null;
  let lastConfirmedTurn = -1;
  for (const c of calls) {
    if (c.ok && c.data?.status === 'awaiting_confirmation') pending = c;
    else if (pending && c.name === pending.name && c.turn > pending.turn) pending = null;
    if (c.ok && c.data?.status === 'confirmed') lastConfirmedTurn = c.turn;
  }

  const same = (a, b) => canon(a) === canon(b);
  const { today, nowTime } = readClock(system);
  return {
    today,
    nowTime,
    userTexts,
    lastUserText: userTexts[turn] ?? '',
    turn,
    calls,
    pending: pending && pending.turn < turn ? pending : null,
    lastConfirmedTurn,
    /** Most recent result in this conversation for exactly this tool + input. */
    find: (name, input) => [...calls].reverse().find((c) => c.name === name && same(c.input, input)) ?? null,
    /** Most recent call of this tool in the current user turn. */
    inTurn: (name) => [...calls].reverse().find((c) => c.name === name && c.turn === turn) ?? null,
  };
}

/**
 * Helper for planners: return the lookups that still need to run, or null if all have results.
 * Each item is { name, input }. Results are reused from earlier in the conversation.
 */
export function ensure(ctx, ...lookups) {
  const missing = lookups.filter((l) => !ctx.find(l.name, l.input));
  return missing.length ? { toolCalls: missing } : null;
}
