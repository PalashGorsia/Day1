// Local-mode planner for the florist (used when no LLM API key is configured).
// Supports one flower type per order. All prices, stock and totals come from tool results.
import { ensure } from '../../core/llm/local.js';
import {
  extractDate, extractPhone, extractNameAfter, parseNumberWord, isAffirmative, isNegative, isGreeting, money, listJoin, scoreIntent,
} from '../../core/nlu.js';

const COLORS = ['red', 'white', 'pink', 'yellow', 'purple', 'orange', 'blue', 'mixed'];
const CATEGORIES = [
  ['rose', /\broses?\b/i], ['lily', /\bl(?:ily|ilies)\b/i], ['tulip', /\btulips?\b/i], ['sunflower', /\bsunflowers?\b/i],
  ['orchid', /\borchids?\b/i], ['carnation', /\bcarnations?\b/i], ['daisy', /\b(?:daisy|daisies|gerberas?)\b/i], ['peony', /\bpeon(?:y|ies)\b/i],
];
const PLURAL = { rose: 'roses', lily: 'lilies', tulip: 'tulips', sunflower: 'sunflowers', orchid: 'orchids', carnation: 'carnations', daisy: 'daisies', peony: 'peonies' };
const OCCASIONS = ['birthday', 'anniversary', 'wedding', 'sympathy', 'valentine', 'get well', 'thank you', 'mothers day', 'romance', 'friendship', 'housewarming', 'celebration'];
const FLOWER_WORDS = '(?:roses?|lily|lilies|tulips?|sunflowers?|orchids?|carnations?|daisy|daisies|gerberas?|peon(?:y|ies)|stems?|flowers?|pots?)';

const INTENT_PATTERNS = [
  [/\b(flowers?|florist|bouquets?|blooms?|floral|arrangements?|stems?)\b/i, 1],
  ...CATEGORIES.map(([, re]) => [re, 1]),
  [/\b(birthday|anniversary|wedding|sympathy|funeral|valentine'?s?|mother'?s day|housewarming)\b/i, 1],
  [/\b(send|deliver\w*|delivery|gift)\b/i, 0.5],
];

/** Local-mode intent score for routing in multi-business conversations. */
export function localIntent(text) {
  return scoreIntent(text, INTENT_PATTERNS);
}

const RECIPIENT_CUES =["they'?re for", "it'?s for", 'recipient(?:\\s+is)?', 'send (?:them|it) to', 'deliver(?:ed)? (?:them |it )?to', 'to', 'for'];
const SENDER_CUES = ['my name is', "i'?m", 'i am', 'this is', 'sender(?:\\s+is)?', 'from'];

