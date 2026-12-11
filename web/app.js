const $ = (id) => document.getElementById(id);
const api = async (path, body, method = "POST") => {
  const res = await fetch(path, {
    method: body ? method : "GET",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? res.statusText);
  return res.json();
};
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const STATES = ["collecting_search", "presenting", "collecting_confirm", "done"];
const SHORT = { collecting_search: "collect", presenting: "present", collecting_confirm: "details", done: "done" };

const app = {
  nlu: "scripted",
  health: { credentials: false, model: "" },
  agents: [],       // from disk
  defaults: {},     // pristine configs, for Revert
  template: "",     // default prompt template
  agentId: null,
  config: null,     // edited working copy
  sessionId: null,
  turns: [],        // trace grouped per turn
};

/* ─────────────────── boot ─────────────────── */

async function boot() {
  app.agents = await api("/api/agents");
  app.template = (await api("/api/template")).template;
  app.health = await api("/api/health");
  renderNluNote();
  for (const a of app.agents) app.defaults[a.id] = JSON.stringify(a.config);
  renderSwitcher();
  await selectAgent(app.agents[0].id);
}

function renderSwitcher() {
  $("switcher").innerHTML = app.agents
    .map(
      (a) =>
        `<button data-agent="${a.id}" style="--c:${a.accent}"><i class="dot" style="background:${a.accent}"></i>${esc(a.displayName)}</button>`,
    )
    .join("");
  $("switcher").querySelectorAll("button").forEach((b) =>
    b.addEventListener("click", () => selectAgent(b.dataset.agent)),
  );
}

async function selectAgent(id) {
  app.agentId = id;
  app.config = JSON.parse(app.defaults[id]);
  document.documentElement.style.setProperty("--accent", app.config.accent ?? "#5fa8e0");
  $("switcher").querySelectorAll("button").forEach((b) =>
    b.classList.toggle("active", b.dataset.agent === id),
  );
  fillSettings();
  await startSession();
}

/* ─────────────────── session ─────────────────── */

async function startSession() {
  app.turns = [];
  $("messages").innerHTML = "";
  $("chaosNote").textContent = "";
  const r = await api("/api/sessions", { agentId: app.agentId, config: app.config, nlu: app.nlu });
  app.sessionId = r.snapshot.sessionId;
  if (r.trace.length) app.turns.push({ who: "session start", lines: r.trace });
  for (const m of r.messages) addMessage(m.role, m.text);
  applySnapshot(r.snapshot);
  renderChips();
  $("chatTitle").textContent = app.config.displayName;
}

async function send(text) {
  if (!text.trim() || !app.sessionId) return;
  addMessage("user", text);
  $("input").value = "";
  try {
    const r = await api(`/api/sessions/${app.sessionId}/messages`, { text });
    if (r.trace.length) app.turns.push({ who: text, lines: r.trace });
    for (const m of r.messages) addMessage(m.role, m.text);
    applySnapshot(r.snapshot);
  } catch (e) {
    addMessage("system", e.message);
  }
}

/* ─────────────────── chat ─────────────────── */

function addMessage(role, text) {
  const el = document.createElement("div");
  el.className = `msg ${role}`;
  const initials = role === "user" ? "You" : (app.config.displayName ?? "AG").slice(0, 2).toUpperCase();

  // Numbered option lists read better as a real list.
  let body = esc(text);
  const lines = text.split("\n");
  if (lines.length > 1 && lines.slice(1).every((l) => /^\s*\d+\.\s/.test(l) || !l.trim())) {
    const items = lines.slice(1).filter((l) => l.trim()).map((l) => `<li>${esc(l.replace(/^\s*\d+\.\s*/, ""))}</li>`);
    body = `${esc(lines[0])}<ol>${items.join("")}</ol>`;
  }

  el.innerHTML = `<div class="av">${esc(initials)}</div><div class="bubble">${body}</div>`;
  $("messages").append(el);
  $("messages").scrollTop = $("messages").scrollHeight;
}

function renderChips() {
  const samples = app.config.samples ?? [];
  $("chips").innerHTML = samples
    .map((s) => `<button type="button">${esc(s)}</button>`)
    .join("");
  $("chips").querySelectorAll("button").forEach((b) =>
    b.addEventListener("click", () => send(b.textContent)),
  );
}

/* ─────────────────── inspector ─────────────────── */

function applySnapshot(s) {
  $("backendBadge").textContent = s.backendName;
  $("nluBadge").textContent = `nlu: ${s.nlu}`;
  $("nluBadge").classList.toggle("warn", Boolean(s.nluDegraded));
  if (s.nluDegraded) $("nluNote").textContent = s.nluDegraded;

  $("stateRail").innerHTML = STATES.map((st) => {
    const idx = STATES.indexOf(s.state);
    const cls = st === s.state ? "on" : STATES.indexOf(st) < idx ? "done" : "";
    return `<span class="${cls}">${SHORT[st]}</span>`;
  }).join("");

  $("statePill").textContent = s.state;

  const all = ["search_availability", "hold", "release_hold", "confirm", "modify", "cancel"];
  $("tools").innerHTML = all
    .map((t) => {
      const live = s.tools.includes(t);
      return `<li class="${live ? "live" : "gated"}">${t}</li>`;
    })
    .join("");

  $("holdBox").innerHTML = s.hold
    ? `${s.hold.id}<br>${esc(s.hold.optionId)}<br>` +
      (s.hold.synthesized
        ? `<span class="syn">synthesized · not binding</span>`
        : `<span class="nat">native reservation</span>`) +
      `<br>expires in ${Math.round(s.hold.expiresInMs / 1000)}s`
    : s.heldCount
      ? `${s.heldCount} option(s) held, none selected`
      : "none";

  $("slots").innerHTML = s.slots
    .map(
      (sl) =>
        `<li class="${sl.filled ? "filled" : ""}"><i class="tick"></i>${sl.name}<span class="ph">${sl.phase}</span></li>`,
    )
    .join("");

  renderTrace();

  $("backendLabel").textContent = s.backend.label;
  $("backendRows").innerHTML = s.backend.rows.length
    ? s.backend.rows
        .map(
          (r) =>
            `<div class="row ${r.status === "cancelled" ? "cancelled" : ""}">
               <div class="id">${esc(r.id)}</div>
               <div class="meta">${esc(r.a)}<br>${esc(r.b)}${r.c ? `<br>${esc(r.c)}` : ""}</div>
             </div>`,
        )
        .join("")
    : `<p class="empty">Nothing written yet.</p>`;
}

function renderTrace() {
  $("trace").innerHTML = app.turns
    .map((t) => {
      const lines = t.lines
        .map((l) => {
          const cls = l.includes("→") ? "call" : l.includes("←") ? "ret" : "";
          const err = /SlotTaken|Expired|422|409|410|error/i.test(l) ? "err" : cls;
          return `<div class="${err}">${esc(l.trim())}</div>`;
        })
        .join("");
      return `<div class="turn"><span class="who">${esc(t.who)}</span>${lines}</div>`;
    })
    .reverse()
    .join("");
}

/* ─────────────────── settings ─────────────────── */

function fillSettings() {
  const c = app.config;
  $("f_displayName").value = c.displayName;
  $("f_persona").value = c.persona;
  $("f_tone").value = c.tone;
  $("f_identity").checked = c.policy.requiresIdentityVerification;
  $("f_modifyWindow").value = c.policy.modifyWindowHours;
  $("f_ttl").value = c.holdTtlSeconds;
  $("f_holdOnPresent").checked = c.holdOnPresent;
  $("f_template").value = c.promptTemplate ?? app.template;
  renderRules();
  updateHoldNote();
  refreshPrompt();
}

function renderRules() {
  $("rules").innerHTML = app.config.policy.notes
    .map((n, i) => `<li>${esc(n)}<button data-i="${i}" title="Remove">×</button></li>`)
    .join("");
  $("rules").querySelectorAll("button").forEach((b) =>
    b.addEventListener("click", () => {
      app.config.policy.notes.splice(Number(b.dataset.i), 1);
      renderRules();
      touch();
    }),
  );
}

function updateHoldNote() {
  const supported = app.agentId === "clinic";
  $("holdNote").innerHTML = app.config.holdOnPresent
    ? supported
      ? "Cal.com reserves natively, so every option shown is already secured."
      : "<strong>Shopify has no reservation primitive</strong> — turning this on makes the agent promise availability it cannot hold."
    : supported
      ? "Options will be shown unheld even though this backend could reserve them."
      : "Correct for Shopify: options are shown unheld and the copy says so.";
}

function collect() {
  const c = app.config;
  c.displayName = $("f_displayName").value;
  c.persona = $("f_persona").value;
  c.tone = $("f_tone").value;
  c.policy.requiresIdentityVerification = $("f_identity").checked;
  c.policy.modifyWindowHours = Number($("f_modifyWindow").value);
  c.holdTtlSeconds = Number($("f_ttl").value);
  c.holdOnPresent = $("f_holdOnPresent").checked;
  const tpl = $("f_template").value;
  c.promptTemplate = tpl.trim() && tpl !== app.template ? tpl : undefined;
}

let promptTimer;
async function refreshPrompt() {
  clearTimeout(promptTimer);
  promptTimer = setTimeout(async () => {
    const r = await api("/api/prompt", { config: app.config, template: app.config.promptTemplate });
    $("promptPreview").textContent = r.prompt;
  }, 140);
}

function touch() {
  collect();
  updateHoldNote();
  refreshPrompt();
  $("dirtyFlag").textContent =
    JSON.stringify(app.config) !== app.defaults[app.agentId] ? "unapplied changes" : "";
}

/* ─────────────────── wiring ─────────────────── */

[
  "f_displayName", "f_persona", "f_tone", "f_identity",
  "f_modifyWindow", "f_ttl", "f_holdOnPresent", "f_template",
].forEach((id) => $(id).addEventListener("input", touch));

$("addRule").addEventListener("click", () => {
  const v = $("newRule").value.trim();
  if (!v) return;
  app.config.policy.notes.push(v);
  $("newRule").value = "";
  renderRules();
  touch();
});
$("newRule").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("addRule").click(); }
});

