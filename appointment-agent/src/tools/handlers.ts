import { readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { BrowserSession } from "./browser.js";

const BOOKINGS_FILE = "bookings.json";

async function prompt(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`\n${question}\n> `);
  rl.close();
  return answer.trim();
}

export class ToolRunner {
  readonly browser = new BrowserSession();
  private browserActions = 0;

  async run(name: string, input: Record<string, any>): Promise<string> {
    if (name.startsWith("browser_")) {
      this.browserActions++;
      if (this.browserActions > 60) return "Browser action budget exhausted. Report status to the person.";
    }
    switch (name) {
      case "browser_goto":
        return this.browser.goto(input.url);
      case "browser_snapshot":
        return this.browser.snapshot();
      case "browser_click":
        return this.browser.click(input.id);
      case "browser_fill":
        return this.browser.fill(input.id, input.text);
      case "browser_select":
        return this.browser.select(input.id, input.option);
      case "browser_press":
        return this.browser.press(input.key);
      case "ask_user":
        return (await prompt(`Agent asks: ${input.question}`)) || "(no answer)";
      case "request_confirmation": {
        const answer = await prompt(`Please confirm this booking:\n\n${input.summary}\n\nType "yes" to approve, or tell me what to change.`);
        return /^(y|yes|ok|confirm|approve)/i.test(answer) ? "APPROVED" : `NOT APPROVED. Person said: ${answer}`;
      }
      case "save_booking": {
        const existing = await readFile(BOOKINGS_FILE, "utf8").then(JSON.parse, () => []);
        existing.push({ ...input, savedAt: new Date().toISOString() });
        await writeFile(BOOKINGS_FILE, JSON.stringify(existing, null, 2));
        return `Saved booking #${existing.length}.`;
      }
      default:
        return `Unknown tool ${name}`;
    }
  }
}
