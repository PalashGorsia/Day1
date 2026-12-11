/**
 * The florist's business rules, as pure functions.
 *
 * The LLM decides *how to talk* about these; this module decides *what is allowed*.
 * Every tool that books or changes an order calls validateOrder() again, so a
 * confused or prompt-injected model cannot book a disallowed order.
 */
import { policyFor, type Occasion } from './occasions.js';
import {
  type Arrangement,
  type Booking,
  type Finding,
  type Flower,
  type OrderDraft,
  type PolicyEnv,
  dollars,
  parseLocal,
  sameLocalDay,
} from './types.js';

const HOUR = 3_600_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Minimum gap between delivery and a funeral service so the director can place the pieces. */
export const FUNERAL_SETUP_HOURS = 2;
/** Delivery vans can handle this many drops per 2-hour window. */
export const MAX_DELIVERIES_PER_SLOT = 6;

export function validateOrder(order: OrderDraft, env: PolicyEnv): Finding[] {
  const findings: Finding[] = [];
  const policy = policyFor(order.occasion);
  const delivery = parseLocal(order.deliveryDateTime);
  const event = order.eventDateTime ? parseLocal(order.eventDateTime) : null;

  // --- Items exist -----------------------------------------------------------------------
  const items: { arr: Arrangement; quantity: number }[] = [];
  for (const it of order.items) {
    const arr = env.arrangements.get(it.arrangementId);
    if (!arr) {
      findings.push({
        severity: 'block',
        code: 'UNKNOWN_ITEM',
        message: `"${it.arrangementId}" is not in our catalog. Use search_catalog to find a valid arrangement id.`,
      });
    } else {
      items.push({ arr, quantity: it.quantity });
    }
  }

  // --- Time sanity & lead time -----------------------------------------------------------
  if (Number.isNaN(delivery.getTime())) {
    findings.push({ severity: 'block', code: 'BAD_DATE', message: 'The delivery date/time could not be read.' });
    return findings;
  }
  const leadHours = (delivery.getTime() - env.now.getTime()) / HOUR;
  if (leadHours < 0) {
    findings.push({ severity: 'block', code: 'PAST_DATE', message: 'The requested delivery time is in the past.' });
  } else if (leadHours < policy.minLeadHours) {
    findings.push(leadTimeFinding(order.occasion, leadHours));
  }

  if (policy.sameDayCutoffHour !== null && sameLocalDay(delivery, env.now) && env.now.getHours() >= policy.sameDayCutoffHour) {
    findings.push({
      severity: 'block',
      code: 'SAME_DAY_CUTOFF',
      message: `Same-day ${policy.label.toLowerCase()} orders must be placed before ${policy.sameDayCutoffHour}:00.`,
      suggestions: ['Offer the first delivery slot tomorrow morning.'],
    });
  }

  // --- Event timing -----------------------------------------------------------------------
  if (event && !Number.isNaN(event.getTime())) {
    if (delivery > event) {
      findings.push({
        severity: 'block',
        code: 'DELIVERY_AFTER_EVENT',
        message: 'Delivery would arrive after the event has started.',
      });
    } else if (order.occasion === 'funeral' && (event.getTime() - delivery.getTime()) / HOUR < FUNERAL_SETUP_HOURS) {
      findings.push({
        severity: 'block',
        code: 'FUNERAL_SETUP_TIME',
        message: `Funeral pieces must arrive at least ${FUNERAL_SETUP_HOURS} hours before the service so the funeral director can place them.`,
        suggestions: [latestDeliveryBefore(event, FUNERAL_SETUP_HOURS)],
      });
    }
  } else if (order.occasion === 'funeral') {
    findings.push({
      severity: 'info',
      code: 'ASK_SERVICE_TIME',
      message: 'Ask (gently) for the service date and time so delivery can be scheduled before it.',
    });
  }

  // --- Location ---------------------------------------------------------------------------
  const loc = env.location;
  if (!loc && !order.address) {
    findings.push({ severity: 'block', code: 'NO_DESTINATION', message: 'A delivery location or address is required.' });
  }
  if (loc) {
    const h = delivery.getHours() + delivery.getMinutes() / 60;
    if (h < loc.openHour || h >= loc.closeHour) {
      findings.push({
        severity: 'block',
        code: 'LOCATION_CLOSED',
        message: `${loc.name} accepts deliveries between ${loc.openHour}:00 and ${loc.closeHour}:00.`,
      });
    }
    if (order.occasion === 'funeral' && loc.type === 'residence') {
      findings.push({
        severity: 'info',
        code: 'FUNERAL_TO_HOME',
        message: 'This is going to a home. A sympathy vase or plant usually suits a home better than a standing spray.',
      });
    }
  }
  if (order.occasion === 'funeral' && !loc && order.address) {
    findings.push({
      severity: 'info',
      code: 'FUNERAL_TO_HOME',
      message: 'This is going to a home. A sympathy vase or plant usually suits a home better than a standing spray.',
    });
  }

  // --- Occasion-appropriateness of every item --------------------------------------------
  for (const { arr } of items) {
    const forbidden = arr.tags.filter((t) => policy.forbiddenTags.includes(t));
    if (forbidden.length) {
      findings.push({
        severity: 'block',
        code: 'ITEM_NOT_ALLOWED_FOR_OCCASION',
        message: `"${arr.name}" is not appropriate for a ${policy.label.toLowerCase()} (${forbidden.join(', ')}).`,
        suggestions: alternativesFor(arr, order.occasion, env),
      });
      continue;
    }
    const discouraged = arr.tags.filter((t) => policy.discouragedTags.includes(t));
    if (discouraged.length) {
      findings.push({
        severity: 'warn',
        code: 'ITEM_TONE_MISMATCH',
        message: `"${arr.name}" is usually chosen for other occasions (${discouraged.join(', ')}). Gently confirm it is what the customer wants.`,
        suggestions: alternativesFor(arr, order.occasion, env),
      });
    }
    if (arr.tags.includes('family_only') && order.occasion === 'funeral') {
      findings.push({
        severity: 'info',
        code: 'FAMILY_PIECE',
        message: `"${arr.name}" is traditionally ordered by the immediate family. Confirm the customer's relationship.`,
      });
    }
  }

  // --- Hospital rules ---------------------------------------------------------------------
  if (loc?.type === 'hospital') {
    const ward = (order.ward ?? '').trim().toLowerCase();
    if (!ward) {
      findings.push({ severity: 'info', code: 'ASK_WARD', message: 'Ask which ward or unit the patient is in.' });
    }
    if (ward && (loc.rules.noFlowersWards ?? []).some((w) => w.toLowerCase() === ward)) {
      findings.push({
        severity: 'block',
        code: 'HOSPITAL_WARD_NO_FLOWERS',
        message: `${loc.name} does not allow fresh flowers in ${order.ward}.`,
        suggestions: ['Deliver to the patient\'s home instead', 'Send a plush or a card to the ward', 'Hold delivery until the patient moves to a regular room'],
      });
    }
    for (const { arr } of items) {
      if (loc.rules.noLatexBalloons && arr.tags.includes('latex')) {
        findings.push({
          severity: 'block',
          code: 'HOSPITAL_NO_LATEX',
          message: `${loc.name} does not allow latex balloons ("${arr.name}").`,
          suggestions: ['A foil balloon is allowed instead'],
        });
      }
      const scented = arr.flowerIds.map((id) => env.flowers.get(id)).filter((f): f is Flower => !!f?.strongScent);
      if (loc.rules.lowScentPreferred && scented.length) {
        findings.push({
          severity: 'warn',
          code: 'HOSPITAL_STRONG_SCENT',
          message: `"${arr.name}" contains strongly scented flowers (${names(scented)}). Hospitals prefer low-scent arrangements.`,
          suggestions: alternativesFor(arr, order.occasion, env, (f) => !f.strongScent),
        });
      }
    }
  }

  // --- Recipient safety: pets & allergies (from the customer's profile) -------------------
  const pets = env.customer?.pets ?? [];
  const allergies = env.customer?.allergies ?? [];
  for (const { arr } of items) {
    const flowers = arr.flowerIds.map((id) => env.flowers.get(id)).filter((f): f is Flower => !!f);
    for (const pet of pets) {
      const toxic = flowers.filter((f) => f.toxicTo.includes(pet));
      if (toxic.length) {
        findings.push({
          severity: 'block',
          code: 'PET_TOXIC',
          message: `"${arr.name}" contains ${names(toxic)}, which ${toxic.length > 1 ? 'are' : 'is'} toxic to ${pet}s, and the customer's profile lists a ${pet} at home.`,
          suggestions: alternativesFor(arr, order.occasion, env, (f) => !f.toxicTo.includes(pet)),
        });
      }
    }
    if (allergies.includes('pollen')) {
      const pollen = flowers.filter((f) => f.heavyPollen);
      if (pollen.length) {
        findings.push({
          severity: 'warn',
          code: 'POLLEN_ALLERGY',
          message: `"${arr.name}" has heavy-pollen flowers (${names(pollen)}) and the customer's profile notes a pollen allergy.`,
          suggestions: ['We can remove the stamens (de-pollinate) at no charge', ...alternativesFor(arr, order.occasion, env, (f) => !f.heavyPollen)],
        });
      }
    }
  }

  // --- Seasonality ------------------------------------------------------------------------
  const month = delivery.getMonth() + 1;
  for (const { arr } of items) {
    const out = arr.flowerIds
      .map((id) => env.flowers.get(id))
      .filter((f): f is Flower => !!f && !f.seasonMonths.includes(month));
    for (const f of out) {
      findings.push({
        severity: 'block',
        code: 'OUT_OF_SEASON',
        message: `${f.name} (in "${arr.name}") is out of season in ${MONTHS[month - 1]}; available ${seasonText(f.seasonMonths)}.`,
        suggestions: substitutesFor(f, month, env),
      });
    }
  }

  // --- Capacity ---------------------------------------------------------------------------
  if (policy.maxPerDay !== null && order.occasion === 'wedding' && env.weddingsBookedThatDay >= policy.maxPerDay) {
    findings.push({
      severity: 'block',
      code: 'WEDDING_CAPACITY',
      message: `We already have ${env.weddingsBookedThatDay} weddings on that date, which is our limit so each couple gets full attention.`,
      suggestions: ['Offer to escalate to the owner, who may be able to bring in an extra team'],
    });
  }

  if ((env.deliveriesInSlot ?? 0) >= MAX_DELIVERIES_PER_SLOT) {
    findings.push({
      severity: policyFor(order.occasion).family === 'sympathy' ? 'warn' : 'block',
      code: 'DELIVERY_SLOT_FULL',
      message:
        policyFor(order.occasion).family === 'sympathy'
          ? 'That delivery window is fully booked, but funeral and sympathy orders are always prioritised: we will add an extra run.'
          : 'That 2-hour delivery window is fully booked. Offer the window before or after.',
    });
  }

  // --- Card message tone ------------------------------------------------------------------
  if (order.cardMessage) {
    const msg = order.cardMessage.toLowerCase();
    const flags = policy.cardMessageRedFlags.filter((w) => msg.includes(w));
    if (flags.length) {
      findings.push({
        severity: 'warn',
        code: 'CARD_MESSAGE_TONE',
        message: `The card message contains wording that may not suit a ${policy.label.toLowerCase()} (${flags.join(', ')}). Gently double-check it.`,
      });
    }
  }

  return dedupe(findings);
}

