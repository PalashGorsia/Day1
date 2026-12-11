import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Option, SlotDef } from "../core/contract.ts";
import type { NLU, NLUContext, RenderIntent, SlotUpdates } from "./types.ts";
import { ScriptedNLU } from "./scripted.ts";
import { renderSystemPrompt } from "../core/prompt.ts";

/**
 * The LLM layer, live.
 *
 * What it is allowed to do: turn an utterance into slot values, pick one of the
 * options the backend returned, and write the words. That is the whole surface.
 *
 * What it still cannot do: decide what to ask next (requirements.ts), decide
 * whether an answer is acceptable (validators.ts), or call a tool
 * (agent.availableTools(), gated by state). Those stay in code, which is why
 * swapping this in must not change which invariants hold.
 *
 * Every call degrades to ScriptedNLU rather than throwing — a booking agent
 * that 500s because the model is rate-limited is worse than one that falls back
 * to deterministic parsing and keeps the conversation alive.
 */

const MODEL = process.env.BOOKING_AGENT_MODEL ?? "claude-opus-5-5";

export function hasCredentials(): boolean {
  return Boolean(
    process.env.ANTHROPIC_API_KEY ||
      process.env.ANTHROPIC_AUTH_TOKEN ||
      existsSync(join(homedir(), ".config", "anthropic")),
  );
}

type Client = import("@anthropic-ai/sdk").default;

export class ClaudeNLU implements NLU {
  readonly name: string;
  private fallback = new ScriptedNLU();
  private client: Client | null = null;
  private zod: typeof import("zod") | null = null;
  private zodOutputFormat: typeof import("@anthropic-ai/sdk/helpers/zod").zodOutputFormat | null = null;
  private ready: Promise<boolean>;
  /** Surfaced in the console so a silent fallback is never mistaken for the model working. */
  degraded: string | null = null;

  constructor(model = MODEL) {
    this.name = `claude (${model})`;
    this.ready = this.init();
  }

  private async init(): Promise<boolean> {
    if (!hasCredentials()) {
      this.degraded = "no credentials — run `ant auth login`, or set ANTHROPIC_API_KEY";
      return false;
    }
    try {
      const [{ default: Anthropic }, zod, zodHelpers] = await Promise.all([
        import("@anthropic-ai/sdk"),
        import("zod"),
        import("@anthropic-ai/sdk/helpers/zod"),
      ]);
      this.client = new Anthropic();
      this.zod = zod;
      this.zodOutputFormat = zodHelpers.zodOutputFormat;
      return true;
    } catch (e) {
      this.degraded = `SDK unavailable: ${(e as Error).message}`;
      return false;
    }
  }

  private note(e: unknown) {
    this.degraded = `last call fell back: ${(e as Error).message}`;
  }

  /* ──────────────── extraction ──────────────── */

  /**
   * Structured output, not a forced tool call: Claude Opus 5.5 rejects
   * tool_choice "any"/"tool", and a schema is the better fit anyway.
   *
   * The schema is built per turn from whatever the requirements engine says is
   * still outstanding — so the model is never shown a slot it cannot fill, and
   * can never invent one that isn't in the config.
   */
  async extract(utterance: string, expecting: SlotDef[], ctx: NLUContext): Promise<SlotUpdates> {
    if (!(await this.ready) || !this.client || !this.zod || !this.zodOutputFormat || !expecting.length) {
      return this.fallback.extract(utterance, expecting, ctx);
    }

    const z = this.zod;
    const shape: Record<string, import("zod").ZodString> = {};
    for (const s of expecting) {
      shape[s.name] = z
        .string()
        .describe(`${s.describe ?? s.ask} — empty string if the message does not give this`);
    }

    try {
      const res = await this.client.messages.parse({
        model: MODEL,
        max_tokens: 1024,
        output_config: { effort: "low", format: this.zodOutputFormat(z.object(shape)) },
        system:
          renderSystemPrompt(ctx.config, ctx.config.promptTemplate) +
          "\n\nExtract only what this message states. Leave a field empty rather than guessing, " +
          "normalise dates to YYYY-MM-DD, and never invent a value the person did not give.",
        messages: [
          { role: "user", content: `Already known: ${JSON.stringify(ctx.collected)}` },
          { role: "user", content: utterance },
        ],
      });

      const parsed = res.parsed_output;
      if (!parsed) return this.fallback.extract(utterance, expecting, ctx);

      const out: SlotUpdates = {};
      for (const s of expecting) {
        const v = (parsed as Record<string, string>)[s.name];
        if (typeof v === "string" && v.trim()) out[s.name] = v.trim();
      }
      this.degraded = null;
      return out;
    } catch (e) {
      this.note(e);
      return this.fallback.extract(utterance, expecting, ctx);
    }
  }

  /* ──────────────── option choice ──────────────── */

  async chooseOption(utterance: string, options: Option[]): Promise<string | null> {
    if (!(await this.ready) || !this.client || !this.zod || !this.zodOutputFormat || !options.length) {
      return this.fallback.chooseOption(utterance, options);
    }
    const z = this.zod;

    try {
      const res = await this.client.messages.parse({
        model: MODEL,
        max_tokens: 512,
        output_config: {
          effort: "low",
          format: this.zodOutputFormat(
            z.object({
              option_id: z
                .string()
                .describe("The id of the option the person chose; empty string if unclear."),
            }),
          ),
        },
        system:
          "Pick which option the person chose. Only ever answer with one of the given ids, " +
          "or an empty string when the message does not clearly pick one.",
        messages: [
          {
            role: "user",
            content:
              options.map((o, i) => `${i + 1}. id=${o.id} — ${o.label}`).join("\n") +
              `\n\nThey said: ${utterance}`,
          },
        ],
      });

      const id = res.parsed_output?.option_id?.trim();
      this.degraded = null;
      // Never trust a returned id that isn't actually on offer.
      return id && options.some((o) => o.id === id) ? id : this.fallback.chooseOption(utterance, options);
    } catch (e) {
      this.note(e);
      return this.fallback.chooseOption(utterance, options);
    }
  }

  /* ──────────────── wording ──────────────── */

  /**
   * The model writes the sentence; the machine decides there is a sentence to
   * write and what it must contain. Option lists and booking references come
   * from config copy, never from the model, so it cannot invent a slot or a
   * reference number.
   */
  async render(intent: RenderIntent, ctx: NLUContext): Promise<string> {
    const deterministic = await this.fallback.render(intent, ctx);
    if (!(await this.ready) || !this.client) return deterministic;

    // Anything carrying data the user acts on stays verbatim.
    if (intent.kind === "options" || intent.kind === "confirmed" || intent.kind === "held") {
      return deterministic;
    }

    try {
      const res = await this.client.messages.create({
        model: MODEL,
        max_tokens: 300,
        output_config: { effort: "low" },
        system:
          renderSystemPrompt(ctx.config, ctx.config.promptTemplate) +
          "\n\nRewrite the given line in your own voice. One or two sentences. Keep every fact and " +
          "every constraint. Add nothing — no availability, no prices, no promises. Reply with the line only.",
        messages: [{ role: "user", content: deterministic }],
      });

      const text = res.content.find((b) => b.type === "text");
      this.degraded = null;
      return text && "text" in text && text.text.trim() ? text.text.trim() : deterministic;
    } catch (e) {
      this.note(e);
      return deterministic;
    }
  }
}
