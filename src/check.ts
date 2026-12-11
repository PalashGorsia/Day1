// Smoke check of the workflow's routing with fake activities (no OpenAI). Needs the Temporal dev server.
import assert from "node:assert/strict";
import { Worker } from "@temporalio/worker";
import { Client, WithStartWorkflowOperation } from "@temporalio/client";
import { chat, send, type Msg } from "./workflows.ts";

const last = (h: Msg[]) => h.at(-1)!.content;
const activities = {
  decide: async (h: Msg[]) => (/weather|Pune/.test(last(h)) ? "public_api" : /\d/.test(last(h)) ? "compute" : "chat"),
  plan: async (h: Msg[], path: string, error?: string) =>
    path === "chat" ? { reply: "Hi!", code: null }
    : path === "public_api" && !last(h).includes("Pune") ? { reply: "Which city?", code: null }
    : { reply: null, code: error ? "good" : "bad" },
  runCode: async (code: string) => (code === "bad" ? { error: "boom" } : { result: "done" }),
};
const taskQueue = `check-${Date.now()}`;
const worker = await Worker.create({ workflowsPath: `${import.meta.dirname}/workflows.ts`, activities, taskQueue });
const client = new Client();
await worker.runUntil(async () => {
  const say = (text: string) => client.workflow.executeUpdateWithStart(send, {
    args: [text],
    startWorkflowOperation: new WithStartWorkflowOperation(chat, { workflowId: taskQueue, taskQueue, workflowIdConflictPolicy: "USE_EXISTING" }),
  });
  assert.equal(await say("hello"), "Hi!");                // chat path answers directly
  assert.equal(await say("weather please"), "Which city?"); // missing info -> agent asks
  assert.equal(await say("Pune"), "done");                // follow-up answered, code run
  assert.equal(await say("2+2"), "done");                 // failed code is retried once with the error
  await client.workflow.getHandle(taskQueue).terminate("check done");
});
console.log("check passed");
