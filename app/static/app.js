const chatLog = document.getElementById("chat-log");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const sendBtn = document.getElementById("send-btn");
const sendBtnText = document.getElementById("send-btn-text");
const newSessionBtn = document.getElementById("new-session-btn");
const intentBadge = document.getElementById("intent-badge");
const intentBadgeText = document.getElementById("intent-badge-text");
const themeToggleBtn = document.getElementById("theme-toggle-btn");
const themeIconSun = document.getElementById("theme-icon-sun");
const themeIconMoon = document.getElementById("theme-icon-moon");

let sessionId = null;
let latestChatData = null;
let isLoading = false;
let lastFailedText = null;

// --- Theme Management ---
function applyTheme(theme) {
  if (theme === "dark") {
    document.documentElement.setAttribute("data-theme", "dark");
    themeIconSun.hidden = false;
    themeIconMoon.hidden = true;
  } else {
    document.documentElement.removeAttribute("data-theme");
    themeIconSun.hidden = true;
    themeIconMoon.hidden = false;
  }
  localStorage.setItem("sba-theme", theme);
}

applyTheme(localStorage.getItem("sba-theme") || "light");
themeToggleBtn.addEventListener("click", () => {
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  applyTheme(isDark ? "light" : "dark");
});

// --- Formatting Helpers ---
function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = String(text);
  return div.innerHTML;
}

function inlineFormat(escapedLine) {
  return escapedLine
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/`(.+?)`/g, "<code>$1</code>");
}

function renderMarkdown(text) {
  const lines = escapeHtml(text).split("\n");
  let html = "";
  let inList = false;
  let listTag = "ul";

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const bulletMatch = line.match(/^[-*]\s+(.+)$/);
    const numMatch = line.match(/^\d+\.\s+(.+)$/);

    if (bulletMatch || numMatch) {
      const targetTag = bulletMatch ? "ul" : "ol";
      if (!inList || listTag !== targetTag) {
        if (inList) html += `</${listTag}>`;
        listTag = targetTag;
        html += `<${listTag}>`;
        inList = true;
      }
      html += `<li>${inlineFormat((bulletMatch || numMatch)[1])}</li>`;
    } else {
      if (inList) {
        html += `</${listTag}>`;
        inList = false;
      }
      if (line) {
        html += `<p>${inlineFormat(line)}</p>`;
      }
    }
  }
  if (inList) html += `</${listTag}>`;
  return html || `<p>${inlineFormat(escapeHtml(text))}</p>`;
}

// --- Chat Rendering ---
function renderWelcomeHero() {
  chatLog.innerHTML = `
    <div class="welcome-card">
      <h2>How can I help you today?</h2>
      <p>
        I understand your intent directly from chat — whether you're looking for a
        <strong>Clinic Appointment</strong> or a <strong>Florist Delivery</strong>, everything happens right here.
      </p>
      <div class="welcome-actions">
        <button type="button" class="starter-tile" data-prompt="Find a doctor available tomorrow">
          <strong>Book a Clinic Visit</strong>
          <span>Check doctor schedules &amp; reserve a slot</span>
        </button>
        <button type="button" class="starter-tile" data-prompt="Show me available flowers to order">
          <strong>Order Flowers</strong>
          <span>Browse fresh bouquets, stock &amp; delivery</span>
        </button>
        <button type="button" class="starter-tile" data-prompt="I want to book an order">
          <strong>Test Ambiguous Request</strong>
          <span>See how the AI clarifies intent naturally</span>
        </button>
      </div>
    </div>
  `;
  chatLog.querySelectorAll(".starter-tile[data-prompt]").forEach((btn) => {
    btn.addEventListener("click", () => sendMessage(btn.dataset.prompt));
  });
}