export function hasBlockers(findings: Finding[]): boolean {
  return findings.some((f) => f.severity === 'block');
}

// ------------------------------------------------------------------------------------------
// Cancellation
// ------------------------------------------------------------------------------------------

export interface CancellationDecision {
  allowed: boolean;
  refundCents: number;
  reason: string;
}

export function cancellationPolicy(booking: Booking, now: Date): CancellationDecision {
  if (booking.status === 'cancelled') return { allowed: false, refundCents: 0, reason: 'This booking is already cancelled.' };
  if (booking.status === 'dispatched' || booking.status === 'delivered') {
    return { allowed: false, refundCents: 0, reason: 'The order is already out for delivery and can no longer be cancelled.' };
  }
  const occasion = booking.order.occasion as Occasion;
  const delivery = parseLocal(booking.order.deliveryDateTime);
  const event = booking.order.eventDateTime ? parseLocal(booking.order.eventDateTime) : delivery;
  const hoursToDelivery = (delivery.getTime() - now.getTime()) / HOUR;

  switch (policyFor(occasion).family) {
    case 'wedding': {
      const daysToEvent = (event.getTime() - now.getTime()) / (24 * HOUR);
      if (daysToEvent > 30) {
        return { allowed: true, refundCents: booking.dueNowCents, reason: 'More than 30 days before the wedding: the deposit is refunded in full.' };
      }
      return {
        allowed: true,
        refundCents: 0,
        reason: `Within 30 days of the wedding the ${dollars(booking.dueNowCents)} deposit is non-refundable, because flowers have been ordered from growers. No further balance is charged.`,
      };
    }
    case 'corporate':
      if (hoursToDelivery > 48) return { allowed: true, refundCents: 0, reason: 'More than 48h before delivery: cancelled with no charge (invoice voided).' };
      return { allowed: true, refundCents: 0, reason: 'Within 48h of delivery: 50% of the order will still be invoiced.' };
    default:
      // Sympathy and celebrations: full refund until the order is prepared for dispatch (2h before delivery).
      if (hoursToDelivery > 2) return { allowed: true, refundCents: booking.dueNowCents, reason: 'Full refund: the order has not been prepared for dispatch yet.' };
      return { allowed: false, refundCents: 0, reason: 'The arrangement is already being prepared for dispatch (within 2 hours of delivery).' };
  }
}

