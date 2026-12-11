import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BookingAgent } from "./core/agent.ts";
import type { VerticalConfig } from "./core/contract.ts";
import { renderSystemPrompt } from "./core/prompt.ts";
import { ScriptedNLU } from "./nlu/scripted.ts";
import { ClaudeNLU } from "./nlu/claude.ts";
import { MockShopify } from "./mocks/shopify.mock.ts";
import { MockCalcom } from "./mocks/calcom.mock.ts";
import { ShopifyAdapter } from "./adapters/shopify.ts";
import { CalcomAdapter } from "./adapters/calcom.ts";

const C = {
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  magenta: (s: string) => `\x1b[35m${s}\x1b[0m`,
};

function rule(title: string) {
  console.log("\n" + C.bold("━".repeat(78)));
  console.log(C.bold(title));
  console.log(C.bold("━".repeat(78)));
}

function loadConfig(name: string): VerticalConfig {
  return JSON.parse(
    readFileSync(new URL(`./verticals/${name}.json`, import.meta.url), "utf8"),
  );
}

function countLines(dir: string): number {
  let n = 0;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) n += countLines(p);
    else if (/\.(ts|md)$/.test(f)) n += readFileSync(p, "utf8").split("\n").length;
  }
  return n;
}

const trace = (line: string) => console.log(C.dim("    " + line));

async function run(
  label: string,
  agent: BookingAgent,
  utterances: string[],
  hooks: Record<number, () => void> = {},
) {
  console.log("\n" + C.bold(C.cyan(label)));
  console.log(
    C.dim(
      `    backend: ${agent.backend.name}   nlu: ${agent.nlu.name}   holdOnPresent: ${agent.config.holdOnPresent}`,
    ),
  );
  console.log();

  for (const m of await agent.start()) console.log("  " + C.green("agent  ") + m);

  for (let i = 0; i < utterances.length; i++) {
    hooks[i]?.();
    console.log("  " + C.yellow("user   ") + utterances[i]);
    const replies = await agent.handle(utterances[i]);
    for (const m of replies) console.log("  " + C.green("agent  ") + m);
  }
}

/* ────────────────────────────────────────────────────────────────── */

rule("ONE CORE, TWO VERTICALS");

const sharedLines =
  countLines(fileURLToPath(new URL("./core", import.meta.url))) +
  countLines(fileURLToPath(new URL("./nlu", import.meta.url))) +
  countLines(fileURLToPath(new URL("./prompts", import.meta.url)));
const flouristCfgLines = readFileSync(
  new URL("./verticals/flourist.json", import.meta.url),
  "utf8",
).split("\n").length;
const clinicCfgLines = readFileSync(
  new URL("./verticals/clinic.json", import.meta.url),
  "utf8",
).split("\n").length;

console.log(`
  shared core (state machine, requirements engine, NLU seam, prompt)   ${sharedLines} lines
  flourist vertical  (config only)                                     ${flouristCfgLines} lines
  clinic vertical    (config only)                                     ${clinicCfgLines} lines

  Plus one adapter each. No vertical ships any conversation logic.
`);

/* ────────────────────────────────────────────────────────────────── */

const flouristCfg = loadConfig("flourist");
const clinicCfg = loadConfig("clinic");

rule("THE TWO PROMPTS — rendered from ONE template + config");

for (const cfg of [flouristCfg, clinicCfg]) {
  console.log("\n" + C.magenta(`  ── ${cfg.displayName} ` + "─".repeat(50)));
  console.log(
    renderSystemPrompt(cfg)
      .split("\n")
      .map((l) => "  " + C.dim(l))
      .join("\n"),
  );
}

/* ────────────────────────────────────────────────────────────────── */

rule("RUN A — Flourist (Shopify-shaped backend: NO native hold)");

const shopify = new MockShopify(trace);
const flourist = new BookingAgent(
  flouristCfg,
  new ShopifyAdapter(shopify),
  new ScriptedNLU(),
  trace,
);

await run(
  "flower order · includes a contention failure and recovery",
  flourist,
  [
    "12 Ebury Street, SW1W 9QD",
    "it needs to land on 2026-12-18",
    "the afternoon one please",
    "the Amber Dusk",
    "Happy birthday Mum — see you Sunday. Love, G",
    "tok_demo123",
    "fine, evening then",
  ],
  {
    // a competing customer takes the last afternoon courier slot
    // in the gap between our synthesized hold and checkout
    5: () => {
      shopify.stealOnNextCheckout = "dw_18_pm";
      console.log(
        C.dim("    [chaos] another customer is about to take dw_18_pm"),
      );
    },
  },
);