function understand(ctx) {
  const s = { category: null, color: null, quantity: null, occasion: null, browse: false, date: null, window: null, recipient: null, address: null, sender: null, phone: null, card: null };
  ctx.userTexts.forEach((raw, i) => {
    const isOrderText = i > ctx.lastConfirmedTurn; // a new order starts after a confirmed one
    let t = raw;

    // card message first (so "Happy birthday from John" isn't read as names)
    const card = extractCardMessage(t);
    if (card) {
      if (isOrderText) s.card = card.message;
      t = t.replace(card.raw, ' ');
    } else if (/\bno card\b/i.test(t) && isOrderText) s.card = '';

    // street address: starts with a house number
    const addr = t.match(/(?:\b(?:at|address(?:\s+is)?|deliver(?:ed|y)?(?:\s+(?:them|it))?\s+to|to)\s*[:\-]?\s+)(\d+[A-Za-z]?\s+[A-Za-z][^.;\n]*?\d{3,}[A-Za-z0-9 -]*|\d+[A-Za-z]?\s+[A-Za-z][^.;\n]{8,}?)(?=\s*(?:[.;\n]|$|,\s*(?:I'?m|I am|my|card|phone|from)\b))/i);
    if (addr && !/^\d{1,2}(:\d{2})?\s*(am|pm)\b/i.test(addr[1])) {
      if (isOrderText) s.address = addr[1].trim();
      t = t.replace(addr[0], ' ');
    }

    const phone = extractPhone(t);
    if (phone) {
      s.phone = phone;
      t = t.replace(phone, ' ');
    }
    const sender = extractNameAfter(t, SENDER_CUES);
    if (sender) s.sender = sender;
    if (!isOrderText) return;

    const recipient = extractNameAfter(t.replace(/\b(?:I'?m|I am|my name is|from)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*/g, ' '), RECIPIENT_CUES);
    if (recipient) s.recipient = recipient;

    const date = extractDate(t, ctx.today);
    if (date) s.date = date;
    const win = t.match(/\b(morning|afternoon|evening)\b/i)?.[1];
    if (win) s.window = win.toLowerCase();

    const cat = CATEGORIES.find(([, re]) => re.test(t));
    if (cat) {
      s.category = cat[0];
      s.color = COLORS.find((c) => new RegExp(`\\b${c}\\b[^.,;]{0,12}${cat[1].source.replace(/\\b/g, '')}`, 'i').test(t)) ?? null;
    } else {
      const color = COLORS.find((c) => new RegExp(`\\b${c}\\b`, 'i').test(t));
      if (color && /\b(one|ones|instead|color|colour)\b/i.test(t)) s.color = color;
    }
    const occasion = OCCASIONS.find((o) => t.toLowerCase().replace(/'/g, '').includes(o));
    if (occasion) s.occasion = occasion;
    if (/\b(what|which)\b.*\b(have|got|sell|available|options?)\b|\b(catalog(?:ue)?|menu|options)\b/i.test(t)) s.browse = true;

    const qty = t.match(new RegExp(`\\b(\\d{1,4})\\s+(?:[a-z]+\\s+){0,2}${FLOWER_WORDS}\\b`, 'i'))
      || t.match(new RegExp(`\\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty)\\s+(?:[a-z]+\\s+){0,2}${FLOWER_WORDS}\\b`, 'i'));
    const dozen = t.match(/\b(?:(a|one|two|three|four|half a)\s+)?dozen\b/i);
    if (qty) s.quantity = Number(qty[1]) || parseNumberWord(qty[1]);
    else if (dozen) s.quantity = dozen[1]?.toLowerCase() === 'half a' ? 6 : 12 * ((parseNumberWord(dozen[1] || 'one') || 1));
    else {
      const bare = t.match(/^\s*(?:make it\s+|just\s+|only\s+)?(\d{1,3})(?:\s+(?:please|then|of them))?\s*[.!]?\s*$/i) || t.match(/\bmake it\s+(\d{1,3})\b/i);
      if (bare) s.quantity = Number(bare[1]);
    }
  });
  return s;
}

/** 'Card: Happy anniversary! ...' or 'card saying "Love you"' → { message, raw }. */
function extractCardMessage(text) {
  const cue = text.match(/\bcard(?:\s+message)?(?:\s*[:\-]|\s+(?:should\s+)?(?:says?|reads?|saying|that says|reading))\s*/i);
  if (!cue) return null;
  const start = cue.index + cue[0].length;
  const rest = text.slice(start);
  let end;
  const quoted = rest.match(/^["“']([^"”']*)["”']/);
  if (quoted) return { message: quoted[1].trim(), raw: text.slice(cue.index, start + quoted[0].length) };
  const stop = rest.search(/[.!?](?=\s|$)|\n/);
  end = stop === -1 ? rest.length : stop + (rest[stop] === '\n' ? 0 : 1);
  const message = rest.slice(0, end).trim();
  return message ? { message, raw: text.slice(cue.index, start + end) } : null;
}

const pluralName = (name) => (/y$/i.test(name) ? `${name.slice(0, -1)}ies` : `${name}s`);
const unitWord = (f, n) => (f.unit === 'pot' ? (n === 1 ? 'pot' : 'pots') : n === 1 ? 'stem' : 'stems');

export function localPlanner(ctx) {
  const last = ctx.lastUserText;
  const s = understand(ctx);

  // 1) Result of an order attempt in this turn.
  const order = ctx.inTurn('placeOrder');
  if (order) return { text: describeOrder(order) };

  // 2) Waiting for confirmation.
  if (ctx.pending?.name === 'placeOrder') {
    if (isAffirmative(last)) return { toolCalls: [{ name: 'placeOrder', input: ctx.pending.input }] };
    if (isNegative(last) && !extractDate(last, ctx.today) && !/\d/.test(last)) {
      return { text: "No problem — nothing has been ordered. What would you like to change (flowers, quantity, date or delivery details)?" };
    }
  }

  // 3) No flower chosen yet: browse.
  if (!s.category) {
    const help = "Tell me what you'd like to send, how many and when — e.g. \"12 red roses tomorrow\" — or ask what we have for an occasion.";
    if (isGreeting(last)) return { text: `Hello! I'm Fern from Bloom & Petal. ${help}` };
    const floristIntent = s.occasion || s.browse || /\b(flowers?|bouquets?|blooms?|send|deliver\w*|gift|arrangement|stems?|plants?|order)\b/i.test(last);
    if (!floristIntent) {
      return { text: `Sorry, I can only help with flowers and deliveries at Bloom & Petal — I can't help with that. ${help}` };
    }
    const input = s.occasion ? { occasion: s.occasion, inStockOnly: true } : { inStockOnly: true };
    const need = ensure(ctx, { name: 'searchFlowers', input });
    if (need) return need;
    const found = ctx.find('searchFlowers', input).data;
    const list = (found.flowers.length ? found.flowers : found.inStockCatalogue || []).map((f) => `- ${f.name} (${f.color}, per ${f.unit})`);
    return { text: `${s.occasion ? `For a ${s.occasion}, we have:` : 'Here is what we have in stock:'}\n${list.join('\n')}\n\nWhich would you like, how many, and for which delivery date?` };
  }

  // 4) Find the flower.
  const query = [s.color, PLURAL[s.category]].filter(Boolean).join(' ');
  const searchIn = { query };
  let need = ensure(ctx, { name: 'searchFlowers', input: searchIn });
  if (need) return need;
  const found = ctx.find('searchFlowers', searchIn).data;
  const matches = (found.flowers || []).filter((f) => f.category === s.category && (!s.color || f.color === s.color));
  if (!matches.length) {
    const similar = (found.flowers?.length ? found.flowers : found.inStockCatalogue || []).filter((f) => f.inStock).slice(0, 6);
    return { text: `Sorry, we don't carry ${query}. ${similar.length ? `Similar flowers in stock: ${listJoin(similar.map((f) => f.name))}. Would one of these work?` : ''}`.trim() };
  }
  if (matches.length > 1) {
    const qty = s.quantity || 1;
    const lookups = matches.map((f) => ({ name: 'getFlowerPrice', input: { flowerId: f.flowerId, quantity: qty } }));
    need = ensure(ctx, ...lookups);
    if (need) return need;
    const lines = matches.map((f) => {
      const p = ctx.find('getFlowerPrice', { flowerId: f.flowerId, quantity: qty }).data;
      return `- **${f.name}** — ${money(p.unitPrice)} per ${f.unit}${qty > 1 ? `, ${qty} for ${money(p.lineTotal)}${p.bulkDiscount ? ` (incl. ${Math.round(p.bulkDiscountRate * 100)}% bulk discount)` : ''}` : ''}${f.inStock ? '' : ' — out of stock'}`;
    });
    return { text: `We have these ${PLURAL[s.category]}:\n${lines.join('\n')}\n\nWhich colour would you like${s.quantity ? '' : ', and how many'}?` };
  }
  const flower = matches[0];

  // 5) Stock and price.
  if (!s.quantity) {
    need = ensure(ctx, { name: 'checkInventory', input: { flowerId: flower.flowerId } }, { name: 'getFlowerPrice', input: { flowerId: flower.flowerId } });
    if (need) return need;
    const inv = ctx.find('checkInventory', { flowerId: flower.flowerId }).data;
    const price = ctx.find('getFlowerPrice', { flowerId: flower.flowerId }).data;
    if (!inv.sufficient) return { text: outOfStock(flower, inv) };
    return { text: `${pluralName(flower.name)} are ${money(price.unitPrice)} per ${flower.unit} and we have ${inv.available} available (${price.bulkDiscountTiers.join('; ')}). How many would you like${s.date ? '' : ', and for which delivery date'}?` };
  }
  const invIn = { flowerId: flower.flowerId, quantity: s.quantity };
  need = ensure(ctx, { name: 'checkInventory', input: invIn }, { name: 'getFlowerPrice', input: invIn });
  if (need) return need;
  const inv = ctx.find('checkInventory', invIn);
  const price = ctx.find('getFlowerPrice', invIn);
  if (!inv.ok) return { text: inv.data.error.message };
  if (!price.ok) return { text: price.data.error.message };
  if (!inv.data.sufficient) return { text: outOfStock(flower, inv.data, s.quantity) };
  const p = price.data;
  const priceLine = `${s.quantity} ${flower.name.toLowerCase()} ${unitWord(flower, s.quantity)} come to ${money(p.lineTotal)}${p.bulkDiscount ? ` after a ${Math.round(p.bulkDiscountRate * 100)}% bulk discount (${money(p.lineSubtotal)} before discount)` : ` (${money(p.unitPrice)} each)`}`;

  const missingDetails = [
    !s.recipient && "the recipient's name",
    !s.address && 'the full delivery address',
    !s.sender && 'your name',
    !s.phone && 'your phone number',
  ].filter(Boolean);
  if (!s.date) {
    return { text: `Good news — they're in stock. ${priceLine}. Which delivery date would you like?${missingDetails.length ? ` I'll also need ${listJoin(missingDetails)}.` : ''}` };
  }

  // 6) Total for the date (fresh every turn).
  const items = [{ flowerId: flower.flowerId, quantity: s.quantity }];
  const totalIn = { items, deliveryDate: s.date, ...(s.window ? { deliveryWindow: s.window } : {}) };
  const total = ctx.inTurn('calculateOrderTotal');
  if (!total) return { toolCalls: [{ name: 'calculateOrderTotal', input: totalIn }] };
  if (!total.ok) {
    const alts = total.data.error.details?.items?.[0]?.alternatives;
    return { text: `${total.data.error.message}${alts?.length ? ` Alternatives: ${listJoin(alts.map((a) => `${a.name} (${a.available} available)`))}.` : ''}` };
  }
  const t = total.data;
  if (missingDetails.length) {
    return { text: `${priceLine}. Delivered on ${t.deliveryWeekday} ${t.deliveryDate}, the total is **${money(t.total)}** (delivery ${t.deliveryFee ? money(t.deliveryFee) : 'free'}, tax ${money(t.tax)}).\n\nTo place the order I need ${listJoin(missingDetails)}. Optionally, a card message and a delivery window (morning, afternoon or evening).` };
  }

  // 7) Preview the order (the orchestrator requires the user to confirm).
  return {
    toolCalls: [{
      name: 'placeOrder',
      input: {
        items,
        deliveryDate: s.date,
        ...(s.window ? { deliveryWindow: s.window } : {}),
        recipientName: s.recipient,
        deliveryAddress: s.address,
        customerName: s.sender,
        customerPhone: s.phone,
        ...(s.card ? { cardMessage: s.card } : {}),
      },
    }],
  };
}

function outOfStock(flower, inv, qty) {
  const alts = inv.alternatives || [];
  const head = inv.available === 0 ? `Sorry, ${pluralName(flower.name)} are out of stock.` : `We only have ${inv.available} ${flower.name.toLowerCase()} ${unitWord(flower, inv.available)}${qty ? `, not ${qty}` : ''}.`;
  return `${head}${alts.length ? ` Alternatives with enough stock:\n${alts.map((a) => `- ${a.name} — ${money(a.unitPrice)} each, ${a.available} available`).join('\n')}\n\nWould you like one of these${inv.available ? ` or ${inv.available} ${pluralName(flower.name).toLowerCase()}` : ''}?` : ''}`;
}

function describeOrder(call) {
  const d = call.data;
  if (!call.ok) return `${d.error.message}`;
  if (d.status === 'awaiting_confirmation') {
    const x = d.summary;
    const lines = x.items.map((i) => `- ${i.quantity} × ${i.name} — ${money(i.lineTotal)}${i.discount ? ` (bulk discount −${money(i.discount)})` : ''}`);
    return `Please confirm your order:\n${lines.join('\n')}\n- Delivery: ${x.deliveryWeekday} ${x.deliveryDate}, ${x.deliveryWindow} to **${x.recipientName}**, ${x.deliveryAddress}\n- From: ${x.customerName} (${x.customerPhone})${x.cardMessage ? `\n- Card: "${x.cardMessage}"` : ''}\n- Delivery fee ${x.deliveryFee ? money(x.deliveryFee) : 'free'}, tax ${money(x.tax)}\n- **Total: ${money(x.total)}**\n\nShall I place the order? (yes / no)`;
  }
  if (d.status === 'confirmed') {
    return `🌹 Order placed! Reference **${d.reference}** — ${d.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')} to ${d.recipientName} on ${d.deliveryWeekday} ${d.deliveryDate}. Total ${money(d.total)}. Anything else?`;
  }
  return 'Something unexpected happened with the order. Please try again.';
}
