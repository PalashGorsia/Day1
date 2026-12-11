// Cloudflare Code Mode sandbox: runs LLM-written code in a fresh Dynamic Worker per request.
import { WorkerEntrypoint } from "cloudflare:workers";
import { DynamicWorkerExecutor, normalizeCode } from "@cloudflare/codemode";

type Env = { LOADER: WorkerLoader; API_BASE_URL?: string; API_TOKEN?: string };

// Every fetch() made by generated code goes through here: public internet only.
export class PublicFetch extends WorkerEntrypoint {
  fetch(req: Request) {
    const host = new URL(req.url).hostname;
    // ponytail: hostname blocklist, not DNS-rebinding proof; resolve-and-check IPs if this leaves localhost.
    if (/^(localhost|0\.|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/.test(host))
      return new Response("blocked: private address", { status: 403 });
    return fetch(req);
  }
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    if (req.method !== "POST") return new Response("POST {code}", { status: 405 });
    // ponytail: no auth, wrangler dev listens on localhost only; add a shared secret before deploying.
    const { code } = await req.json<{ code: string }>();
    const executor = new DynamicWorkerExecutor({
      loader: env.LOADER,
      timeout: 30_000,
      globalOutbound: ctx.exports.PublicFetch,
    });
    // Your own API, exposed to generated code as `api.request(...)`. The token stays on this side.
    const api = {
      name: "api",
      fns: {
        async request(...args: unknown[]) {
          const { method = "GET", path, body } = args[0] as { method?: string; path: string; body?: unknown };
          if (!env.API_BASE_URL) throw new Error("API_BASE_URL is not configured");
          const r = await fetch(new URL(path, env.API_BASE_URL), {
            method,
            headers: { "content-type": "application/json", ...(env.API_TOKEN && { authorization: `Bearer ${env.API_TOKEN}` }) },
            body: body === undefined ? undefined : JSON.stringify(body),
          });
          const text = await r.text();
          if (!r.ok) throw new Error(`${r.status} ${text.slice(0, 500)}`);
          try { return JSON.parse(text); } catch { return text; }
        },
      },
    };
    return Response.json(await executor.execute(normalizeCode(code), [api]));
  },
};
