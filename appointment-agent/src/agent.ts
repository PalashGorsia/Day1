import Anthropic from "@anthropic-ai/sdk";
import { tools } from "./tools/definitions.js";
import { ToolRunner } from "./tools/handlers.js";
import { detectDomain, systemPrompt, type Domain } from "./domains.js";

const MAX_TURNS = 50;

export async function runAgent(request: string, domain: Domain = detectDomain(request)): Promise<string> {
  const client = new Anthropic();
  const runner = new ToolRunner();
  const model = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5";
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: request }];

  console.log(`Domain: ${domain}`);
  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const response = await client.messages.create({
        model,
        max_tokens: 4096,
        system: systemPrompt(domain),
        tools,
        messages,
      });
      messages.push({ role: "assistant", content: response.content });

      if (response.stop_reason !== "tool_use") {
        return response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
      }

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        console.log(`-> ${block.name} ${JSON.stringify(block.input).slice(0, 120)}`);
        try {
          const output = await runner.run(block.name, block.input as Record<string, any>);
          results.push({ type: "tool_result", tool_use_id: block.id, content: output });
        } catch (error) {
          results.push({ type: "tool_result", tool_use_id: block.id, is_error: true, content: String(error) });
        }
      }
      messages.push({ role: "user", content: results });
    }
    return "Stopped: turn limit reached before the booking finished.";
  } finally {
    await runner.browser.close();
  }
}