// ------------------------------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------------------------------

function leadTimeFinding(occasion: Occasion, leadHours: number): Finding {
  const policy = policyFor(occasion);
  if (occasion === 'wedding') {
    const days = Math.floor(leadHours / 24);
    return {
      severity: 'block',
      code: 'WEDDING_LEAD_TIME',
      message: `Weddings need at least ${policy.minLeadHours / 24} days to source flowers and plan; this one is only ${days} days away.`,
      suggestions: [
        'Escalate to the owner for a rush review (escalate_to_human)',
        'Offer a simplified package made from in-stock flowers (bouquets and boutonnieres only)',
      ],
    };
  }
  if (occasion === 'corporate') {
    return {
      severity: 'block',
      code: 'CORPORATE_LEAD_TIME',
      message: 'Corporate and event orders need at least 48 hours notice.',
      suggestions: ['Offer a ready-made arrangement through the celebrations range instead', 'Book for the next available date'],
    };
  }
  return {
    severity: 'block',
    code: 'LEAD_TIME',
    message: `We need at least ${policy.minLeadHours} hours to prepare and deliver this order.`,
    suggestions: ['Offer the earliest slot that meets the lead time'],
  };
}

function latestDeliveryBefore(event: Date, hours: number): string {
  const d = new Date(event.getTime() - hours * HOUR);
  return `Deliver no later than ${d.toTimeString().slice(0, 5)} on the day of the service`;
}

