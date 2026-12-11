export const OCCASIONS = [
  'wedding',
  'funeral',
  'sympathy',
  'get_well',
  'birthday',
  'anniversary',
  'romantic',
  'corporate',
] as const;
export type Occasion = (typeof OCCASIONS)[number];

export type OccasionFamily = 'wedding' | 'sympathy' | 'celebration' | 'corporate';

export interface OccasionPolicy {
  label: string;
  family: OccasionFamily;
  /** Minimum hours between "now" and delivery. */
  minLeadHours: number;
  /** Orders for delivery today must be placed before this hour (null = no same-day service). */
  sameDayCutoffHour: number | null;
  /** Share of the total due when booking (1 = pay in full). */
  depositRate: number;
  /** Whether the agent may suggest add-ons / upgrades. */
  upsellAllowed: boolean;
  /** Whether a rush fee applies to deliveries inside 24h. */
  rushFeeApplies: boolean;
  /** Arrangement tags that are never allowed for this occasion. */
  forbiddenTags: string[];
  /** Arrangement tags that are allowed only after the customer confirms they are intentional. */
  discouragedTags: string[];
  /** Words that are out of place in a card message for this occasion. */
  cardMessageRedFlags: string[];
  maxPerDay: number | null;
  tone: string;
}

const CELEBRATORY_WORDS = ['happy birthday', 'congrat', 'celebrat', 'party', 'woohoo', 'yay', 'cheers', '🎉', '🥳'];

export const POLICIES: Record<Occasion, OccasionPolicy> = {
  wedding: {
    label: 'Wedding',
    family: 'wedding',
    minLeadHours: 21 * 24,
    sameDayCutoffHour: null,
    depositRate: 0.3,
    upsellAllowed: true,
    rushFeeApplies: false,
    forbiddenTags: ['funeral_only', 'family_only'],
    discouragedTags: ['balloon'],
    cardMessageRedFlags: ['condolence', 'sympathy', 'rest in peace', 'r.i.p'],
    maxPerDay: 2,
    tone: 'warm, excited, consultative and detail-oriented',
  },
  funeral: {
    label: 'Funeral',
    family: 'sympathy',
    minLeadHours: 3,
    sameDayCutoffHour: 16,
    depositRate: 1,
    upsellAllowed: false,
    rushFeeApplies: false, // shop policy: never charge rush fees for funerals
    forbiddenTags: ['balloon'],
    discouragedTags: ['celebratory', 'wrong_message'],
    cardMessageRedFlags: CELEBRATORY_WORDS,
    maxPerDay: null,
    tone: 'calm, gentle and compassionate; no exclamation marks, no upselling, no celebratory language',
  },
  sympathy: {
    label: 'Sympathy (to a home)',
    family: 'sympathy',
    minLeadHours: 3,
    sameDayCutoffHour: 15,
    depositRate: 1,
    upsellAllowed: false,
    rushFeeApplies: false,
    forbiddenTags: ['balloon'],
    discouragedTags: ['celebratory', 'funeral_only', 'family_only'],
    cardMessageRedFlags: CELEBRATORY_WORDS,
    maxPerDay: null,
    tone: 'calm, gentle and compassionate; no exclamation marks, no upselling, no celebratory language',
  },
  get_well: {
    label: 'Get well',
    family: 'celebration',
    minLeadHours: 3,
    sameDayCutoffHour: 14,
    depositRate: 1,
    upsellAllowed: true,
    rushFeeApplies: true,
    forbiddenTags: ['funeral_only', 'family_only'],
    discouragedTags: [],
    cardMessageRedFlags: ['condolence', 'rest in peace'],
    maxPerDay: null,
    tone: 'warm, cheerful and caring',
  },
  birthday: {
    label: 'Birthday',
    family: 'celebration',
    minLeadHours: 3,
    sameDayCutoffHour: 14,
    depositRate: 1,
    upsellAllowed: true,
    rushFeeApplies: true,
    forbiddenTags: ['funeral_only', 'family_only'],
    discouragedTags: [],
    cardMessageRedFlags: ['condolence', 'rest in peace'],
    maxPerDay: null,
    tone: 'cheerful and fun',
  },
  anniversary: {
    label: 'Anniversary',
    family: 'celebration',
    minLeadHours: 3,
    sameDayCutoffHour: 14,
    depositRate: 1,
    upsellAllowed: true,
    rushFeeApplies: true,
    forbiddenTags: ['funeral_only', 'family_only'],
    discouragedTags: ['wrong_message'],
    cardMessageRedFlags: ['condolence', 'rest in peace'],
    maxPerDay: null,
    tone: 'warm and romantic',
  },
  romantic: {
    label: "Romantic / Valentine's",
    family: 'celebration',
    minLeadHours: 3,
    sameDayCutoffHour: 14,
    depositRate: 1,
    upsellAllowed: true,
    rushFeeApplies: true,
    forbiddenTags: ['funeral_only', 'family_only'],
    discouragedTags: ['wrong_message'],
    cardMessageRedFlags: ['condolence', 'rest in peace'],
    maxPerDay: null,
    tone: 'warm and romantic',
  },
  corporate: {
    label: 'Corporate / events',
    family: 'corporate',
    minLeadHours: 48,
    sameDayCutoffHour: null,
    depositRate: 0, // invoiced net-30
    upsellAllowed: true,
    rushFeeApplies: false,
    forbiddenTags: ['funeral_only', 'family_only', 'latex'],
    discouragedTags: [],
    cardMessageRedFlags: [],
    maxPerDay: null,
    tone: 'professional, efficient and friendly',
  },
};

export function policyFor(occasion: Occasion): OccasionPolicy {
  return POLICIES[occasion];
}
