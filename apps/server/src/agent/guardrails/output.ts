const REF = /\b(?:CLN|FLR)-[A-Z0-9]{6}\b/g;

export interface OutputCheck {
  reply: string;
  /** Booking references the model mentioned that no tool ever returned. */
  fabricatedRefs: string[];
}

/** Strips booking references the model could not have obtained from a tool. */
export function checkOutput(reply: string, knownRefs: Set<string>): OutputCheck {
  const fabricated = [...new Set(reply.match(REF) ?? [])].filter((r) => !knownRefs.has(r));
  if (!fabricated.length) return { reply, fabricatedRefs: [] };
  let cleaned = reply;
  for (const ref of fabricated) cleaned = cleaned.split(ref).join('[reference unavailable]');
  return { reply: cleaned, fabricatedRefs: fabricated };
}
