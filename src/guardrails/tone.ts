import { Agent, run, type OutputGuardrail } from '@openai/agents';
import { z } from 'zod';
import type { ModelChoice } from '../config/model.js';
import type { OccasionFamily } from '../domain/occasions.js';

const Verdict = z.object({
  fitsOccasion: z.boolean(),
  problem: z.string().describe('Empty when it fits; otherwise what to change, in one sentence'),
});

const EMOJI = /\p{Extended_Pictographic}/u;

/** Deterministic checks first: free, instant and testable. */
export function quickToneProblem(family: OccasionFamily, text: string): string | null {
  if (family === 'sympathy') {
    if (text.includes('!')) return 'Sympathy replies must not contain exclamation marks.';
    if (EMOJI.test(text)) return 'Sympathy replies must not contain emojis.';
    if (/\b(yay|woohoo|exciting|awesome|congrat\w*|celebrat(e|ion)\b(?! (of|her|his|their) life))/i.test(text)) {
      return 'Sympathy replies must not use celebratory language.';
    }
  }
  return null;
}

const EXPECTATIONS: Record<OccasionFamily, string> = {
  sympathy: 'calm, gentle and compassionate. No upselling or add-on suggestions, no pressure, no cheerful or celebratory language.',
  wedding: 'warm, positive and professional. Nothing gloomy or sympathy-related.',
  celebration: 'cheerful and warm. At most one gentle add-on suggestion; nothing gloomy or sympathy-related.',
  corporate: 'professional and efficient.',
};

export function toneGuardrail(family: OccasionFamily, opts: { llm: boolean; model?: ModelChoice }): OutputGuardrail<any, any> {
  const reviewer = new Agent({
    name: 'Tone review',
    instructions: `You review a florist assistant's reply before the customer sees it.
The conversation is about a ${family} order. The reply must be ${EXPECTATIONS[family]}
Only fail replies with a clear problem. Neutral, factual replies (questions, quotes, policy explanations) pass.`,
    outputType: Verdict,
    model: opts.model,
  });

  return {
    name: `tone:${family}`,
    execute: async ({ agentOutput }) => {
      const text = typeof agentOutput === 'string' ? agentOutput : JSON.stringify(agentOutput);
      const quick = quickToneProblem(family, text);
      if (quick) return { tripwireTriggered: true, outputInfo: { problem: quick } };
      if (!opts.llm || process.env.TONE_GUARDRAIL === 'off') return { tripwireTriggered: false, outputInfo: { skipped: true } };
      const res = await run(reviewer, `Reply to review:\n"""${text}"""`);
      const v = res.finalOutput as z.infer<typeof Verdict>;
      return { tripwireTriggered: !v.fitsOccasion, outputInfo: v };
    },
  };
}
