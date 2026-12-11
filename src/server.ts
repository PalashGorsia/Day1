import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { BookingAgent } from "./core/agent.ts";
import type { VerticalConfig } from "./core/contract.ts";
import { DEFAULT_TEMPLATE, renderSystemPrompt } from "./core/prompt.ts";
import { ScriptedNLU } from "./nlu/scripted.ts";
import { ClaudeNLU, hasCredentials } from "./nlu/claude.ts";
import { MockShopify } from "./mocks/shopify.mock.ts";
import { MockCalcom } from "./mocks/calcom.mock.ts";
import { ShopifyAdapter } from "./adapters/shopify.ts";
import { CalcomAdapter } from "./adapters/calcom.ts";

const PORT = Number(process.env.PORT ?? 4173);
const WEB = fileURLToPath(new URL("../web", import.meta.url));

function loadConfig(id: string): VerticalConfig {
  return JSON.parse(
    readFileSync(fileURLToPath(new URL(`./verticals/${id}.json`, import.meta.url)), "utf8"),
  );
}

const AGENT_IDS = ["flourist", "clinic"];

/* ───────────────────────── sessions ───────────────────────── */

interface Session {
  id: string;
  agentId: string;
  nluName: string;
  config: VerticalConfig;
  agent: BookingAgent;
  shopify?: MockShopify;
  cal?: MockCalcom;
  trace: string[];
  transcript: { role: "agent" | "user" | "system"; text: string; trace?: string[] }[];
}

const sessions = new Map<string, Session>();

function buildSession(agentId: string, config: VerticalConfig, nluName: string): Session {
  const id = `s_${Math.random().toString(36).slice(2, 10)}`;
  const trace: string[] = [];
  const push = (l: string) => trace.push(l);
  const nlu = nluName === "claude" ? new ClaudeNLU() : new ScriptedNLU();

  let session: Session;
  if (agentId === "flourist") {
    const shopify = new MockShopify(push);
    session = {
      id,
      agentId,
      nluName,
      config,
      shopify,
      trace,
      transcript: [],
      agent: new BookingAgent(config, new ShopifyAdapter(shopify), nlu, push),
    };
  } else {
    const cal = new MockCalcom(push);
    session = {
      id,
      agentId,
      nluName,
      config,
      cal,
      trace,
      transcript: [],
      agent: new BookingAgent(config, new CalcomAdapter(cal), nlu, push),
    };
  }
  sessions.set(id, session);
  return session;
}

function backendState(s: Session) {
  if (s.shopify) {
    return {
      label: "Shopify orders",
      rows: s.shopify.orders.map((o) => ({
        id: o.name,
        a: o.line_items[0].title,
        b: o.delivery_window,
        c: o.shipping_address.address1,
        status: "placed",
      })),
    };
  }
  return {
    label: "Cal.com bookings",
    rows: (s.cal?.bookings ?? []).map((b) => ({
      id: b.uid,
      a: b.attendee.name,
      b: new Date(b.startsAt).toUTCString().replace(":00 GMT", ""),
      c: b.provider,
      status: b.status,
    })),
  };
}

function snapshotOf(s: Session) {
  return {
    sessionId: s.id,
    agentId: s.agentId,
    nlu: s.agent.nlu.name,
    nluDegraded: (s.agent.nlu as { degraded?: string | null }).degraded ?? null,
    backendName: s.agent.backend.name,
    ...s.agent.snapshot(),
    backend: backendState(s),
  };
}

