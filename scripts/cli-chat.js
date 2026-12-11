// Terminal chat with the agent.
//   npm run chat              # one assistant for every business (detects what you need)
//   npm run chat -- florist   # pinned to one business
import readline from 'node:readline/promises';
import { openDatabase } from '../src/db/database.js';
import { createClock } from '../src/core/clock.js';
import { ConversationStore } from '../src/core/memory.js';
import { Agent } from '../src/core/agent.js';
import { createLLM, describeLLMError } from '../src/core/llm/index.js';
import { describeScope } from '../src/core/scope.js';
import { loadEnvironments, prepareEnvironments } from '../src/environments/index.js';

const scopeId = process.argv[2] || process.env.AGENT_ENV || 'auto';
const db = openDatabase();
const clock = createClock();
const environments = await loadEnvironments();
prepareEnvironments(environments, db, clock);
const agent = new Agent({ llm: createLLM({ environments }), store: new ConversationStore(db), environments, db, clock, describeError: describeLLMError });
if (!agent.scopes.has(scopeId)) {
  console.error(`Unknown scope "${scopeId}". Use: ${[...agent.scopes.keys()].join(', ')}`);
  process.exit(1);
}
const session = agent.startSession(scopeId);
const scope = describeScope(agent.scopes.get(scopeId));

console.log(`\n${scope.title} (${agent.llm.name}): ${scope.greeting}\n(type "exit" to quit)\n`);
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'you> ' });
rl.prompt();
for await (const line of rl) {
  const text = line.trim();
  if (!process.stdin.isTTY) console.log(text); // echo piped input
  if (['exit', 'quit'].includes(text.toLowerCase())) break;
  if (!text) { rl.prompt(); continue; }
  const res = await agent.chat(session.id, text);
  for (const t of res.trace) {
    const tag = t.isError ? 'error' : t.confirmation || 'ok';
    console.log(`  · [${t.environment}] ${t.name}(${JSON.stringify(t.input)}) → ${tag}`);
  }
  const speaker = scope.businesses.find((b) => b.id === res.activeEnvironment)?.assistantName ?? 'assistant';
  console.log(`\n${speaker.toLowerCase()}> ${res.reply}\n`);
  rl.prompt();
}
rl.close();