function buildReceiptHtml(booking) {
  if (!booking) return "";
  if (booking.booking_id) {
    return `
      <div class="receipt-card">
        <div class="receipt-header">
          <span>Appointment Confirmed</span>
          <span>${escapeHtml(booking.booking_id)}</span>
        </div>
        <div class="receipt-meta">
          ${escapeHtml(booking.doctor_name)} &middot; ${escapeHtml(booking.date)} at ${escapeHtml(booking.time_slot)}<br />
          Patient: ${escapeHtml(booking.patient_name)} (${escapeHtml(booking.reason)})
        </div>
      </div>
    `;
  }
  if (booking.order_id) {
    return `
      <div class="receipt-card">
        <div class="receipt-header">
          <span>Flower Order Confirmed</span>
          <span>${escapeHtml(booking.order_id)}</span>
        </div>
        <div class="receipt-meta">
          ${escapeHtml(booking.quantity)}x ${escapeHtml(booking.flower_name)} &middot; $${escapeHtml(booking.total_price)}<br />
          Deliver on ${escapeHtml(booking.delivery_date)} to ${escapeHtml(booking.delivery_address)}
        </div>
      </div>
    `;
  }
  return "";
}

function appendMessage(role, content, meta = "", options = {}) {
  const welcome = chatLog.querySelector(".welcome-card");
  if (welcome && role === "user") {
    welcome.remove();
  }

  const wrapper = document.createElement("div");
  wrapper.className = `msg ${role}${options.isError ? " error-msg" : ""}`;

  const metaEl = document.createElement("div");
  metaEl.className = "msg-meta";
  metaEl.textContent = meta || (role === "user" ? "You" : "Assistant");

  const bodyEl = document.createElement("div");
  bodyEl.className = "msg-body";
  bodyEl.innerHTML = renderMarkdown(content) + (options.receipt ? buildReceiptHtml(options.receipt) : "");

  if (options.retryText) {
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "retry-inline-btn";
    retryBtn.textContent = "Retry message";
    retryBtn.addEventListener("click", () => sendMessage(options.retryText));
    bodyEl.appendChild(retryBtn);
  }

  wrapper.appendChild(metaEl);
  wrapper.appendChild(bodyEl);
  chatLog.appendChild(wrapper);
  chatLog.scrollTop = chatLog.scrollHeight;
}

// --- Side Context Panel ---
function updateIntentBadge(intent, clarifying) {
  intentBadge.classList.remove("clinic", "florist", "neutral");
  if (intent === "clinic") {
    intentBadge.classList.add("clinic");
    intentBadgeText.textContent = "Clinic Appointment";
  } else if (intent === "florist") {
    intentBadge.classList.add("florist");
    intentBadgeText.textContent = "Florist Order";
  } else if (clarifying) {
    intentBadge.classList.add("neutral");
    intentBadgeText.textContent = "Clarifying Intent...";
  } else {
    intentBadge.classList.add("neutral");
    intentBadgeText.textContent = "Auto-Detecting Intent";
  }
}

function renderProgressCard(data) {
  const progressSlots = document.getElementById("progress-slots");
  const providerPill = document.getElementById("provider-pill");
  const barWrap = document.getElementById("progress-bar-wrap");
  const barFill = document.getElementById("progress-bar-fill");
  const barLabel = document.getElementById("progress-bar-label");

  if (!data) {
    providerPill.textContent = "Gemini Ready";
    barWrap.hidden = true;
    progressSlots.className = "slot-list empty-note";
    progressSlots.textContent = "Start chatting to see detected intent and collected booking details.";
    return;
  }

  providerPill.textContent = "Gemini Active";
  const playbook = data.playbook;
  const slots = data.slots || {};
  const errFields = new Set((data.validation_errors || []).map((e) => e.field));

  if (!playbook) {
    barWrap.hidden = true;
    progressSlots.className = "slot-list empty-note";
    progressSlots.textContent = data.awaiting_intent_clarification
      ? "Waiting for you to confirm Clinic or Florist."
      : "No active booking fields yet.";
    return;
  }

  const total = playbook.required_slots.length;
  let filledCount = 0;
  progressSlots.className = "slot-list";
  progressSlots.innerHTML = playbook.required_slots
    .map((spec) => {
      const val = slots[spec.name];
      const hasErr = errFields.has(spec.name);
      if (val && !hasErr) filledCount += 1;
      const cls = hasErr ? "error" : val ? "filled" : "missing";
      const icon = hasErr ? "!" : val ? "✓" : "○";
      const text = val ? `${spec.label}: ${escapeHtml(val)}` : spec.label;
      return `<span class="slot-pill ${cls}">${icon} ${text}</span>`;
    })
    .join("");

  barWrap.hidden = false;
  const pct = total ? Math.round((filledCount / total) * 100) : 0;
  barFill.style.width = `${pct}%`;
  barLabel.textContent = `${filledCount}/${total}`;
}

