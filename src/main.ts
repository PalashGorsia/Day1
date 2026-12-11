// One process: Temporal worker + chat web server on http://localhost:3000
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { Worker } from "@temporalio/worker";
import { Client, WithStartWorkflowOperation } from "@temporalio/client";
import * as activities from "./activities.ts";
import { chat, send } from "./workflows.ts";

const taskQueue = "chat-agent";
const worker = await Worker.create({ workflowsPath: `${import.meta.dirname}/workflows.ts`, activities, taskQueue });
const client = new Client();
const page = readFileSync(new URL("./index.html", import.meta.url));

createServer(async (req, res) => {
  if (req.method !== "POST") return res.end(page);
  try {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { session, text } = JSON.parse(body);
    if (typeof session !== "string" || !/^[\w-]{1,64}$/.test(session) || typeof text !== "string" || !text.trim())
      return res.writeHead(400).end("bad request");
    res.end(await client.workflow.executeUpdateWithStart(send, {
      args: [text.slice(0, 10_000)],
      startWorkflowOperation: new WithStartWorkflowOperation(chat, {
        workflowId: `chat-${session}`,
        taskQueue,
        workflowIdConflictPolicy: "USE_EXISTING",
      }),
    }));
  } catch (e) {
    console.error(e);
    const err = e as Error & { cause?: Error };
    res.writeHead(500).end(`Error: ${err.message}${err.cause ? ` (${err.cause.message})` : ""}`);
  }
}).listen(3000, "localhost", () => console.log("Chat on http://localhost:3000 · Temporal UI on http://localhost:8233"));

// The worker stops on Ctrl+C or a fatal error (e.g. Temporal unreachable): take the chat server down with it.
await worker.run().catch((e) => { console.error(e); process.exitCode = 1; });
process.exit();
