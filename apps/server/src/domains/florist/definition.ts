import { z } from 'zod';
import type { DomainDefinition, Slots } from '../types.js';
import { isoDateSchema, nameSchema, notInPast, phoneSchema } from '../common.js';

export const TIME_WINDOWS = ['morning', 'afternoon', 'evening'] as const;

const isDelivery = (s: Slots) => s.fulfilment === 'delivery';

export const floristDomain: DomainDefinition = {
  id: 'florist',
  version: '1.0.0',
  description: 'Order flowers or bouquets for delivery or pickup from the flower shop.',
  examples: [
    'I want to send roses to my mom',
    'Need a bouquet for an anniversary',
    'Can I order 12 red roses for Saturday?',
  ],
  policies: [
    'Only quote products and prices returned by the catalog tool; never invent prices or stock.',
    'Ask for the delivery address only when the customer chose delivery.',
    'Card messages must be kind and appropriate; decline abusive content politely.',
  ],
  fields: [
    {
      key: 'occasion',
      label: 'Occasion',
      schema: z.string().trim().min(2).max(60),
      required: true,
      ask: 'What is the occasion?',
      priority: 1,
    },
    {
      key: 'product',
      label: 'Flowers / arrangement',
      schema: z.string().trim().min(2).max(100),
      required: true,
      ask: 'Which flowers or arrangement would you like?',
      priority: 2,
    },
    {
      key: 'quantity',
      label: 'Quantity',
      schema: z.coerce.number().int().min(1).max(100),
      required: true,
      ask: 'How many would you like?',
      priority: 2.1,
    },
    {
      key: 'fulfilment',
      label: 'Delivery or pickup',
      schema: z.enum(['delivery', 'pickup']),
      required: true,
      ask: 'Would you like delivery or pickup?',
      priority: 3,
    },
    {
      key: 'deliveryAddress',
      label: 'Delivery address',
      schema: z.string().trim().min(8).max(300),
      required: isDelivery,
      ask: 'What is the delivery address?',
      priority: 3.1,
      sensitive: true,
    },
    {
      key: 'date',
      label: 'Date',
      schema: isoDateSchema,
      check: notInPast,
      required: true,
      ask: 'On which date do you need it?',
      priority: 4,
      group: 'when',
      affectsAvailability: true,
    },
    {
      key: 'timeWindow',
      label: 'Time window',
      schema: z.enum(TIME_WINDOWS),
      required: true,
      ask: 'Morning, afternoon or evening?',
      priority: 4.1,
      group: 'when',
      affectsAvailability: true,
    },
    {
      key: 'customerName',
      label: 'Your name',
      schema: nameSchema,
      required: true,
      ask: 'What is your name?',
      priority: 5,
      group: 'contact',
    },
    {
      key: 'phone',
      label: 'Phone number',
      schema: phoneSchema,
      required: true,
      ask: 'What phone number can we reach you on?',
      priority: 5.1,
      group: 'contact',
      sensitive: true,
    },
    {
      key: 'recipientName',
      label: 'Recipient name',
      schema: nameSchema,
      required: false,
      ask: 'Who is the recipient?',
      priority: 6,
    },
    {
      key: 'colorPreference',
      label: 'Color preference',
      schema: z.string().trim().min(2).max(40),
      required: false,
      ask: 'Any color preference?',
      priority: 7,
    },
    {
      key: 'cardMessage',
      label: 'Card message',
      schema: z.string().trim().min(1).max(200),
      required: false,
      ask: 'Would you like a message on the card?',
      priority: 8,
    },
    {
      key: 'budget',
      label: 'Budget',
      schema: z.coerce.number().positive().max(1_000_000),
      required: false,
      ask: 'Do you have a budget in mind?',
      priority: 9,
    },
  ],
  summarize(s: Slots) {
    const lines = [
      `Flower order for ${s.customerName}`,
      `${s.quantity} x ${s.product} (${s.occasion})`,
      `${s.fulfilment === 'delivery' ? `Delivery to ${s.deliveryAddress}` : 'Pickup at the shop'}`,
      `When: ${s.date}, ${s.timeWindow}`,
    ];
    if (s.cardMessage) lines.push(`Card: "${s.cardMessage}"`);
    return lines.join('\n');
  },
};