function renderDoctorItems(doctors, openSlots = []) {
  return doctors
    .map((d) => {
      const docSlots = openSlots.filter((s) => s.doctor_id === d.id).slice(0, 4);
      const slotButtons = docSlots
        .map(
          (s) =>
            `<button type="button" class="result-action" data-send="Book ${escapeHtml(d.name)} on ${escapeHtml(s.slot_date)} at ${escapeHtml(s.time_slot)}">${escapeHtml(s.slot_date.slice(5))} &middot; ${escapeHtml(s.time_slot)}</button>`
        )
        .join("");

      return `
        <div class="result-item">
          <div class="result-top">
            <div>
              <div class="result-title">${escapeHtml(d.name)}</div>
              <div class="result-sub">${escapeHtml(d.specialty)}</div>
            </div>
            <span class="result-badge">$${escapeHtml(d.consultation_fee)}</span>
          </div>
          <div class="result-actions-row">
            ${slotButtons || `<button type="button" class="result-action" data-send="Book ${escapeHtml(d.name)} tomorrow">Check slots</button>`}
          </div>
        </div>
      `;
    })
    .join("");
}

function renderFlowerItems(flowers) {
  return flowers
    .map((f) => {
      const stockClass = f.stock <= 5 ? "stock-low" : "stock-ok";
      return `
        <div class="result-item">
          <div class="result-top">
            <div>
              <div class="result-title">${escapeHtml(f.name)}</div>
              <div class="result-sub">${escapeHtml(f.description)}</div>
            </div>
            <span class="result-badge ${stockClass}">$${escapeHtml(f.unit_price)} &middot; ${escapeHtml(f.stock)} left</span>
          </div>
          <div class="result-actions-row">
            <button type="button" class="result-action" data-send="Order 1 ${escapeHtml(f.name)}">Order 1</button>
            <button type="button" class="result-action" data-send="Order 2 ${escapeHtml(f.name)}">Order 2</button>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderBookingsList(container, items) {
  if (!items.length) {
    container.innerHTML = `<div class="empty-note">No bookings or orders yet.</div>`;
    return;
  }
  container.innerHTML = items
    .slice(0, 6)
    .map((item) => {
      const cancelCmd =
        item.status === "confirmed"
          ? `<button type="button" class="result-action" data-send="Cancel ${escapeHtml(item.id)}">Cancel</button>`
          : "";
      return `
        <div class="booking-row">
          <div>
            <span class="booking-id">${escapeHtml(item.id)}</span> &middot; <strong>${escapeHtml(item.who)}</strong>
            <div class="result-sub">${escapeHtml(item.detail)}</div>
          </div>
          <div class="result-actions-row">
            <span class="status-pill ${escapeHtml(item.status)}">${escapeHtml(item.status)}</span>
            ${cancelCmd}
          </div>
        </div>
      `;
    })
    .join("");
}

function renderUnderTheHood(data) {
  const pbEl = document.getElementById("insp-playbook");
  const traceEl = document.getElementById("insp-trace");
  if (!data) {
    pbEl.textContent = "No playbook loaded yet.";
    traceEl.textContent = "Send a message to inspect tool & validation steps.";
    return;
  }
  if (data.playbook) {
    const stepsHtml = data.playbook.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join("");
    pbEl.innerHTML = `<strong>${escapeHtml(data.playbook.name)}</strong><ol class="playbook-steps">${stepsHtml}</ol>`;
  } else {
    pbEl.textContent = "No playbook loaded yet.";
  }

  const trace = data.trace || [];
  if (!trace.length) {
    traceEl.textContent = "No tool calls on this turn.";
  } else {
    traceEl.innerHTML = trace
      .map((item) => {
        const compact = { ...item };
        delete compact.result;
        const isErr = item.status === "blocked" || item.status === "retrying" || item.ok === false || (item.errors && item.errors.length > 0);
        const isOk = item.verified === true || item.status === "resolved";
        const cls = isErr ? "err" : isOk ? "ok" : "";
        return `<div class="trace-item ${cls}"><strong>${escapeHtml(item.step)}</strong>: ${escapeHtml(JSON.stringify(compact))}</div>`;
      })
      .join("");
  }
}

function bindResultButtons() {
  document.querySelectorAll(".result-action[data-send]").forEach((btn) => {
    btn.disabled = isLoading;
    btn.addEventListener("click", () => {
      sendMessage(btn.dataset.send);
    });
  });
}

async function refreshUnifiedContext() {
  const resp = await fetch("/api/state");
  if (!resp.ok) return;
  const state = await resp.json();
  const snap = state.snapshot;

  const intent = latestChatData ? latestChatData.detected_intent : null;
  const resultsTitle = document.getElementById("results-title");
  const scopePill = document.getElementById("results-scope-pill");
  const resultsEl = document.getElementById("relevant-results");
  const bookingsTitle = document.getElementById("bookings-title");
  const bookingsEl = document.getElementById("relevant-bookings");

  const toolCalls = (latestChatData?.trace || []).filter((t) => t.step === "tool_call" && t.result);
  const lastSlotsCall = [...toolCalls].reverse().find((t) => t.tool === "get_available_slots");
  const lastDoctorsCall = [...toolCalls].reverse().find((t) => t.tool === "list_doctors");
  const lastFlowersCall = [...toolCalls].reverse().find((t) => t.tool === "list_flowers");

  if (intent === "clinic") {
    resultsTitle.textContent = "Clinic Doctors & Open Slots";
    scopePill.textContent = "Clinic";
    const docs = lastDoctorsCall?.result?.doctors?.length ? lastDoctorsCall.result.doctors : snap.doctors;
    const openSlots = lastSlotsCall?.result?.available_slots?.length
      ? lastSlotsCall.result.available_slots
      : snap.available_slots;
    resultsEl.innerHTML = renderDoctorItems(docs, openSlots);

    bookingsTitle.textContent = "Clinic Appointments";
    renderBookingsList(
      bookingsEl,
      snap.appointments.map((a) => ({
        id: a.booking_id,
        who: a.patient_name,
        detail: `${a.doctor_name} · ${a.date} at ${a.time_slot}`,
        status: a.status,
      }))
    );
  } else if (intent === "florist") {
    resultsTitle.textContent = "Florist Catalog & Live Stock";
    scopePill.textContent = "Florist";
    const flowers = lastFlowersCall?.result?.flowers?.length ? lastFlowersCall.result.flowers : snap.flowers;
    resultsEl.innerHTML = renderFlowerItems(flowers);

    bookingsTitle.textContent = "Flower Orders";
    renderBookingsList(
      bookingsEl,
      snap.flower_orders.map((o) => ({
        id: o.order_id,
        who: o.customer_name,
        detail: `${o.quantity}x ${o.flower_name} ($${o.total_price}) · ${o.delivery_date}`,
        status: o.status,
      }))
    );
  } else {
    resultsTitle.textContent = "Available Services";
    scopePill.textContent = "Unified";
    resultsEl.innerHTML =
      `<div class="section-divider">Clinic Doctors</div>` +
      renderDoctorItems(snap.doctors.slice(0, 2), snap.available_slots) +
      `<div class="section-divider">Florist Arrangements</div>` +
      renderFlowerItems(snap.flowers.slice(0, 2));

    bookingsTitle.textContent = "Recent Bookings & Orders";
    const combined = [
      ...snap.appointments.map((a) => ({
        id: a.booking_id,
        who: a.patient_name,
        detail: `Clinic · ${a.doctor_name} (${a.date} ${a.time_slot})`,
        status: a.status,
      })),
      ...snap.flower_orders.map((o) => ({
        id: o.order_id,
        who: o.customer_name,
        detail: `Florist · ${o.quantity}x ${o.flower_name} (${o.delivery_date})`,
        status: o.status,
      })),
    ];
    renderBookingsList(bookingsEl, combined);
  }

  bindResultButtons();
}

// --- Loading & Send Flow ---
function setLoadingState(loading) {
  isLoading = loading;
  chatInput.disabled = loading;
  sendBtn.disabled = loading;
  sendBtnText.textContent = loading ? "Thinking..." : "Send";
  document.querySelectorAll(".chip, .result-action, .starter-tile").forEach((el) => {
    el.disabled = loading;
  });
  const providerPill = document.getElementById("provider-pill");
  if (providerPill) {
    if (loading) {
      providerPill.textContent = "Gemini thinking...";
    } else if (providerPill.textContent === "Gemini thinking...") {
      providerPill.textContent = "Gemini Ready";
    }
  }
}

function showLoader() {
  const loader = document.createElement("div");
  loader.id = "ai-loader";
  loader.className = "msg assistant loader";
  loader.setAttribute("role", "status");
  loader.setAttribute("aria-live", "polite");
  loader.innerHTML = `
    <span class="spinner" aria-hidden="true"></span>
    <span>Assistant is thinking<span class="typing-dots"><span>.</span><span>.</span><span>.</span></span></span>
  `;
  chatLog.appendChild(loader);
  chatLog.scrollTop = chatLog.scrollHeight;
}

function removeLoader() {
  const existing = document.getElementById("ai-loader");
  if (existing) existing.remove();
}

async function sendMessage(text) {
  if (isLoading) return;
  lastFailedText = null;
  appendMessage("user", text, "You");
  chatInput.value = "";
  setLoadingState(true);
  showLoader();

  try {
    const resp = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: text,
        session_id: sessionId,
        runtime_env: "auto",
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.detail || `Server returned ${resp.status}`);
    }
    removeLoader();
    sessionId = data.session_id;
    latestChatData = data;

    const intentLabel =
      data.detected_intent === "clinic"
        ? "Clinic"
        : data.detected_intent === "florist"
        ? "Florist"
        : "Clarifying";
    const createdNow = (data.trace || []).some(
      (t) => t.step === "post_action_verification" && t.verified
    );
    appendMessage("assistant", data.reply, `Assistant · ${intentLabel}`, {
      receipt: createdNow ? data.last_booking : null,
    });

    updateIntentBadge(data.detected_intent, data.awaiting_intent_clarification);
    renderProgressCard(data);
    renderUnderTheHood(data);
    await refreshUnifiedContext();
  } catch (err) {
    removeLoader();
    lastFailedText = text;
    appendMessage("assistant", `Request error: ${err.message}`, "System Error", {
      isError: true,
      retryText: lastFailedText,
    });
  } finally {
    removeLoader();
    setLoadingState(false);
    chatInput.focus();
  }
}

chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const val = chatInput.value.trim();
  if (val) sendMessage(val);
});

chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    chatInput.value = "";
  }
});

document.querySelectorAll(".chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    sendMessage(btn.dataset.prompt);
  });
});

newSessionBtn.addEventListener("click", async () => {
  if (isLoading) return;
  if (sessionId) {
    await fetch("/api/session/reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId, runtime_env: "auto" }),
    });
  }
  sessionId = null;
  latestChatData = null;
  renderWelcomeHero();
  updateIntentBadge(null, false);
  renderProgressCard(null);
  renderUnderTheHood(null);
  await refreshUnifiedContext();
});

renderWelcomeHero();
refreshUnifiedContext();
