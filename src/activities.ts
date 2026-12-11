// Side effects live here (Temporal retries them): OpenAI calls and the Cloudflare sandbox.
import OpenAI from "openai";
import { readFileSync } from "node:fs";
import type { Msg } from "./workflows.ts";

const openai = new OpenAI();
const MODEL = "gpt-6-luna"; // used for both routing (Decisions) and planning/code (Responses)
const SANDBOX_URL = process.env.SANDBOX_URL ?? "http://localhost:8787";
const API_SPEC = process.env.API_SPEC_FILE ? readFileSync(process.env.API_SPEC_FILE, "utf8") : "(no spec provided)";

// The paths the Decisions API picks between. The model reads value + description.
const PATHS = {
  chat: {
    description: "Greeting, small talk, or a question answerable from general knowledge; no live data or calculation needed",
    tools: "Answer in `reply`. Never write code.",
  },
  public_api: {
    description: "Needs live or external data from a public web API (weather, exchange rates, lookups, news)",
    tools: "Code may call fetch() on public HTTPS APIs that need no API key.",
  },
  compute: {
    description: "Calculation or transforming data the user gives (math, dates, parsing, CSV/JSON reshaping)",
    tools: "Code computes with plain JavaScript. Do not use the network.",
  },
  own_api: {
    description: "Reads or changes records in our own business system / internal API",
    tools: `Code calls our API with \`await api.request({ method, path, body })\`, which returns parsed JSON. Never use fetch() for it.\nAPI spec:\n${API_SPEC}`,
  },
};
type Path = keyof typeof PATHS;

export async function decide(history: Msg[]): Promise<Path> {
  const d = await openai.decisions.create({
    model: MODEL,
    input: history,
    questions: [{
      type: "choice",
      name: "path",
      instructions: "Which path best serves the user's latest message, in the context of the conversation?",
      choices: Object.entries(PATHS).map(([value, p]) => ({ value, description: p.description })),
    }],
  });
  const a = d.answers[0];
  return a.type === "choice" ? (a.choice as Path) : "chat";
}

export async function plan(history: Msg[], path: Path, error?: string): Promise<{ reply: string | null; code: string | null }> {
  const r = await openai.responses.create({
    model: MODEL,
    instructions: `You are a helpful assistant. Chosen path: ${path}. ${PATHS[path].tools}
If you need more information from the user to do this correctly, set "reply" to ONE short question asking for exactly what is missing, and "code" to null.
Otherwise, if code is allowed, set "code" to a JavaScript async arrow function \`async () => { ... }\` that returns the final answer for the user as a short readable string, and "reply" to null.`,
    input: error ? [...history, { role: "user", content: `Your code failed with: ${error}. Fix it.` }] : history,
    text: {
      format: {
        type: "json_schema",
        name: "plan",
        strict: true,
        schema: {
          type: "object",
          properties: { reply: { type: ["string", "null"] }, code: { type: ["string", "null"] } },
          required: ["reply", "code"],
          additionalProperties: false,
        },
      },
    },
  });
  const p = JSON.parse(r.output_text);
  return path === "chat" ? { reply: p.reply ?? "", code: null } : p;
}

export async function runCode(code: string): Promise<{ result?: unknown; error?: string }> {
  const r = await fetch(SANDBOX_URL, { method: "POST", body: JSON.stringify({ code }) });
  if (!r.ok) throw new Error(`sandbox ${r.status}: ${await r.text()}`); // infra failure: Temporal retries
  return r.json(); // code errors come back as { error } and are not retried
}
