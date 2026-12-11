// Florist agent tools: thin adapters over the backend service.
import * as svc from './service.js';

const DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Date in YYYY-MM-DD format' };
const ITEMS = {
  type: 'array',
  minItems: 1,
  maxItems: 10,
  description: 'Order lines',
  items: {
    type: 'object',
    properties: {
      flowerId: { type: 'string', description: 'flowerId from searchFlowers' },
      quantity: { type: 'integer', minimum: 1, maximum: 200, description: 'Number of stems/pots' },
    },
    required: ['flowerId', 'quantity'],
    additionalProperties: false,
  },
};
const WINDOW = { type: 'string', enum: ['morning', 'afternoon', 'evening'], description: 'Delivery window: morning (09-12), afternoon (12-17), evening (17-20)' };

export const tools = [
  {
    name: 'searchFlowers',
    description:
      'Search the flower catalogue by free text (e.g. "red roses", "something for a birthday") and/or filters for color, category (rose, lily, tulip, ...) or occasion. ' +
      'Returns flowerId, name, color, category, unit and whether it is in stock. Does NOT return prices or exact stock — use getFlowerPrice and checkInventory for those. ' +
      'If nothing matches, returns the in-stock catalogue to suggest from.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Free-text search, e.g. "red roses"' },
        color: { type: 'string', description: 'Color filter, e.g. "red"' },
        category: { type: 'string', description: 'Flower type, e.g. "rose", "lily", "tulip"' },
        occasion: { type: 'string', description: 'Occasion, e.g. "birthday", "sympathy", "anniversary"' },
        inStockOnly: { type: 'boolean', description: 'Only return flowers currently in stock' },
      },
      additionalProperties: false,
    },
    execute: (args, ctx) => svc.searchFlowers(ctx.db, args),
  },
  {
    name: 'checkInventory',
    description:
      'Check live stock for one flower, optionally against a requested quantity and delivery date. Returns available units and whether the request can be fulfilled; ' +
      'if not, returns alternatives of the same color or type that have enough stock.',
    inputSchema: {
      type: 'object',
      properties: {
        flowerId: { type: 'string', description: 'flowerId from searchFlowers' },
        quantity: { type: 'integer', minimum: 1, maximum: 200, description: 'Requested quantity' },
        deliveryDate: { ...DATE, description: 'Optional delivery date (YYYY-MM-DD) to validate' },
      },
      required: ['flowerId'],
      additionalProperties: false,
    },
    execute: (args, ctx) => svc.checkInventory(ctx.db, ctx.clock, args),
  },
  {
    name: 'getFlowerPrice',
    description: 'Get the unit price of a flower and the price for a quantity, including any bulk discount (5% for 12+, 10% for 24+ of the same flower). Prices in USD.',
    inputSchema: {
      type: 'object',
      properties: {
        flowerId: { type: 'string', description: 'flowerId from searchFlowers' },
        quantity: { type: 'integer', minimum: 1, maximum: 200, description: 'Quantity to price (default 1)' },
      },
      required: ['flowerId'],
      additionalProperties: false,
    },
    execute: (args, ctx) => svc.getFlowerPrice(ctx.db, args),
  },
  {
    name: 'calculateOrderTotal',
    description:
      'Calculate the full order total from the database: line prices, bulk discounts, delivery fee (standard $7.99, free over $100; same-day $14.99 if ordered before 14:00) and 8% tax. ' +
      'Also validates stock and the delivery date. Always use this to quote a total — never compute totals yourself.',
    inputSchema: {
      type: 'object',
      properties: {
        items: ITEMS,
        deliveryDate: DATE,
        deliveryWindow: WINDOW,
      },
      required: ['items', 'deliveryDate'],
      additionalProperties: false,
    },
    execute: (args, ctx) => svc.calculateOrderTotal(ctx.db, ctx.clock, args),
  },
  {
    name: 'placeOrder',
    description:
      'Place a flower delivery order. Requires confirmation: the first call validates stock, delivery details and pricing and returns status "awaiting_confirmation" with the full summary and total (nothing is saved). ' +
      'Ask the user to confirm, then call again with identical arguments to place it. Returns status "confirmed" with an order reference on success. ' +
      'Prices are always computed by the system.',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      properties: {
        items: ITEMS,
        deliveryDate: DATE,
        deliveryWindow: WINDOW,
        recipientName: { type: 'string', minLength: 2, maxLength: 100, description: 'Name of the person receiving the flowers' },
        deliveryAddress: { type: 'string', minLength: 10, maxLength: 300, description: 'Full delivery street address including city and postal code' },
        customerName: { type: 'string', minLength: 2, maxLength: 100, description: 'Name of the person ordering (sender)' },
        customerPhone: { type: 'string', minLength: 7, maxLength: 25, description: 'Sender phone number for delivery updates' },
        cardMessage: { type: 'string', maxLength: 250, description: 'Optional message for the gift card' },
      },
      required: ['items', 'deliveryDate', 'recipientName', 'deliveryAddress', 'customerName', 'customerPhone'],
      additionalProperties: false,
    },
    preview: (args, ctx) => svc.previewOrderPublic(ctx.db, ctx.clock, args),
    execute: (args, ctx) => svc.placeOrder(ctx.db, ctx.clock, args, { idempotencyKey: ctx.idempotencyKey }),
  },
];
