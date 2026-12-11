import { createInterface } from "node:readline/promises";
import { runAgent } from "./agent.js";
import type { Domain } from "./domains.js";

const args = process.argv.slice(2);
const domainFlag = args.find((a) => a.startsWith("--domain="))?.split("=")[1] as Domain | undefined;
let request = args.filter((a) => !a.startsWith("--")).join(" ");

if (!request) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  request = await rl.question("What appointment do you need? ");
  rl.close();
}

const reply = await runAgent(request, domainFlag);
console.log(`\n${reply}`);
