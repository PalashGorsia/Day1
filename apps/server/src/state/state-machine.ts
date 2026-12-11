import type { Stage } from '@booking/shared';

export type StageEvent =
  | 'INTENT_SET'
  | 'DETAILS_INCOMPLETE'
  | 'DETAILS_COMPLETE'
  | 'AVAILABILITY_OK'
  | 'AVAILABILITY_FAILED'
  | 'AVAILABILITY_INVALIDATED'
  | 'USER_CONFIRMED'
  | 'USER_DECLINED'
  | 'BOOKING_DONE'
  | 'CANCEL'
  | 'HANDOFF'
  | 'RESET';

const TERMINAL: Stage[] = ['BOOKED', 'CANCELLED', 'HANDOFF'];

const TRANSITIONS: Partial<Record<Stage, Partial<Record<StageEvent, Stage>>>> = {
  GREETING: { INTENT_SET: 'COLLECTING' },
  INTENT_DETECTED: { INTENT_SET: 'COLLECTING', DETAILS_INCOMPLETE: 'COLLECTING' },
  COLLECTING: {
    INTENT_SET: 'COLLECTING',
    DETAILS_INCOMPLETE: 'COLLECTING',
    DETAILS_COMPLETE: 'CHECKING_AVAILABILITY',
  },
  CHECKING_AVAILABILITY: {
    DETAILS_INCOMPLETE: 'COLLECTING',
    AVAILABILITY_INVALIDATED: 'CHECKING_AVAILABILITY',
    AVAILABILITY_OK: 'AWAITING_CONFIRMATION',
    AVAILABILITY_FAILED: 'COLLECTING',
  },
  AWAITING_CONFIRMATION: {
    DETAILS_INCOMPLETE: 'COLLECTING',
    AVAILABILITY_INVALIDATED: 'CHECKING_AVAILABILITY',
    USER_CONFIRMED: 'AWAITING_CONFIRMATION',
    USER_DECLINED: 'COLLECTING',
    BOOKING_DONE: 'BOOKED',
  },
};

export class InvalidTransitionError extends Error {
  constructor(
    public from: Stage,
    public event: StageEvent,
  ) {
    super(`Invalid transition: ${from} --${event}--> ?`);
  }
}

/** Single source of truth for stage changes. Throws on illegal transitions. */
export function transition(from: Stage, event: StageEvent): Stage {
  if (event === 'RESET') return 'GREETING';
  if (event === 'HANDOFF') return 'HANDOFF';
  if (event === 'CANCEL') {
    if (from === 'CANCELLED') throw new InvalidTransitionError(from, event);
    return 'CANCELLED';
  }
  if (TERMINAL.includes(from) && event !== 'INTENT_SET') throw new InvalidTransitionError(from, event);
  if (TERMINAL.includes(from) && event === 'INTENT_SET') return 'COLLECTING';
  const to = TRANSITIONS[from]?.[event];
  if (!to) throw new InvalidTransitionError(from, event);
  return to;
}

export function canTransition(from: Stage, event: StageEvent): boolean {
  try {
    transition(from, event);
    return true;
  } catch {
    return false;
  }
}
