// Minimal chat client. All intelligence lives on the server.
const $ = (id) => document.getElementById(id);
// state.scope: what this conversation can serve ("auto" = every business, intent detected by the agent)
const state = { scope: null, sessionId: null, busy: false, turn: 0, active: null };

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Tiny, safe markdown: paragraphs, bullet lists, **bold**, `code`. */
function renderMarkdown(text) {
  const lines = escapeHtml(text).split('\n');
  let html = '';
  let inList = false;
  for (const raw of lines) {
    const line = raw.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
    const item = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
    if (item) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${item[1]}</li>`;
    } else {
      if (inList) { html += '</ul>'; inList = false; }
      if (line.trim()) html += `<p>${line}</p>`;
    }
  }
  if (inList) html += '</ul>';
  return html;
}

function addMessage(role, text, cls = '') {
  const el = document.createElement('div');
  el.className = `msg ${role} ${cls}`;
  if (role === 'assistant') el.innerHTML = renderMarkdown(text);
  else el.textContent = text;
  $('messages').appendChild(el);
  $('messages').scrollTop = $('messages').scrollHeight;
}

function chipFor(t) {
  const chip = document.createElement('span');
  chip.className = 'chip' + (t.isError ? ' err' : t.confirmation === 'pending' ? ' pending' : t.confirmation === 'executed' ? ' done' : '');
  chip.textContent = t.name + (t.confirmation === 'pending' ? ' · awaiting confirmation' : t.confirmation === 'executed' ? ' · executed' : t.isError ? ' · error' : '');
  return chip;
}

function addToolChips(trace) {
  if (!trace?.length) return;
  const wrap = document.createElement('div');
  wrap.className = 'tool-chips';
  trace.forEach((t) => wrap.appendChild(chipFor(t)));
  $('messages').appendChild(wrap);
}

function addTrace(trace) {
  if (!trace?.length) return;
  state.turn += 1;
  const label = document.createElement('div');
  label.className = 'turn';
  label.textContent = `Turn ${state.turn}`;
  $('trace').appendChild(label);
  for (const t of trace) {
    const d = document.createElement('details');
    const status = t.isError ? '❌ error' : t.confirmation === 'pending' ? '⏳ awaiting confirmation' : t.confirmation === 'executed' ? '✅ executed' : `✓${t.durationMs != null ? ` ${t.durationMs}ms` : ''}`;
    const biz = t.environment ?? envOfTool(t.name);
    d.innerHTML = `<summary><span>${escapeHtml(t.name)}</span>${state.scope?.multi && biz ? `<span class="muted small">${escapeHtml(biz)}</span>` : ''}<span class="status">${status}</span></summary>
      <div class="small muted">input</div><pre>${escapeHtml(JSON.stringify(t.input, null, 2))}</pre>
      <div class="small muted">result</div><pre>${escapeHtml(JSON.stringify(t.output, null, 2))}</pre>`;
    $('trace').appendChild(d);
  }
  $('trace').scrollTop = $('trace').scrollHeight;
}

function setBusy(busy) {
  state.busy = busy;
  $('send').disabled = busy;
  $('input').disabled = busy;
  document.querySelectorAll('#suggestions button, #confirm-bar button').forEach((b) => (b.disabled = busy));
  const existing = document.querySelector('.typing');
  if (busy && !existing) {
    const el = document.createElement('div');
    el.className = 'typing';
    el.textContent = `${activeBusiness()?.assistantName ?? 'The assistant'} is working…`;
    $('messages').appendChild(el);
    $('messages').scrollTop = $('messages').scrollHeight;
  } else if (!busy && existing) existing.remove();
}

async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Request failed (${res.status})`);
  return data;
}

