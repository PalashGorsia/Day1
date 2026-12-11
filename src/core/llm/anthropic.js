// LLM Layer — Claude adapter (official Anthropic SDK, Messages API with client-side tools).
// The orchestrator only depends on the adapter contract:
//   complete({ system, messages, tools }) -> { content: ContentBlock[], stopReason, usage }
import Anthropic from '@anthropic-ai/sdk';

export class AnthropicLLM {
  constructor({
    model = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
    effort = process.env.ANTHROPIC_EFFORT || 'medium',
    fallbacks = process.env.ANTHROPIC_FALLBACKS || 'default',
    maxTokens = Number(process.env.ANTHROPIC_MAX_TOKENS || 16000),
    client,
  } = {}) {
    // new Anthropic() resolves credentials from ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN / an `ant auth login` profile.
    // Created lazily so the server can start (and report a clear error) without credentials.
    this._client = client || null;
    this.model = model;
    this.effort = effort;
    this.fallbacks = fallbacks;
    this.maxTokens = maxTokens;
    this.name = `anthropic:${model}`;
  }

  get client() {
    if (!this._client) this._client = new Anthropic();
    return this._client;
  }

  async complete({ system, messages, tools }) {
    const params = {
      model: this.model,
      max_tokens: this.maxTokens,
      // Stable prefix first: tools + business system prompt are cached; the per-request
      // date/time block comes after the cache breakpoint.
      system: [
        { type: 'text', text: system.stable, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: system.dynamic },
      ],
      tools,
      messages,
      cache_control: { type: 'ephemeral' }, // auto-cache the growing conversation prefix
      output_config: { effort: this.effort },
    };

    let response;
    if (this.fallbacks && this.fallbacks !== 'off') {
      // Server-side refusal fallback: if a safety classifier declines, the API re-runs the
      // request on a fallback model inside the same call. Disable with ANTHROPIC_FALLBACKS=off.
      response = await this.client.beta.messages.create({
        ...params,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: this.fallbacks,
      });
    } else {
      response = await this.client.messages.create(params);
    }

    return { content: response.content, stopReason: response.stop_reason, usage: response.usage, stopDetails: response.stop_details };
  }

  /** Map SDK errors to a short user-safe explanation (typed classes, most specific first). */
  static describeError(err) {
    if (err instanceof Anthropic.AuthenticationError) return 'The AI service rejected our credentials. Check ANTHROPIC_API_KEY.';
    if (err instanceof Anthropic.PermissionDeniedError) return 'The AI service denied access for this API key.';
    if (err instanceof Anthropic.RateLimitError) return 'The AI service is rate-limiting us right now. Please try again in a moment.';
    if (err instanceof Anthropic.BadRequestError) return `The AI service rejected the request: ${err.message}`;
    if (err instanceof Anthropic.APIConnectionError) return 'Could not reach the AI service. Check your network connection.';
    if (err instanceof Anthropic.APIError) return `The AI service returned an error (${err.status ?? 'unknown'}).`;
    if (/credentials|api key|apiKey|authentication/i.test(err?.message || '')) {
      return 'No Anthropic credentials found. Set ANTHROPIC_API_KEY in .env (or run `ant auth login`).';
    }
    return null;
  }
}
