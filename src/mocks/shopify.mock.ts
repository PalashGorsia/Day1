import { BackendError } from "../core/errors.ts";

/**
 * Shaped like Shopify's Storefront/Admin API, including the part that matters:
 * a cart DOES NOT reserve inventory, and nothing reserves a delivery window.
 * There is no reservation endpoint here because there isn't one there.
 */

export type Log = (line: string) => void;

export interface Variant {
  id: string;
  title: string;
  price: string;
  inventory_quantity: number;
}

export interface DeliveryWindow {
  handle: string;
  date: string;
  window: string;
  zone: string;
  courier_capacity: number;
}

export interface Order {
  id: string;
  name: string;
  line_items: { variant_id: string; title: string }[];
  shipping_address: { address1: string };
  delivery_window: string;
  note: string;
}

export class MockShopify {
  private log: Log;
  private variants: Variant[] = [
    { id: "gid://variant/7001", title: "Winter Garden bouquet", price: "48.00", inventory_quantity: 12 },
    { id: "gid://variant/7002", title: "Amber Dusk bouquet", price: "62.00", inventory_quantity: 4 },
    { id: "gid://variant/7003", title: "Single stem — white peony", price: "14.00", inventory_quantity: 40 },
  ];
  private windows: DeliveryWindow[] = [
    { handle: "dw_18_am", date: "2026-12-18", window: "09:00–13:00", zone: "SW1", courier_capacity: 3 },
    { handle: "dw_18_pm", date: "2026-12-18", window: "13:00–17:00", zone: "SW1", courier_capacity: 1 },
    { handle: "dw_18_eve", date: "2026-12-18", window: "17:00–20:00", zone: "SW1", courier_capacity: 2 },
    { handle: "dw_19_am", date: "2026-12-19", window: "09:00–13:00", zone: "SW1", courier_capacity: 5 },
  ];
  private carts = new Map<string, { id: string; lines: string[]; window: string }>();
  orders: Order[] = [];

  /** chaos: a competing customer takes the last courier slot mid-conversation */
  stealOnNextCheckout: string | null = null;

  constructor(log: Log) {
    this.log = log;
  }

  listVariants(): Variant[] {
    this.log(`    [shopify] GET /admin/products/variants -> ${this.variants.length}`);
    return this.variants;
  }

  /** app metafield, not a core Shopify object — and crucially not reservable */
  listDeliveryWindows(date: string, zone: string): DeliveryWindow[] {
    this.log(`    [shopify] GET /apps/delivery/windows?date=${date}&zone=${zone}`);
    return this.windows.filter(
      (w) => w.date >= date && w.zone.toLowerCase() === zone.toLowerCase() && w.courier_capacity > 0,
    );
  }

  createCart(lines: string[], windowHandle: string): { id: string } {
    const id = `gid://cart/${Math.random().toString(36).slice(2, 8)}`;
    this.carts.set(id, { id, lines, window: windowHandle });
    this.log(`    [shopify] POST /carts -> ${id}  (no inventory reserved)`);
    return { id };
  }

  /** The only moment anything is actually checked. 422s are normal here. */
  completeCheckout(
    cartId: string,
    attrs: { address: string; note: string; payment_token: string },
    idempotencyKey: string,
  ): Order {
    const existing = this.orders.find((o) => o.id === `idem:${idempotencyKey}`);
    if (existing) {
      this.log(`    [shopify] POST /checkouts (replayed idempotency key) -> ${existing.name}`);
      return existing;
    }

    const cart = this.carts.get(cartId);
    if (!cart) throw new BackendError(404, "cart not found");
    const w = this.windows.find((x) => x.handle === cart.window)!;

    if (this.stealOnNextCheckout === w.handle) {
      w.courier_capacity -= 1;
      this.stealOnNextCheckout = null;
      this.log(`    [shopify] (another customer just booked ${w.handle})`);
    }

    if (w.courier_capacity <= 0) {
      this.log(`    [shopify] POST /checkouts -> 422 delivery_window_unavailable`);
      throw new BackendError(422, "delivery_window_unavailable");
    }

    const variant = this.variants.find((v) => cart.lines.includes(v.id))!;
    if (variant.inventory_quantity <= 0) {
      this.log(`    [shopify] POST /checkouts -> 422 inventory_unavailable`);
      throw new BackendError(422, "inventory_unavailable");
    }

    w.courier_capacity -= 1;
    variant.inventory_quantity -= 1;
    const order: Order = {
      id: `idem:${idempotencyKey}`,
      name: `#FL${1000 + this.orders.length + 1}`,
      line_items: [{ variant_id: variant.id, title: variant.title }],
      shipping_address: { address1: attrs.address },
      delivery_window: `${w.date} ${w.window}`,
      note: attrs.note,
    };
    this.orders.push(order);
    this.log(`    [shopify] POST /checkouts -> 201 ${order.name}`);
    return order;
  }

  cancelOrder(id: string): void {
    this.log(`    [shopify] POST /orders/${id}/cancel -> 200`);
    this.orders = this.orders.filter((o) => o.id !== id);
  }

  findWindow(handle: string): DeliveryWindow | undefined {
    return this.windows.find((w) => w.handle === handle);
  }
}
