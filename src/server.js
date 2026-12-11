import { createApp } from './app.js';

const port = Number(process.env.PORT || 3000);
const { app, environments, agent } = await createApp();

app.listen(port, () => {
  console.log(`Booking agent running at http://localhost:${port}`);
  const pinned = process.env.AGENT_ENV && environments.has(process.env.AGENT_ENV) ? process.env.AGENT_ENV : null;
  console.log(`Businesses: ${[...environments.keys()].join(', ')} — ${pinned ? `pinned to "${pinned}" (AGENT_ENV)` : 'one assistant for all, intent detected per conversation'}`);
  console.log(`LLM: ${agent.llm.name}`);
  if (agent.llm.name.startsWith('local')) {
    console.log('  Local mode: no API key needed. Set ANTHROPIC_API_KEY (or LLM_PROVIDER=anthropic) to use Claude.');
  }
});
