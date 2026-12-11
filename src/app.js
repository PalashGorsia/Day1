// Composition root: wires database, runtime environments, LLM, memory and agent into an
// Express app. Dependencies are injectable so tests can use an in-memory DB and a scripted LLM.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db/database.js';
import { createClock } from './core/clock.js';
import { ConversationStore } from './core/memory.js';
import { Agent } from './core/agent.js';
import { BusinessError } from './core/errors.js';
import { createLLM, describeLLMError } from './core/llm/index.js';
import { loadEnvironments, prepareEnvironments } from './environments/index.js';
import { AUTO, describeScope } from './core/scope.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function createApp({ db, clock, llm, environments, logger = console, defaultEnvironment } = {}) {
  db ??= openDatabase();
  clock ??= createClock();
  environments ??= await loadEnvironments();
  prepareEnvironments(environments, db, clock);
  llm ??= createLLM({ environments });
  // "auto" = one assistant for every business, detecting intent from the conversation.
  // AGENT_ENV=<env id> pins new conversations to a single business instead.
  defaultEnvironment ??= process.env.AGENT_ENV && environments.has(process.env.AGENT_ENV) ? process.env.AGENT_ENV : AUTO;

  const store = new ConversationStore(db);
  const agent = new Agent({ llm, store, environments, db, clock, logger, describeError: describeLLMError });

  const app = express();
  app.use(express.json({ limit: '100kb' }));

  // Wraps a handler: JSON responses, BusinessError -> 4xx with code, anything else -> 500.
  const wrap = (fn, okStatus = 200) => async (req, res) => {
    try {
      res.status(okStatus).json(await fn(req, res));
    } catch (err) {
      if (err instanceof BusinessError) {
        const status = /NOT_FOUND|UNKNOWN_SESSION/.test(err.code) ? 404 : /UNAVAILABLE|DUPLICATE|DOUBLE_BOOKED|INSUFFICIENT/.test(err.code) ? 409 : 400;
        res.status(status).json({ error: { code: err.code, message: err.message, details: err.details } });
      } else {
        logger.error?.(err);
        res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error.' } });
      }
    }
  };

  // ---- Agent / chat API ----
  app.get('/api/environments', wrap(() => ({
    default: defaultEnvironment,
    llm: llm.name,
    scopes: [...agent.scopes.values()].map(describeScope),
  })));

  app.post('/api/sessions', wrap((req) => {
    const s = agent.startSession(req.body?.environment || defaultEnvironment);
    return { sessionId: s.id, scope: describeScope(agent.scopes.get(s.environment)) };
  }, 201));

  app.get('/api/sessions/:id', wrap((req) => {
    const s = store.getSession(req.params.id);
    if (!s) throw new BusinessError('UNKNOWN_SESSION', 'Conversation not found.');
    return { sessionId: s.id, environment: s.environment, activeEnvironment: s.state.activeEnvironment ?? null, transcript: store.transcript(s.id), pendingConfirmation: s.state.pending?.summary ?? null };
  }));

  app.post('/api/chat', wrap(async (req) => {
    let { sessionId, message, environment } = req.body || {};
    if (typeof message !== 'string' || !message.trim()) throw new BusinessError('EMPTY_MESSAGE', 'message is required.');
    if (message.length > 4000) throw new BusinessError('MESSAGE_TOO_LONG', 'message is too long (max 4000 characters).');
    if (!sessionId) sessionId = agent.startSession(environment || defaultEnvironment).id;
    return agent.chat(sessionId, message);
  }));

  // ---- Business backend APIs (one router per environment) ----
  for (const env of environments.values()) {
    if (env.routes) app.use(`/api/${env.id}`, env.routes({ db, clock, wrap }));
  }

  app.get('/healthz', (req, res) => res.json({ ok: true }));
  app.use(express.static(path.join(here, 'public')));

  return { app, agent, db, clock, environments, store };
}