function names(fs: Flower[]): string {
  return [...new Set(fs.map((f) => f.name))].join(', ');
}

function seasonText(months: number[]): string {
  return months.map((m) => MONTHS[m - 1]).join(', ');
}

/** In-season flowers sharing a colour with the unavailable one. */
export function substitutesFor(flower: Flower, month: number, env: PolicyEnv): string[] {
  const pets = env.customer?.pets ?? [];
  return [...env.flowers.values()]
    .filter((f) => f.id !== flower.id && f.seasonMonths.includes(month))
    .filter((f) => f.colors.some((c) => flower.colors.includes(c)))
    .filter((f) => !pets.some((p) => f.toxicTo.includes(p)))
    .slice(0, 3)
    .map((f) => `${f.name} (${f.colors.filter((c) => flower.colors.includes(c)).join('/')})`);
}

/** Other catalog arrangements designed for this occasion that pass an extra flower filter. */
function alternativesFor(
  current: Arrangement,
  occasion: Occasion,
  env: PolicyEnv,
  flowerOk: (f: Flower) => boolean = () => true,
): string[] {
  const policy = policyFor(occasion);
  return [...env.arrangements.values()]
    .filter((a) => a.id !== current.id && a.category === current.category)
    .filter((a) => a.occasions.includes(occasion) || a.occasions.includes('*'))
    .filter((a) => !a.tags.some((t) => policy.forbiddenTags.includes(t) || policy.discouragedTags.includes(t)))
    .filter((a) => a.flowerIds.every((id) => {
      const f = env.flowers.get(id);
      return !f || flowerOk(f);
    }))
    .slice(0, 3)
    .map((a) => `${a.name} [${a.id}] ${dollars(a.priceCents)}`);
}

function dedupe(fs: Finding[]): Finding[] {
  const seen = new Set<string>();
  return fs.filter((f) => {
    const k = `${f.code}|${f.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
