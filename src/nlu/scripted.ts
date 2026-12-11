import type { Option, SlotDef } from "../core/contract.ts";
import type { NLU, NLUContext, RenderIntent, SlotUpdates } from "./types.ts";

/**
 * Deterministic NLU. No model, no network, no cost.
 * This is what the entire eval suite runs against.
 */

function interpolate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? `{{${k}}}`);
}

export class ScriptedNLU implements NLU {
  readonly name = "scripted";

  async extract(
    utterance: string,
    expecting: SlotDef[],
    _ctx: NLUContext,
  ): Promise<SlotUpdates> {
    const updates: SlotUpdates = {};

    for (const slot of expecting) {
      for (const p of slot.patterns ?? []) {
        const m = utterance.match(new RegExp(p, "i"));
        if (m) {
          updates[slot.name] = (m[1] ?? m[0]).trim();
          break;
        }
      }
    }

    // Single expected slot and nothing matched: the user is answering the
    // question we just asked. Take the whole utterance.
    if (Object.keys(updates).length === 0 && expecting.length > 0) {
      updates[expecting[0].name] = utterance.trim();
    }

    return updates;
  }

  async chooseOption(utterance: string, options: Option[]): Promise<string | null> {
    const byNumber = utterance.match(/\b(?:option\s*)?([1-9])\b/i);
    if (byNumber) {
      const idx = Number(byNumber[1]) - 1;
      if (options[idx]) return options[idx].id;
    }
    const lower = utterance.toLowerCase();
    for (const o of options) {
      const words = o.label.toLowerCase().split(/[\s,(]+/).filter((w) => w.length > 3);
      if (words.some((w) => lower.includes(w))) return o.id;
    }
    return null;
  }

  async render(intent: RenderIntent, ctx: NLUContext): Promise<string> {
    const c = ctx.config.copy;
    switch (intent.kind) {
      case "greeting":
        return interpolate(c.greeting, { displayName: ctx.config.displayName });
      case "ask":
        return intent.slot.ask;
      case "invalid":
        return `${intent.why}. ${intent.slot.ask}`;
      case "options": {
        const lines = intent.options.map((o, i) => `  ${i + 1}. ${o.label}`).join("\n");
        return `${c.optionsHeader}\n${lines}`;
      }
      case "held":
        return interpolate(c.holdNotice, {
          option: intent.option.label,
          minutes: String(Math.round(intent.ttlSeconds / 60)),
        });
      case "confirmed":
        return interpolate(c.confirmed, {
          reference: intent.booking.reference,
          ...(intent.booking.details as Record<string, string>),
        });
      case "slotLost":
        return c.slotLost;
      case "noAvailability":
        return c.noAvailability;
      case "denied":
        return intent.reason;
    }
  }
}
