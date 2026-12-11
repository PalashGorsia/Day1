import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Runs the demo and renders its terminal output as a reviewable page.
 *   node src/to-html.ts   ->   demo.html
 */

const demoPath = fileURLToPath(new URL("./demo.ts", import.meta.url));
const run = spawnSync(process.execPath, [demoPath], {
  encoding: "utf8",
  maxBuffer: 16 * 1024 * 1024,
});
const raw = run.stdout ?? "";

const CLASS: Record<string, string> = {
  "1": "b",
  "2": "dim",
  "31": "red",
  "32": "green",
  "33": "yellow",
  "35": "magenta",
  "36": "cyan",
};

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** ANSI -> nested spans. Reset closes the whole stack, matching how the demo wraps. */
function ansiToHtml(line: string): string {
  let out = "";
  const stack: string[] = [];
  let i = 0;
  while (i < line.length) {
    const m = line.slice(i).match(/^\x1b\[(\d+)m/);
    if (m) {
      const code = m[1];
      if (code === "0") {
        while (stack.length) {
          out += "</span>";
          stack.pop();
        }
      } else if (CLASS[code]) {
        out += `<span class="${CLASS[code]}">`;
        stack.push(code);
      }
      i += m[0].length;
      continue;
    }
    const next = line.indexOf("\x1b", i);
    const chunk = next === -1 ? line.slice(i) : line.slice(i, next);
    out += esc(chunk);
    i += chunk.length;
  }
  while (stack.length) {
    out += "</span>";
    stack.pop();
  }
  return out;
}

const strip = (s: string) => s.replace(/\x1b\[\d+m/g, "");
const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const lines = raw.split("\n");
const body: string[] = [];
const nav: { id: string; title: string }[] = [];
const isRule = (s: string) => /^\u2501+$/.test(strip(s).trim());

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  const plain = strip(line).trim();

  // A heading is exactly: rule / title / rule. Consume all three.
  if (isRule(line) && lines[i + 1] && !isRule(lines[i + 1]) && isRule(lines[i + 2] ?? "")) {
    const title = strip(lines[i + 1]).trim();
    const id = slug(title);
    nav.push({ id, title });
    body.push(`</section><section><h2 id="${id}">${esc(title)}</h2>`);
    i += 2;
    continue;
  }
  if (isRule(line)) continue;

  let cls = "";
  if (/^\s*(\u2192|\u2190|\[)/.test(plain) || /\[(shopify|cal\.com|chaos)\]/.test(plain)) cls = " tool";
  if (/\buser\b/.test(strip(line).slice(0, 12))) cls = " turn user";
  if (/\bagent\b/.test(strip(line).slice(0, 12))) cls = " turn agent";
  if (/^PASS\b/.test(plain)) cls = " pass";
  if (/^FAIL\b/.test(plain)) cls = " fail";

  body.push(`<div class="l${cls}">${ansiToHtml(line) || "&nbsp;"}</div>`);
}

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Booking Agent — one core, two verticals</title>
<style>
  :root {
    --bg:#0f1115; --panel:#161922; --ink:#d8dde8; --mute:#6f7889;
    --green:#7ee081; --yellow:#f2c94c; --cyan:#67d4e8; --magenta:#c89bf0; --red:#f2777a;
    --rule:#262b36;
  }
  * { box-sizing:border-box; }
  body {
    margin:0; background:var(--bg); color:var(--ink);
    font:13px/1.65 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  }
  header {
    position:sticky; top:0; z-index:5; background:rgba(15,17,21,.93);
    backdrop-filter:blur(8px); border-bottom:1px solid var(--rule); padding:14px 28px;
  }
  header h1 { margin:0 0 3px; font-size:15px; letter-spacing:.2px; }
  header p { margin:0; color:var(--mute); font-size:12px; }
  nav { display:flex; flex-wrap:wrap; gap:6px; margin-top:11px; }
  nav a {
    color:var(--mute); text-decoration:none; font-size:11px; padding:3px 9px;
    border:1px solid var(--rule); border-radius:99px; white-space:nowrap;
  }
  nav a:hover { color:var(--ink); border-color:var(--mute); }
  main { padding:0 28px 80px; max-width:1180px; }
  section { padding-top:8px; }
  h2 {
    font-size:12px; letter-spacing:1.6px; text-transform:uppercase; color:var(--cyan);
    margin:38px 0 14px; padding-bottom:9px; border-bottom:1px solid var(--rule);
  }
  .l { white-space:pre-wrap; word-break:break-word; }
  .tool { color:var(--mute); }
  .turn { padding:2px 0 2px 10px; border-left:2px solid transparent; }
  .turn.user { border-left-color:var(--yellow); background:rgba(242,201,76,.045); }
  .turn.agent { border-left-color:var(--green); background:rgba(126,224,129,.045); }
  .pass, .fail { padding:3px 0 3px 10px; border-left:2px solid var(--green); margin-top:5px; }
  .fail { border-left-color:var(--red); }
  .b { font-weight:700; color:#fff; }
  .dim { color:var(--mute); }
  .green { color:var(--green); } .yellow { color:var(--yellow); }
  .cyan { color:var(--cyan); } .magenta { color:var(--magenta); } .red { color:var(--red); }
</style>
</head>
<body>
<header>
  <h1>Booking Agent — one core, two verticals</h1>
  <p>Captured from <code>npm run demo</code> · ${new Date().toISOString().slice(0, 16).replace("T", " ")} · no network calls</p>
  <nav>${nav.map((n) => `<a href="#${n.id}">${esc(n.title)}</a>`).join("")}</nav>
</header>
<main><section>
${body.join("\n")}
</section></main>
</body>
</html>`;

const out = fileURLToPath(new URL("../demo.html", import.meta.url));
writeFileSync(out, html, "utf8");
console.log(`wrote ${out}  (${(html.length / 1024).toFixed(1)} KB, ${nav.length} sections)`);
