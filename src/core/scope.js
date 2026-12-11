// Agent scopes: which business environments one conversation can serve.
//  - "auto": every loaded environment at once. The agent works out from the user's own words
//    which business they need (asking when unclear) and can move between businesses mid-chat.
//  - "<env id>": pinned to one business (e.g. a single-business deployment).
// Generic: it only merges the environments' tool registries and descriptions.
import { ToolRegistry } from './toolRegistry.js';

export const AUTO = 'auto';

export function buildScopes(environments) {
  const envs = [...environments.values()];
  const scopes = new Map();
  for (const env of envs) scopes.set(env.id, makeScope(env.id, [env]));
  scopes.set(AUTO, envs.length === 1 ? { ...scopes.get(envs[0].id), id: AUTO } : makeScope(AUTO, envs));
  return scopes;
}

function makeScope(id, members) {
  const registry = new ToolRegistry();
  const ownerOf = new Map();
  for (const env of members) {
    for (const tool of env.tools) {
      if (ownerOf.has(tool.name)) {
        throw new Error(`Tool name "${tool.name}" is used by both "${ownerOf.get(tool.name).id}" and "${env.id}". Tool names must be unique across environments.`);
      }
      registry.register(tool);
      ownerOf.set(tool.name, env);
    }
  }
  return { id, members, registry, ownerOf, multi: members.length > 1 };
}

/** Public description of a scope for the UI/API. */
export function describeScope(scope) {
  const m = scope.members;
  const single = m.length === 1 ? m[0] : null;
  return {
    id: scope.id,
    multi: scope.multi,
    name: single ? single.name : 'Auto-detect',
    title: single ? single.businessName : 'Booking Assistant',
    description: single ? single.description : `One assistant for ${m.map((e) => e.businessName).join(' and ')}.`,
    greeting: single
      ? single.greeting
      : `Hi! I'm your booking assistant. I can help with ${m.map((e) => e.capability || e.businessName).join(', or ')}. What can I do for you?`,
    samplePrompts: single
      ? single.samplePrompts || []
      : [...m.flatMap((e) => (e.samplePrompts || []).slice(0, 2)), 'I need something for tomorrow.'],
    businesses: m.map((e) => ({
      id: e.id, name: e.name, businessName: e.businessName, assistantName: e.assistantName,
      tools: e.tools.map((t) => ({ name: t.name, description: t.description, requiresConfirmation: !!t.requiresConfirmation })),
    })),
  };
}
