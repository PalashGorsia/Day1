import type { Booking, Option, SlotDef, VerticalConfig } from "../core/contract.ts";

/**
 * THE LLM SEAM.
 *
 * Everything the language model is allowed to do lives behind this interface:
 * turn an utterance into slot values, pick an option, and write the words.
 *
 * It never decides what comes next, never decides whether something is valid,
 * and never decides which tool to call. Those are code.
 */

export type SlotUpdates = Record<string, string>;

export interface NLUContext {
  config: VerticalConfig;
  collected: Record<string, string>;
  options: Option[];
}

export type RenderIntent =
  | { kind: "greeting" }
  | { kind: "ask"; slot: SlotDef }
  | { kind: "invalid"; slot: SlotDef; why: string }
  | { kind: "options"; options: Option[] }
  | { kind: "held"; option: Option; ttlSeconds: number }
  | { kind: "confirmed"; booking: Booking }
  | { kind: "slotLost" }
  | { kind: "noAvailability" }
  | { kind: "denied"; reason: string };

export interface NLU {
  readonly name: string;
  extract(utterance: string, expecting: SlotDef[], ctx: NLUContext): Promise<SlotUpdates>;
  chooseOption(utterance: string, options: Option[]): Promise<string | null>;
  render(intent: RenderIntent, ctx: NLUContext): Promise<string>;
}