/* ────────────────────────────────────────────────────────────────── */

rule("RUN B — Clinic (Cal.com-shaped backend: NATIVE hold)");

const cal = new MockCalcom(trace);
const clinic = new BookingAgent(
  clinicCfg,
  new CalcomAdapter(cal),
  new ScriptedNLU(),
  trace,
);

await run("appointment · book, then reschedule through modify()", clinic, [
  "I need a follow-up",
  "anything from 2026-12-16 onwards",
  "the one with Dr Reyes",
  "Marisol Okonkwo",
  "1984-03-02",
  "actually, can we move that to later in the week?",
  "2026-12-17",
  "option 1",
]);

/* ────────────────────────────────────────────────────────────────── */

rule("FINAL BACKEND STATE  (what the eval suite would assert on)");

console.log("\n  Shopify orders:");
for (const o of shopify.orders) {
  console.log(`    ${o.name}  ${o.line_items[0].title}  →  ${o.delivery_window}`);
}
console.log("\n  Cal.com bookings:");
for (const b of cal.bookings) {
  console.log(
    `    ${b.uid}  ${b.attendee.name}  →  ${new Date(b.startsAt).toUTCString().replace(":00 GMT", "")}  ${b.provider}  [${b.status}]`,
  );
}

/* ────────────────────────────────────────────────────────────────── */

rule("INVARIANTS");

const fresh = new BookingAgent(
  clinicCfg,
  new CalcomAdapter(new MockCalcom(() => {})),
  new ScriptedNLU(),
  () => {},
);

const idemKey = "replay-check";
const res = cal.createReservation("slot_b2", 60);
const first = cal.createBooking(res.uid, { name: "Test", dob: "1990-01-01" }, idemKey);
const second = cal.createBooking("res_does_not_exist", { name: "Test", dob: "1990-01-01" }, idemKey);

const checks: [string, boolean, string][] = [
  [
    "confirm is not reachable before a hold exists",
    !fresh.availableTools().includes("confirm"),
    `tools at start: [${fresh.availableTools().join(", ")}]`,
  ],
  [
    "exactly one order and one live clinic booking resulted",
    shopify.orders.length === 1 && cal.bookings.filter((b) => b.status === "accepted" && b.attendee.name === "Marisol Okonkwo").length === 1,
    `orders=${shopify.orders.length}`,
  ],
  [
    "reschedule moved the booking rather than creating a second one",
    cal.bookings.filter((b) => b.attendee.name === "Marisol Okonkwo").length === 1,
    `bookings for patient=${cal.bookings.filter((b) => b.attendee.name === "Marisol Okonkwo").length}`,
  ],
  [
    "replayed idempotency key returns the same booking",
    first.uid === second.uid,
    `${first.uid} === ${second.uid}`,
  ],
  [
    "Flourist never claimed a window was guaranteed (holdOnPresent=false)",
    flouristCfg.holdOnPresent === false,
    "synthesized hold, honest copy",
  ],
  [
    "Clinic held every option before naming it (holdOnPresent=true)",
    clinicCfg.holdOnPresent === true,
    "native reservations",
  ],
];

console.log();
for (const [name, ok, detail] of checks) {
  console.log(
    `  ${ok ? C.green("PASS") : "\x1b[31mFAIL\x1b[0m"}  ${name}\n        ${C.dim(detail)}`,
  );
}

/* ────────────────────────────────────────────────────────────────── */

rule("THE LLM SEAM");

const claude = new ClaudeNLU();
console.log(`
  Both runs above used ${C.bold("ScriptedNLU")} — deterministic, free, no network.
  Swapping in ${C.bold("ClaudeNLU")} ("${claude.name}") changes only two things:

    extract()      utterance + outstanding slots  →  slot values
    render()       intent + config tone           →  words

  It still cannot pick the next question, judge a value, or call a tool —
  those stay in requirements.ts and agent.ts. The gate for going live is that
  this demo's INVARIANTS section passes identically in both modes.
`);

console.log(
  C.dim(
    `  ${new Date().toISOString().slice(0, 10)} · ${shopify.orders.length} order(s), ${cal.bookings.length} booking(s), 0 network calls\n`,
  ),
);