/* ───────────────────────── http ───────────────────────── */

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function readBody(req: import("node:http").IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 2_000_000) reject(new Error("body too large"));
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(e);
      }
    });
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const send = (code: number, obj: unknown) => {
    res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(obj));
  };

  try {
    /* ---- API ---- */

    if (url.pathname === "/api/agents") {
      return send(
        200,
        AGENT_IDS.map((id) => {
          const c = loadConfig(id);
          return { id, displayName: c.displayName, accent: c.accent, config: c };
        }),
      );
    }

    if (url.pathname === "/api/health") {
      return send(200, { credentials: hasCredentials(), model: process.env.BOOKING_AGENT_MODEL ?? "claude-opus-5-5" });
    }

    if (url.pathname === "/api/template") {
      return send(200, { template: DEFAULT_TEMPLATE });
    }

    if (url.pathname === "/api/prompt" && req.method === "POST") {
      const { config, template } = await readBody(req);
      return send(200, { prompt: renderSystemPrompt(config, template || undefined) });
    }

    if (url.pathname === "/api/sessions" && req.method === "POST") {
      const { agentId, config, nlu } = await readBody(req);
      if (!AGENT_IDS.includes(agentId)) return send(400, { error: "unknown agent" });
      const cfg: VerticalConfig = config ?? loadConfig(agentId);
      const s = buildSession(agentId, cfg, nlu ?? "scripted");
      s.trace.length = 0;
      const msgs = await s.agent.start();
      const trace = [...s.trace];
      s.trace.length = 0;
      for (const m of msgs) s.transcript.push({ role: "agent", text: m });
      return send(200, {
        messages: msgs.map((text) => ({ role: "agent", text })),
        trace,
        snapshot: snapshotOf(s),
        prompt: renderSystemPrompt(cfg, cfg.promptTemplate),
      });
    }

    const msgMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/messages$/);
    if (msgMatch && req.method === "POST") {
      const s = sessions.get(msgMatch[1]);
      if (!s) return send(404, { error: "no such session" });
      const { text } = await readBody(req);
      s.trace.length = 0;
      s.transcript.push({ role: "user", text });

      let messages: { role: string; text: string }[] = [];
      try {
        const replies = await s.agent.handle(String(text ?? ""));
        messages = replies.map((t) => ({ role: "agent", text: t }));
      } catch (e) {
        messages = [{ role: "system", text: `engine error: ${(e as Error).message}` }];
      }
      const trace = [...s.trace];
      s.trace.length = 0;
      for (const m of messages) s.transcript.push(m as any);
      return send(200, { messages, trace, snapshot: snapshotOf(s) });
    }

    const chaosMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/chaos$/);
    if (chaosMatch && req.method === "POST") {
      const s = sessions.get(chaosMatch[1]);
      if (!s) return send(404, { error: "no such session" });
      const { kind } = await readBody(req);
      s.trace.length = 0;
      let note = "";

      if (kind === "steal") {
        const held = s.agent.activeHold;
        if (!held) note = "Pick a delivery window first — there's nothing to contend for yet.";
        else if (s.shopify) {
          s.shopify.stealOnNextCheckout = held.optionId;
          note = `A competing customer will take ${held.optionId} the moment you confirm.`;
        } else note = "This backend reserves slots natively — they can't be stolen.";
      } else if (kind === "expire") {
        const held = s.agent.activeHold;
        if (!held) note = "No active hold to expire.";
        else if (s.cal && s.cal.expireReservation(held.id))
          note = `Reservation ${held.id} has lapsed. The next confirm will fail.`;
        else {
          note = "Hold expired locally. The next confirm will fail.";
          (s.agent.activeHold as any).expiresAt = Date.now() - 1;
        }
      } else return send(400, { error: "unknown chaos kind" });

      const trace = [...s.trace];
      s.trace.length = 0;
      return send(200, { note, trace, snapshot: snapshotOf(s) });
    }

    /* ---- static ---- */

    let p = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = join(WEB, normalize(p).replace(/^(\.\.[/\\])+/, ""));
    if (file.startsWith(WEB) && existsSync(file) && statSync(file).isFile()) {
      res.writeHead(200, {
        "content-type": MIME[extname(file)] ?? "application/octet-stream",
        "cache-control": "no-store",
      });
      return res.end(readFileSync(file));
    }

    send(404, { error: "not found" });
  } catch (e) {
    send(500, { error: (e as Error).message });
  }
});

server.listen(PORT, () => {
  console.log(`booking agent console → http://localhost:${PORT}`);
});