$("toggleTemplate").addEventListener("click", () => {
  const w = $("templateWrap");
  w.classList.toggle("hidden");
  $("toggleTemplate").textContent = w.classList.contains("hidden") ? "Edit template" : "Hide template";
});
$("resetTemplate").addEventListener("click", () => {
  $("f_template").value = app.template;
  touch();
});

$("applyBtn").addEventListener("click", async () => {
  collect();
  $("dirtyFlag").textContent = "";
  await startSession();
});
$("revertBtn").addEventListener("click", () => selectAgent(app.agentId));
$("restartBtn").addEventListener("click", startSession);

$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  send($("input").value);
});

$("tabs").addEventListener("click", (e) => {
  const tab = e.target.closest(".tab");
  if (!tab) return;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
  document.querySelectorAll(".tabpane").forEach((p) =>
    p.classList.toggle("active", p.id === `tab-${tab.dataset.tab}`),
  );
});

document.querySelectorAll("[data-chaos]").forEach((b) =>
  b.addEventListener("click", async () => {
    if (!app.sessionId) return;
    const r = await api(`/api/sessions/${app.sessionId}/chaos`, { kind: b.dataset.chaos });
    $("chaosNote").textContent = r.note;
    if (r.trace.length) app.turns.push({ who: "⚡ injected failure", lines: r.trace });
    applySnapshot(r.snapshot);
  }),
);

