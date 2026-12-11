import { readFileSync } from "node:fs";
import type { VerticalConfig } from "./contract.ts";

export const DEFAULT_TEMPLATE = readFileSync(
  new URL("../prompts/template.md", import.meta.url),
  "utf8",
);
const TEMPLATE = DEFAULT_TEMPLATE;

/**
 * ONE template. N verticals. The "different prompt" is a rendering of config,
 * never a hand-written file — which is why adding a vertical cannot drift the
 * agent's behaviour away from its state machine.
 */
export function renderSystemPrompt(config: VerticalConfig, override?: string): string {
  const slotLines = config.slots
    .map((s) => `  - ${s.name} (${s.phase}) — ${s.describe ?? s.ask}`)
    .join("\n");

  const vars: Record<string, string> = {
    displayName: config.displayName,
    persona: config.persona,
    tone: config.tone,
    resource: config.resource,
    holdMinutes: String(Math.round(config.holdTtlSeconds / 60)),
    slotList: slotLines,
    policyNotes: config.policy.notes.map((n) => `  - ${n}`).join("\n"),
    identityLine: config.policy.requiresIdentityVerification
      ? "You must verify identity before discussing any existing booking."
      : "No identity verification is required.",
  };

  return (override ?? TEMPLATE).replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? `{{${k}}}`);
}
