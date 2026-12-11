import { tool } from '@openai/agents';
import { z } from 'zod';
import type { FloristContext } from '../context.js';
import { dollars } from '../domain/types.js';
import { ctxOf } from './util.js';

export const getCustomerProfileTool = tool<any, FloristContext>({
  name: 'get_customer_profile',
  description:
    "Identify the customer by phone or email and load their profile: pets at home, allergies, preferences and bookings. " +
    'Required before booking. If not found, offer to register them.',
  parameters: z.object({ phoneOrEmail: z.string() }),
  execute: async ({ phoneOrEmail }, rc) => {
    const ctx = ctxOf(rc);
    const c = ctx.repo.customerByContact(phoneOrEmail);
    if (!c) return { found: false, message: 'No customer with that phone or email. Ask for their name to register them.' };
    ctx.customer = c;
    return {
      found: true,
      name: c.name,
      petsAtHome: c.pets,
      allergies: c.allergies,
      preferences: c.preferences,
      bookings: ctx.repo.bookingsForCustomer(c.id).map((b) => ({
        id: b.id,
        occasion: b.occasion,
        status: b.status,
        delivery: b.order.deliveryDateTime,
        total: dollars(b.totalCents),
      })),
    };
  },
});

export const registerCustomerTool = tool<any, FloristContext>({
  name: 'register_customer',
  description: 'Create a profile for a new customer (only after get_customer_profile found nobody).',
  parameters: z.object({ name: z.string().min(1), phone: z.string().min(3), email: z.string().nullable() }),
  execute: async ({ name, phone, email }, rc) => {
    const ctx = ctxOf(rc);
    const existing = ctx.repo.customerByContact(phone) ?? (email ? ctx.repo.customerByContact(email) : null);
    if (existing) {
      ctx.customer = existing;
      return `Already registered as ${existing.name}; profile loaded.`;
    }
    ctx.customer = ctx.repo.createCustomer(name, phone.trim(), email?.trim().toLowerCase() ?? null);
    return `Registered ${name}.`;
  },
});

export const updateSafetyProfileTool = tool<any, FloristContext>({
  name: 'update_safety_profile',
  description:
    "Record pets and allergies in the recipient's home when the customer mentions them (e.g. 'she has two cats', 'he gets hay fever'). " +
    'The booking rules then automatically block toxic flowers and flag pollen. Pass the full lists, not just the new entries.',
  parameters: z.object({
    pets: z.array(z.enum(['cat', 'dog'])).describe('Pets in the recipient home'),
    allergies: z.array(z.enum(['pollen', 'strong_scent'])),
  }),
  execute: async ({ pets, allergies }, rc) => {
    const ctx = ctxOf(rc);
    if (!ctx.customer) return 'Identify the customer first (get_customer_profile or register_customer).';
    ctx.repo.updateCustomerNotes(ctx.customer.id, pets, allergies);
    ctx.customer = { ...ctx.customer, pets, allergies };
    return `Saved: pets ${pets.join(', ') || 'none'}; allergies ${allergies.join(', ') || 'none'}.`;
  },
});
