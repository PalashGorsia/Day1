import { describe, expect, it } from 'vitest';
import { canTransition, InvalidTransitionError, transition } from '../../src/state/state-machine.js';

describe('state machine', () => {
  it('follows the happy path', () => {
    let s = transition('GREETING', 'INTENT_SET');
    expect(s).toBe('COLLECTING');
    s = transition(s, 'DETAILS_COMPLETE');
    expect(s).toBe('CHECKING_AVAILABILITY');
    s = transition(s, 'AVAILABILITY_OK');
    expect(s).toBe('AWAITING_CONFIRMATION');
    s = transition(s, 'BOOKING_DONE');
    expect(s).toBe('BOOKED');
  });

  it('goes back to checking availability when a key detail changes', () => {
    expect(transition('AWAITING_CONFIRMATION', 'AVAILABILITY_INVALIDATED')).toBe('CHECKING_AVAILABILITY');
  });

  it('returns to collecting when the user declines the summary', () => {
    expect(transition('AWAITING_CONFIRMATION', 'USER_DECLINED')).toBe('COLLECTING');
  });

  it('cannot book without confirmation stage', () => {
    expect(canTransition('COLLECTING', 'BOOKING_DONE')).toBe(false);
    expect(canTransition('CHECKING_AVAILABILITY', 'BOOKING_DONE')).toBe(false);
    expect(() => transition('COLLECTING', 'BOOKING_DONE')).toThrow(InvalidTransitionError);
  });

  it('allows cancel and handoff from any stage', () => {
    expect(transition('COLLECTING', 'CANCEL')).toBe('CANCELLED');
    expect(transition('AWAITING_CONFIRMATION', 'HANDOFF')).toBe('HANDOFF');
  });

  it('starts a new booking after a finished one', () => {
    expect(transition('BOOKED', 'INTENT_SET')).toBe('COLLECTING');
    expect(canTransition('BOOKED', 'DETAILS_COMPLETE')).toBe(false);
  });

  it('RESET always goes to GREETING', () => {
    expect(transition('BOOKED', 'RESET')).toBe('GREETING');
  });
});
