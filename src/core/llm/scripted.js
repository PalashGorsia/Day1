// Deterministic LLM adapter for automated tests and offline demos of the orchestration layer.
// Each step is either a response object or a function (request) => response, where response is
// { text } | { toolCalls: [{ name, input }] } | { content, stopReason } | { throw: Error }.
// Steps run in order across the whole conversation, exactly as a real model would be called.
let idCounter = 0;

export class ScriptedLLM {
  constructor(steps = []) {
    this.steps = [...steps];
    this.calls = [];
    this.name = 'scripted';
  }

  push(...steps) {
    this.steps.push(...steps);
  }

  async complete(request) {
    this.calls.push(request);
    const step = this.steps.shift();
    if (!step) throw new Error('ScriptedLLM: no scripted response left');
    const r = typeof step === 'function' ? await step(request, helpers(request)) : step;
    if (r.throw) throw r.throw;
    if (r.content) return { content: r.content, stopReason: r.stopReason || 'end_turn' };
    if (r.toolCalls) {
      const content = [];
      if (r.text) content.push({ type: 'text', text: r.text });
      for (const c of r.toolCalls) content.push({ type: 'tool_use', id: `toolu_test_${++idCounter}`, name: c.name, input: c.input ?? {} });
      return { content, stopReason: 'tool_use' };
    }
    return { content: [{ type: 'text', text: r.text ?? '' }], stopReason: 'end_turn' };
  }
}

/** Helpers for function steps: read the latest tool results the "model" was shown. */
function helpers(request) {
  const last = request.messages[request.messages.length - 1];
  const results = Array.isArray(last?.content) ? last.content.filter((b) => b.type === 'tool_result') : [];
  return {
    lastToolResults: () => results.map((b) => ({ isError: !!b.is_error, data: JSON.parse(b.content) })),
    lastToolResult: () => (results.length ? { isError: !!results[0].is_error, data: JSON.parse(results[0].content) } : null),
  };
}