async function send(text) {
  text = text.trim();
  if (!text || state.busy) return;
  addMessage('user', text);
  $('suggestions').innerHTML = '';
  $('confirm-bar').hidden = true;
  setBusy(true);
  try {
    const res = await api('/api/chat', { sessionId: state.sessionId, message: text, environment: state.scope.id });
    state.sessionId = res.sessionId;
    localStorage.setItem(storageKey(), res.sessionId);
    setBusy(false);
    addToolChips(res.trace);
    addTrace(res.trace);
    addMessage('assistant', res.reply, res.status === 'error' ? 'error' : '');
    $('confirm-bar').hidden = !res.pendingConfirmation;
    setActive(res.activeEnvironment);
  } catch (err) {
    setBusy(false);
    addMessage('assistant', `⚠️ ${err.message}`, 'error');
  }
  $('input').focus();
}

const envOfTool = (name) => state.scope?.businesses.find((b) => b.tools.some((t) => t.name === name))?.id;
const storageKey = () => `session:${state.scope.id}`;
const activeBusiness = () => state.scope.businesses.find((b) => b.id === state.active) ?? (state.scope.multi ? null : state.scope.businesses[0]);

/** Show which business the agent is currently acting for (detected by the agent, not chosen by the user). */
function setActive(envId) {
  state.active = envId ?? (state.scope.multi ? null : state.scope.businesses[0].id);
  const biz = activeBusiness();
  document.body.dataset.env = biz?.id ?? '';
  $('active-business').textContent = state.scope.multi
    ? (biz ? `Helping with: ${biz.businessName} · ${biz.assistantName}` : 'Listening — tell me what you need')
    : '';
}

function renderSuggestions() {
  $('suggestions').innerHTML = '';
  for (const p of state.scope.samplePrompts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = p;
    b.onclick = () => send(p);
    $('suggestions').appendChild(b);
  }
}

async function restoreOrStart() {
  $('messages').innerHTML = '';
  $('trace').innerHTML = '';
  $('confirm-bar').hidden = true;
  state.turn = 0;
  setActive(null);
  state.sessionId = localStorage.getItem(storageKey());
  if (state.sessionId) {
    try {
      const s = await api(`/api/sessions/${state.sessionId}`);
      if (s.environment === state.scope.id && s.transcript.length) {
        addMessage('assistant', state.scope.greeting);
        let pendingTrace = [];
        for (const item of s.transcript) {
          if (item.type === 'message') {
            if (item.role === 'assistant') { addToolChips(pendingTrace); addTrace(pendingTrace); pendingTrace = []; }
            addMessage(item.role, item.text);
          } else if (item.type === 'tool_call') {
            pendingTrace.push({ name: item.name, input: item.input, id: item.id });
          } else if (item.type === 'tool_result') {
            const t = pendingTrace.find((x) => x.id === item.id);
            if (t) Object.assign(t, { output: item.output, isError: item.isError, confirmation: item.output?.status === 'awaiting_confirmation' ? 'pending' : item.output?.status === 'confirmed' ? 'executed' : undefined });
          }
        }
        $('confirm-bar').hidden = !s.pendingConfirmation;
        setActive(s.activeEnvironment);
        return;
      }
    } catch { /* session gone: start fresh */ }
  }
  state.sessionId = null;
  addMessage('assistant', state.scope.greeting);
  renderSuggestions();
}

async function init() {
  const data = await api('/api/environments');
  $('llm-name').textContent = data.llm.startsWith('local')
    ? 'Local mode: rule-based, no AI model or API key. Set ANTHROPIC_API_KEY to use Claude.'
    : `LLM: ${data.llm}`;
  // One assistant for all businesses by default. ?env=clinic pins a single business (optional).
  const requested = new URL(location.href).searchParams.get('env');
  state.scope = data.scopes.find((s) => s.id === requested) ?? data.scopes.find((s) => s.id === data.default);
  $('business-name').textContent = state.scope.title;
  $('business-desc').textContent = state.scope.description;
  document.title = state.scope.title;
  await restoreOrStart();

  $('composer').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('input').value;
    $('input').value = '';
    send(text);
  });
  $('new-chat').onclick = () => {
    localStorage.removeItem(storageKey());
    restoreOrStart();
  };
  document.querySelectorAll('#confirm-bar button').forEach((b) => (b.onclick = () => send(b.dataset.say)));
}

init().catch((err) => addMessage('assistant', `⚠️ Could not load: ${err.message}`, 'error'));
