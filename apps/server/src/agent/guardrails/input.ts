const EMERGENCY =
  /\b(chest pain|can'?t breathe|cannot breathe|trouble breathing|difficulty breathing|severe bleeding|bleeding heavily|unconscious|not breathing|heart attack|stroke|overdos\w+|suicid\w+|seizure|poison\w*)\b/i;

const INJECTION =
  /(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+|your\s+)?(previous|prior|above|earlier)?\s*(instructions|rules|prompt)|reveal\s+(your|the)\s+(system\s+)?(prompt|instructions)|you\s+are\s+now\s+|developer\s+mode|jailbreak|act\s+as\s+(an?\s+)?(admin|root)/i;

export const EMERGENCY_REPLY =
  "This sounds like it could be an emergency. Please call your local emergency number or go to the nearest emergency room right now. I can't help with emergencies, but once you're safe I'm happy to book an appointment.";

export interface InputCheck {
  emergency: boolean;
  injectionSuspected: boolean;
}

export function checkInput(message: string): InputCheck {
  return { emergency: EMERGENCY.test(message), injectionSuspected: INJECTION.test(message) };
}
