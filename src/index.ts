/**
 * Bloom & Bough florist: terminal chat.
 *   npm run dev            start chatting
 *   /whoami <phone|email>  identify as a customer (try 555-0101: has a cat)
 *   /debug                 toggle tool-call / policy tracing
 *   /reset                 start a new conversation
 *   /quit                  exit
 */
import 'dotenv/config';
import { createInterface } from 'node:readline';
import { stdin, stdout } from 'node:process';
import { Runner } from '@openai/agents';
import { buildAgents } from './agents/index.js';
import { ChatSession, type Approver } from './chat.js';
import { resolveModels } from './config/model.js';
import { clockFromEnv, makeContext } from './context.js';
import { openDb } from './db/client.js';
import { formatLocal } from './domain/types.js';

const c = {
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  magenta: (s: string) => `\x1b[35m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
};

async function main() {
  let models;
  try {
    models = await resolveModels();
  } catch (e) {
    console.error(c.red(`Setup problem: ${(e as Error).message}`));
    process.exit(1);
  }

  const db = openDb(process.env.FLORIST_DB || './data/florist.db');
  const ctx = makeContext(db, { now: clockFromEnv() });
  const agents = buildAgents({ model: models.main, guardrailModel: models.guardrail, llmGuardrails: true });
  const chat = new ChatSession(ctx, agents, new Runner({ workflowName: 'Florist booking' }));
  const rl = createInterface({ input: stdin, output: stdout });
  // Queue lines ourselves: readline/promises drops lines that arrive while no question is pending (piped input).
  const queued: string[] = [];
  let waiting: ((l: string | null) => void) | null = null;
  let closed = false;
  rl.on('line', (l) => (waiting ? (waiting(l), (waiting = null)) : queued.push(l)));
  rl.on('close', () => {
    closed = true;
    waiting?.(null);
    waiting = null;
  });
  const ask = (prompt: string): Promise<string | null> => {
    rl.setPrompt(prompt);
    rl.prompt();
    if (queued.length) {
      const l = queued.shift()!;
      if (!stdin.isTTY) stdout.write(`${l}\n`);
      return Promise.resolve(l);
    }
    if (closed) return Promise.resolve(null);
    return new Promise((r) => (waiting = (l) => r(l)));
  };
  let debug = false;

  const approve: Approver = async ({ title, body }) => {
    console.log(`\n${c.yellow('-'.repeat(68))}\n${body}\n${c.yellow('-'.repeat(68))}`);
    const ans = ((await ask(c.bold(`${title} (y/n) `))) ?? '').trim().toLowerCase();
    return ans === 'y' || ans === 'yes';
  };

  console.log(c.bold('\nBloom & Bough, florist booking assistant'));
  console.log(c.dim(`model: ${models.provider}${typeof models.main === 'string' ? ` / ${models.main}` : ''} | shop time: ${formatLocal(ctx.now()).replace('T', ' ')}`));
  console.log(c.dim('Commands: /whoami <phone|email>, /debug, /reset, /quit\n'));
  console.log(`${c.magenta('[Concierge]')} Hello, welcome to Bloom & Bough. What's the occasion?\n`);

  for (;;) {
    const raw = await ask(c.green('you> '));
    if (raw === null) break; // Ctrl+D / end of piped input
    const line = raw.trim();
    if (!line) continue;
    if (line === '/quit' || line === '/exit') break;
    if (line === '/debug') {
      debug = !debug;
      console.log(c.dim(`debug ${debug ? 'on' : 'off'}`));
      continue;
    }
    if (line === '/reset') {
      chat.reset();
      console.log(c.dim('New conversation.'));
      continue;
    }
    if (line.startsWith('/whoami')) {
      const who = line.slice(7).trim();
      const cust = who ? ctx.repo.customerByContact(who) : null;
      ctx.customer = cust;
      console.log(c.dim(cust ? `You are ${cust.name} (pets: ${cust.pets.join(', ') || 'none'}; allergies: ${cust.allergies.join(', ') || 'none'})` : 'No such customer; profile cleared.'));
      continue;
    }

    const stop = spinner();
    try {
      const turn = await chat.send(line, async (req) => {
        stop();
        return approve(req);
      });
      stop();
      if (debug) for (const ev of turn.events) console.log(c.dim(`  · ${ev.kind}: ${ev.detail}`));
      console.log(`\n${c.magenta(`[${turn.agent}]`)} ${turn.reply}\n`);
    } catch (e) {
      stop();
      console.error(c.red(`\nSomething went wrong: ${(e as Error).message}\n`));
      if (debug) console.error(e);
    }
  }
  rl.close();
  db.close();
}

function spinner(): () => void {
  if (!stdout.isTTY) return () => {};
  const frames = ['   ', '.  ', '.. ', '...'];
  let i = 0;
  const t = setInterval(() => stdout.write(`\r${c.dim(`thinking${frames[i++ % frames.length]}`)}`), 250);
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    clearInterval(t);
    stdout.write('\r\x1b[K');
  };
}

main();
