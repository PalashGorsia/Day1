// One Temporal workflow per chat session. Each user message is an Update; its return value is the reply.
import { allHandlersFinished, condition, continueAsNew, defineUpdate, proxyActivities, setHandler, workflowInfo } from "@temporalio/workflow";
import type * as activities from "./activities.ts";

export type Msg = { role: "user" | "assistant"; content: string };
export const send = defineUpdate<string, [string]>("send");

const { decide, plan, runCode } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { maximumAttempts: 3 },
});

export async function chat(history: Msg[] = []): Promise<void> {
  let busy = false;
  setHandler(send, async (text) => {
    await condition(() => !busy); // one message at a time, in order
    busy = true;
    try {
      history.push({ role: "user", content: text });
      const path = await decide(history);
      let reply = "";
      let error: string | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        const p = await plan(history, path, error);
        if (!p.code) { reply = p.reply ?? ""; break; } // answered directly, or asked the user for missing info
        const out = await runCode(p.code);
        error = out.error;
        reply = error ? `Sorry, that failed: ${error}` : typeof out.result === "string" ? out.result : JSON.stringify(out.result, null, 2);
        if (!error) break; // on error, let the model fix its code once
      }
      history.push({ role: "assistant", content: reply });
      return reply;
    } finally {
      busy = false;
    }
  });
  // Lives as long as the chat; rolls over before Temporal's event-history limit.
  await condition(() => workflowInfo().continueAsNewSuggested && allHandlersFinished());
  await continueAsNew<typeof chat>(history);
}
