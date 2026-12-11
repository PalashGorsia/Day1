import type { Booking, BookingBackend, Changes, Constraints, Hold, Option } from "../core/contract.ts";
import { BackendError, HoldExpired, SlotTaken } from "../core/errors.ts";
import type { MockShopify } from "../mocks/shopify.mock.ts";

/**
 * The interesting adapter.
 *
 * Shopify has no reservation primitive, so `hold` is SYNTHESIZED: an optimistic
 * local reservation that is not binding on the backend. The contract is honoured,
 * but the guarantee is weaker — and the config says so via holdOnPresent: false,
 * so the machine knows not to promise availability it cannot secure.
 */
export class ShopifyAdapter implements BookingBackend {
  readonly name = "Shopify (no native hold)";
  private api: MockShopify;
  private local = new Map<string, { optionId: string; expiresAt: number }>();
  private seq = 0;

  constructor(api: MockShopify) {
    this.api = api;
  }

  private zoneOf(address: string): string {
    const m = address.match(/\b([a-z]{1,2}\d{1,2})/i);
    return m ? m[1] : "";
  }

  async searchAvailability(c: Constraints): Promise<Option[]> {
    const zone = this.zoneOf(c.recipient_address ?? "");
    const windows = this.api.listDeliveryWindows(c.delivery_date ?? "", zone);
    return windows.map((w) => {
      const hour = Number(w.window.slice(0, 2));
      const period = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
      return {
        id: w.handle,
        label: `${w.date} ${period}, ${w.window} \u2014 ${w.courier_capacity} courier slot${w.courier_capacity === 1 ? "" : "s"} left`,
        meta: { date: w.date, window: w.window, period },
      };
    });
  }

  async hold(option: Option, ttlSeconds: number): Promise<Hold> {
    const w = this.api.findWindow(option.id);
    if (!w || w.courier_capacity <= 0) throw new SlotTaken();
    const id = `local_hold_${++this.seq}`;
    this.local.set(id, { optionId: option.id, expiresAt: Date.now() + ttlSeconds * 1000 });
    return { id, optionId: option.id, expiresAt: Date.now() + ttlSeconds * 1000, synthesized: true };
  }

  async releaseHold(holdId: string): Promise<void> {
    this.local.delete(holdId);
  }

  async confirm(
    holdId: string,
    payload: Record<string, string>,
    idempotencyKey: string,
  ): Promise<Booking> {
    const h = this.local.get(holdId);
    if (!h) throw new HoldExpired("no such hold");
    if (h.expiresAt <= Date.now()) throw new HoldExpired();

    const variant =
      this.api.listVariants().find((v) =>
        payload.bouquet
          .toLowerCase()
          .split(/\s+/)
          .some((w) => w.length > 3 && v.title.toLowerCase().includes(w)),
      ) ?? this.api.listVariants()[0];

    const cart = this.api.createCart([variant.id], h.optionId);

    try {
      const order = this.api.completeCheckout(
        cart.id,
        {
          address: payload.recipient_address,
          note: payload.card_message,
          payment_token: payload.payment_token,
        },
        idempotencyKey,
      );
      this.local.delete(holdId);
      return {
        id: order.id,
        reference: order.name,
        details: {
          item: order.line_items[0].title,
          delivery: order.delivery_window,
          address: order.shipping_address.address1,
        },
      };
    } catch (e) {
      // This is the compensating path the synthesized hold makes necessary.
      if (e instanceof BackendError && e.status === 422) {
        this.local.delete(holdId);
        throw new SlotTaken(e.message);
      }
      throw e;
    }
  }

  async modify(bookingId: string, changes: Changes): Promise<Booking> {
    throw new Error(
      `Shopify adapter: modify not supported (orders are cancel + rebook). bookingId=${bookingId} changes=${JSON.stringify(changes)}`,
    );
  }

  async cancel(bookingId: string): Promise<void> {
    this.api.cancelOrder(bookingId);
  }
}
