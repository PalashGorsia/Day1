export function renderWebUi(provider: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Interactive Multi-Tool AI Agent</title>
  <style>
    :root {
      --bg: #0f172a;
      --panel: #1e293b;
      --border: #334155;
      --text: #f8fafc;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --green: #34d399;
      --amber: #fbbf24;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      height: 100vh;
      display: flex;
      flex-direction: column;
    }
    header {
      padding: 14px 20px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: #0b1220;
    }
    header h1 { margin: 0; font-size: 17px; font-weight: 600; }
    .badge {
      font-size: 12px;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(56, 189, 248, 0.15);
      color: var(--accent);
      border: 1px solid rgba(56, 189, 248, 0.35);
    }
    .grid {
      flex: 1;
      display: grid;
      grid-template-columns: 1.3fr 1fr;
      min-height: 0;
    }
    .chat-pane {
      display: flex;
      flex-direction: column;
      border-right: 1px solid var(--border);
      min-height: 0;
    }
    .chips {
      padding: 10px 16px;
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      border-bottom: 1px solid var(--border);
      background: #131c31;
    }
    .chip {
      background: var(--panel);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 5px 11px;
      font-size: 12px;
      cursor: pointer;
    }
    .chip:hover { border-color: var(--accent); color: var(--accent); }
    .messages {
      flex: 1;
      overflow-y: auto;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .msg {
      max-width: 82%;
      padding: 10px 14px;
      border-radius: 12px;
      font-size: 14px;
      line-height: 1.45;
      white-space: pre-wrap;
    }
    .msg.user {
      align-self: flex-end;
      background: #0284c7;
      color: white;
    }
    .msg.agent {
      align-self: flex-start;
      background: var(--panel);
      border: 1px solid var(--border);
    }
    form {
      display: flex;
      gap: 8px;
      padding: 12px 16px;
      border-top: 1px solid var(--border);
      background: #0b1220;
    }
    input {
      flex: 1;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--panel);
      color: var(--text);
      font-size: 14px;
      outline: none;
    }
    input:focus { border-color: var(--accent); }
    button {
      padding: 10px 16px;
      border-radius: 8px;
      border: none;
      background: var(--accent);
      color: #082f49;
      font-weight: 600;
      cursor: pointer;
    }
    button.secondary {
      background: transparent;
      color: var(--muted);
      border: 1px solid var(--border);
      margin-left: 8px;
    }
    .side-pane {
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .section {
      flex: 1;
      padding: 14px 16px;
      overflow-y: auto;
      border-bottom: 1px solid var(--border);
    }
    .section:last-child { border-bottom: none; }
    .section h2 {
      margin: 0 0 10px 0;
      font-size: 13px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
    }
    .tool-card {
      background: #0b1220;
      border: 1px solid var(--border);
      border-left: 3px solid var(--amber);
      border-radius: 8px;
      padding: 10px;
      margin-bottom: 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
    }
    .tool-name { color: var(--amber); font-weight: 700; margin-bottom: 4px; }
    pre {
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      color: var(--green);
    }
    @media (max-width: 900px) {
      .grid { grid-template-columns: 1fr; grid-template-rows: 1fr 1fr; }
      .chat-pane { border-right: none; border-bottom: 1px solid var(--border); }
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Interactive AI Agent (Replacing Static Forms with Tool Calling)</h1>
    </div>
    <div>
      <span class="badge" id="providerBadge">Provider: ${provider}</span>
      <button class="secondary" id="resetBtn" type="button">Reset Chat</button>
    </div>
  </header>

  <div class="grid">
    <section class="chat-pane">
      <div class="chips">
        <button class="chip" data-text="I want to book a teeth cleaning">Book teeth cleaning</button>
        <button class="chip" data-text="Check clinic slots for tomorrow">Check tomorrow's slots</button>
        <button class="chip" data-text="Send red roses to Priya at 42 Park Street">Order florist bouquet</button>
        <button class="chip" data-text="Show all clinic appointments">Show appointments</button>
        <button class="chip" data-text="Show all flower orders">Show flower orders</button>
      </div>
      <div class="messages" id="messages">
        <div class="msg agent">Hi! Instead of filling a web form, just tell me what you need — I can book/check/cancel clinical appointments or place florist orders.</div>
      </div>
      <form id="chatForm">
        <input id="chatInput" type="text" placeholder="Type your request (e.g. Book a cleaning for Amit tomorrow at 11:00)..." autocomplete="off" />
        <button type="submit">Send</button>
      </form>
    </section>

    <aside class="side-pane">
      <div class="section">
        <h2>Tool Calls (Intent Routing Trace)</h2>
        <div id="toolTrace"><span style="color: var(--muted); font-size: 13px;">No tool calls yet. Start chatting!</span></div>
      </div>
      <div class="section">
        <h2>Live Database (data/db.json)</h2>
        <pre id="dbView">{}</pre>
      </div>
    </aside>
  </div>

  <script>
    const messagesEl = document.getElementById('messages');
    const toolTraceEl = document.getElementById('toolTrace');
    const dbViewEl = document.getElementById('dbView');
    const chatForm = document.getElementById('chatForm');
    const chatInput = document.getElementById('chatInput');
    const resetBtn = document.getElementById('resetBtn');

    function appendMessage(role, text) {
      const div = document.createElement('div');
      div.className = 'msg ' + role;
      div.textContent = text;
      messagesEl.appendChild(div);
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    function renderTools(logs) {
      if (!logs || !logs.length) return;
      if (toolTraceEl.textContent.includes('No tool calls yet')) {
        toolTraceEl.innerHTML = '';
      }
      for (const log of logs) {
        const card = document.createElement('div');
        card.className = 'tool-card';
        card.innerHTML =
          '<div class="tool-name">fn: ' + log.toolName + '</div>' +
          '<div>args: ' + JSON.stringify(log.arguments) + '</div>' +
          '<div style="color:#34d399;margin-top:4px;">result: ' + JSON.stringify(log.result) + '</div>';
        toolTraceEl.prepend(card);
      }
    }

    async function refreshDb() {
      const res = await fetch('/api/db');
      const data = await res.json();
      dbViewEl.textContent = JSON.stringify(data, null, 2);
    }

    async function sendMessage(text) {
      appendMessage('user', text);
      chatInput.value = '';
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text })
      });
      const data = await res.json();
      if (data.error) {
        appendMessage('agent', 'Error: ' + data.error);
        return;
      }
      appendMessage('agent', data.reply);
      renderTools(data.toolLogs);
      await refreshDb();
    }

    chatForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = chatInput.value.trim();
      if (!text) return;
      await sendMessage(text);
    });

    document.querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => sendMessage(btn.dataset.text));
    });

    resetBtn.addEventListener('click', async () => {
      await fetch('/api/reset', { method: 'POST' });
      messagesEl.innerHTML = '<div class="msg agent">Conversation reset. Ask me to book a clinic appointment or order flowers!</div>';
      toolTraceEl.innerHTML = '<span style="color: var(--muted); font-size: 13px;">No tool calls yet. Start chatting!</span>';
    });

    refreshDb();
  </script>
</body>
</html>`
}