function renderNluNote() {
  const el = $("nluNote");
  if (app.nlu === "scripted") {
    el.className = "note";
    el.textContent = "Deterministic. No network, no cost — this is what the eval suite runs against.";
  } else if (!app.health.credentials) {
    el.className = "note warn";
    el.textContent = "No credentials found. Run `ant auth login`, or set ANTHROPIC_API_KEY, then restart the server. Until then it falls back to scripted.";
  } else {
    el.className = "note";
    el.textContent = `${app.health.model}, low effort. Every call falls back to scripted on failure rather than breaking the conversation.`;
  }
}

$("nluSeg").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-nlu]");
  if (!b) return;
  app.nlu = b.dataset.nlu;
  $("nluSeg").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
  renderNluNote();
  await startSession();
});

/* panel visibility — remembered, and sensible on first load for the pane width */

function setPane(name, on) {
  document.body.classList.toggle(`hide-${name}`, !on);
  const btn = name === "settings" ? $("toggleSettings") : $("toggleInspector");
  btn.classList.toggle("on", on);
  localStorage.setItem(`pane:${name}`, on ? "1" : "0");
}

function initPanes() {
  const stored = (n) => localStorage.getItem(`pane:${n}`);
  const w = window.innerWidth;
  // Narrow: the inspector earns its space before the settings panel does.
  setPane("settings", stored("settings") !== null ? stored("settings") === "1" : w >= 1240);
  setPane("inspector", stored("inspector") !== null ? stored("inspector") === "1" : w >= 820);
}

$("toggleSettings").addEventListener("click", () =>
  setPane("settings", document.body.classList.contains("hide-settings")));
$("toggleInspector").addEventListener("click", () =>
  setPane("inspector", document.body.classList.contains("hide-inspector")));

initPanes();

boot().catch((e) => {
  document.body.innerHTML = `<pre style="padding:40px;color:#e2756f">${esc(e.stack ?? e.message)}</pre>`;
});
