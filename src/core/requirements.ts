import type { SlotDef, SlotPhase, VerticalConfig } from "./contract.ts";

/**
 * The requirements engine. Deterministic. Decides what is still needed.
 * The LLM never answers this question — it only fills the answers in.
 */

export function remaining(
  config: VerticalConfig,
  phase: SlotPhase,
  collected: Record<string, string>,
): SlotDef[] {
  return config.slots.filter((s) => s.phase === phase && !(s.name in collected));
}

export function nextMissing(
  config: VerticalConfig,
  phase: SlotPhase,
  collected: Record<string, string>,
): SlotDef | null {
  return remaining(config, phase, collected)[0] ?? null;
}

export function constraintsFor(
  config: VerticalConfig,
  collected: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of config.slots) {
    if (s.phase === "search" && collected[s.name]) out[s.name] = collected[s.name];
  }
  return out;
}

export function confirmPayload(
  config: VerticalConfig,
  collected: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of config.slots) {
    if (collected[s.name]) out[s.name] = collected[s.name];
  }
  return out;
}
