import type {
  Booking,
  BookingBackend,
  Hold,
  Option,
  VerticalConfig,
} from "./contract.ts";
import { HoldExpired, SlotTaken } from "./errors.ts";
import { confirmPayload, constraintsFor, nextMissing, remaining } from "./requirements.ts";
import { validate } from "./validators.ts";
import type { NLU, NLUContext } from "../nlu/types.ts";

export type State = "collecting_search" | "presenting" | "collecting_confirm" | "done";

export interface Trace {
  (line: string): void;
}

/**
 * The shared machine. Identical for every vertical.
 * Transitions are code. Tools are gated by state. The LLM is a subroutine.
 */
export class BookingAgent {
  config: VerticalConfig;
  backend: BookingBackend;
  nlu: NLU;
  trace: Trace;

  state: State = "collecting_search";
  collected: Record<string, string> = {};
  options: Option[] = [];
  heldOptions: Hold[] = [];
  activeHold: Hold | null = null;
  booking: Booking | null = null;
  rescheduling = false;

  constructor(config: VerticalConfig, backend: BookingBackend, nlu: NLU, trace: Trace) {
    this.config = config;
    this.backend = backend;
    this.nlu = nlu;
    this.trace = trace;
  }

  /** Tool gating. `confirm` does not exist until a hold does. */
  availableTools(): string[] {
    switch (this.state) {
      case "collecting_search":
        return ["search_availability"];
      case "presenting":
        return ["search_availability", "hold"];
      case "collecting_confirm":
        return this.activeHold ? ["confirm", "release_hold"] : ["search_availability"];
      case "done":
        return ["modify", "cancel"];
    }
  }

  snapshot() {
    return {
      state: this.state,
      tools: this.availableTools(),
      collected: { ...this.collected },
      options: this.options.map((o) => ({ id: o.id, label: o.label })),
      hold: this.activeHold
        ? {
            id: this.activeHold.id,
            optionId: this.activeHold.optionId,
            synthesized: this.activeHold.synthesized,
            expiresInMs: Math.max(0, this.activeHold.expiresAt - Date.now()),
          }
        : null,
      heldCount: this.heldOptions.length,
      booking: this.booking,
      rescheduling: this.rescheduling,
      slots: this.config.slots.map((s) => ({
        name: s.name,
        phase: s.phase,
        filled: s.name in this.collected,
      })),
    };
  }

  private ctx(): NLUContext {
    return { config: this.config, collected: this.collected, options: this.options };
  }

  private idempotencyKey(): string {
    const who = this.config.slots
      .filter((s) => s.phase === "confirm")
      .map((s) => this.collected[s.name] ?? "")
      .join("|");
    return `${this.config.id}:${this.activeHold?.optionId ?? "none"}:${who}`
      .replace(/\s+/g, "")
      .slice(0, 80);
  }

  async start(): Promise<string[]> {
    const out = [await this.nlu.render({ kind: "greeting" }, this.ctx())];
    const next = nextMissing(this.config, "search", this.collected);
    if (next) out.push(await this.nlu.render({ kind: "ask", slot: next }, this.ctx()));
    return out;
  }

  async handle(utterance: string): Promise<string[]> {
    switch (this.state) {
      case "collecting_search":
        return this.onCollect("search", utterance);
      case "presenting":
        return this.onChoose(utterance);
      case "collecting_confirm":
        return this.onCollect("confirm", utterance);
      case "done":
        return this.onPostBooking(utterance);
    }
  }

  /* ---------- collecting ---------- */

  private async onCollect(
    phase: "search" | "confirm",
    utterance: string,
  ): Promise<string[]> {
    const expecting = remaining(this.config, phase, this.collected);
    const updates = await this.nlu.extract(utterance, expecting, this.ctx());
    const out: string[] = [];

    for (const [name, value] of Object.entries(updates)) {
      const slot = this.config.slots.find((s) => s.name === name);
      if (!slot) continue;
      const verdict = validate(slot.validate, value);
      if (verdict.ok) {
        this.collected[name] = value;
      } else {
        out.push(
          await this.nlu.render({ kind: "invalid", slot, why: verdict.why }, this.ctx()),
        );
        return out; // stop on first rejection; do not advance
      }
    }

    const next = nextMissing(this.config, phase, this.collected);
    if (next) {
      out.push(await this.nlu.render({ kind: "ask", slot: next }, this.ctx()));
      return out;
    }

    return phase === "search"
      ? [...out, ...(await this.doSearch())]
      : [...out, ...(await this.doConfirm())];
  }

  /* ---------- search ---------- */

  private async doSearch(): Promise<string[]> {
    const constraints = constraintsFor(this.config, this.collected);
    this.trace(`→ search_availability(${JSON.stringify(constraints)})`);
    this.options = await this.backend.searchAvailability(constraints);
    this.trace(`← ${this.options.length} options`);

    if (this.options.length === 0) {
      // Nothing open. Drop the narrowest search slot and re-ask rather than
      // presenting an empty list and looping.
      const searchSlots = this.config.slots.filter((s) => s.phase === "search");
      const last = searchSlots[searchSlots.length - 1];
      delete this.collected[last.name];
      this.state = "collecting_search";
      return [
        await this.nlu.render({ kind: "noAvailability" }, this.ctx()),
        await this.nlu.render({ kind: "ask", slot: last }, this.ctx()),
      ];
    }

    // INVARIANT: never name a slot we have not secured — where the backend lets us.
    this.heldOptions = [];
    if (this.config.holdOnPresent) {
      for (const o of this.options) {
        this.trace(`→ hold(${o.id}, ttl=${this.config.holdTtlSeconds}s)`);
        const h = await this.backend.hold(o, this.config.holdTtlSeconds);
        this.heldOptions.push(h);
        this.trace(`← hold ${h.id} (native)`);
      }
    } else {
      this.trace(`   [backend has no reservation primitive — options shown unheld]`);
    }

    this.state = "presenting";
    return [await this.nlu.render({ kind: "options", options: this.options }, this.ctx())];
  }

