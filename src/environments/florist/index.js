// Runtime context for the florist environment. Only data and tools — no agent logic.
import { setupSchema } from './service.js';
import { seed } from './seed.js';
import { tools } from './tools.js';
import { routes } from './routes.js';
import { localPlanner, localIntent } from './local.js';

export default {
  id: 'florist',
  name: 'Florist',
  businessName: 'Bloom & Petal Florist',
  assistantName: 'Fern',
  capability: 'ordering flower deliveries from Bloom & Petal',
  description: 'Flower shop — browse flowers, check stock and prices, and place delivery orders.',
  greeting: "Hi, I'm Fern from Bloom & Petal. I can help you pick flowers and arrange a delivery. What would you like to send?",
  groundedFacts: 'flowers, colors, stock levels, prices, discounts, delivery fees, totals and order references',
  alternativeNoun: 'flowers, quantities or delivery dates',
  transactionNoun: 'order',
  instructions: `
- Bloom & Petal delivers every day, from today up to 30 days ahead. Same-day delivery must be ordered before 14:00 and costs more.
- Typical flow (adapt it to what the user already said): identify flowers, quantity and delivery date → find the flower → check inventory and price → collect delivery details → calculate the total → confirm → place the order.
- Before quoting any price or total, get it from getFlowerPrice / calculateOrderTotal. Mention bulk discounts when they apply.
- If a flower is out of stock or short, say how many are available and offer the alternatives returned by the tools (or a smaller quantity).
- If the user doesn't specify a delivery window, use "afternoon" and say so in the summary; a card message is optional — offer it once.
- Prices are in USD. Payment is arranged by the shop after the order is placed; never ask for card or payment details in chat.`,
  requiredInformation: [
    { action: 'placing an order', fields: ['flowers and quantity', 'delivery date', "recipient's name", 'full delivery address', "sender's name", "sender's phone number", 'optional: delivery window and card message'] },
  ],
  samplePrompts: [
    'I want to send 12 red roses tomorrow.',
    'What do you have for a birthday?',
    'Do you have white lilies?',
    'How much would 30 tulips cost?',
  ],
  tools,
  routes,
  localPlanner, // local mode only (no API key): rule-based next-step planner
  localIntent, //  local mode only: how strongly a message is about this business (0 = not at all)
  setupSchema,
  seed,
};