  /* ---------- choosing ---------- */

  private async onChoose(utterance: string): Promise<string[]> {
    const id = await this.nlu.chooseOption(utterance, this.options);
    if (!id) {
      return [
        await this.nlu.render({ kind: "options", options: this.options }, this.ctx()),
      ];
    }
    const option = this.options.find((o) => o.id === id)!;
    const out: string[] = [];

    if (this.config.holdOnPresent) {
      this.activeHold = this.heldOptions.find((h) => h.optionId === id) ?? null;
      for (const h of this.heldOptions) {
        if (h.optionId !== id) {
          this.trace(`→ release_hold(${h.id})`);
          await this.backend.releaseHold(h.id);
        }
      }
      this.heldOptions = this.activeHold ? [this.activeHold] : [];
    } else if (!this.rescheduling) {
      try {
        this.trace(`→ hold(${option.id}, ttl=${this.config.holdTtlSeconds}s)`);
        this.activeHold = await this.backend.hold(option, this.config.holdTtlSeconds);
        this.trace(`← hold ${this.activeHold.id} (SYNTHESIZED — optimistic, not binding)`);
      } catch (e) {
        if (e instanceof SlotTaken) return this.recover();
        throw e;
      }
    }

    // Rescheduling goes through `modify`, not a second `confirm`.
    if (this.rescheduling && this.booking) {
      this.trace(`→ modify(${this.booking.id}, {optionId: ${option.id}})`);
      this.booking = await this.backend.modify(this.booking.id, { optionId: option.id });
      this.trace(`← moved to ${this.booking.details.when ?? option.label}`);
      if (this.activeHold) await this.backend.releaseHold(this.activeHold.id);
      this.activeHold = null;
      this.rescheduling = false;
      this.state = "done";
      return [
        await this.nlu.render({ kind: "confirmed", booking: this.booking }, this.ctx()),
      ];
    }

    this.state = "collecting_confirm";

    const next = nextMissing(this.config, "confirm", this.collected);
    if (next) {
      // Only announce the hold when the person has to wait inside it.
      out.push(
        await this.nlu.render(
          { kind: "held", option, ttlSeconds: this.config.holdTtlSeconds },
          this.ctx(),
        ),
      );
      out.push(await this.nlu.render({ kind: "ask", slot: next }, this.ctx()));
      return out;
    }
    return [...out, ...(await this.doConfirm())];
  }

  /* ---------- confirming ---------- */

  private async doConfirm(): Promise<string[]> {
    if (!this.activeHold) throw new Error("invariant: confirm without a hold");

    const payload = confirmPayload(this.config, this.collected);
    const key = this.idempotencyKey();
    this.trace(`→ confirm(hold=${this.activeHold.id}, idem=${key})`);

    try {
      this.booking = await this.backend.confirm(this.activeHold.id, payload, key);
      this.trace(`← booking ${this.booking.reference}`);
      this.state = "done";
      return [
        await this.nlu.render({ kind: "confirmed", booking: this.booking }, this.ctx()),
      ];
    } catch (e) {
      if (e instanceof SlotTaken || e instanceof HoldExpired) {
        this.trace(`← ${e.name}: ${e.message}`);
        return this.recover();
      }
      throw e;
    }
  }

  /** The synthesized-hold failure path. Bounded, scripted, not improvised. */
  private async recover(): Promise<string[]> {
    this.activeHold = null;
    this.heldOptions = [];
    this.state = "collecting_search";
    const msg = await this.nlu.render({ kind: "slotLost" }, this.ctx());
    return [msg, ...(await this.doSearch())];
  }

  /* ---------- after booking ---------- */

  private async onPostBooking(utterance: string): Promise<string[]> {
    if (/cancel/i.test(utterance)) {
      this.trace(`→ cancel(${this.booking!.id})`);
      await this.backend.cancel(this.booking!.id, "user requested");
      this.trace(`← cancelled`);
      return ["That's cancelled. Nothing further will be charged."];
    }

    if (/reschedul|move|change|another time/i.test(utterance)) {
      const verdict = this.canModify();
      if (!verdict.allowed) {
        return [await this.nlu.render({ kind: "denied", reason: verdict.reason }, this.ctx())];
      }
      this.trace(`   policy hook: canModify -> allowed`);
      this.rescheduling = true;
      for (const s of this.config.slots) {
        if (s.phase === "search" && s.name.includes("date")) delete this.collected[s.name];
      }
      const next = nextMissing(this.config, "search", this.collected);
      this.state = "collecting_search";
      return next
        ? [await this.nlu.render({ kind: "ask", slot: next }, this.ctx())]
        : await this.doSearch();
    }

    return ["You're all booked. I can reschedule or cancel if you need."];
  }

  /**
   * The escape hatch. `modify` is the verb that does not generalise, so the
   * vertical supplies the policy rather than the core pretending to own it.
   */
  private canModify(): { allowed: true } | { allowed: false; reason: string } {
    const hours = this.config.policy.modifyWindowHours;
    if (hours === 0) return { allowed: true };
    const start = this.booking?.details.startsAt as string | undefined;
    if (!start) return { allowed: true };
    const diff = (new Date(start).getTime() - Date.now()) / 36e5;
    return diff >= hours
      ? { allowed: true }
      : {
          allowed: false,
          reason: `That appointment is inside our ${hours}-hour change window, so I can't move it here — please call the clinic.`,
        };
  }
}
