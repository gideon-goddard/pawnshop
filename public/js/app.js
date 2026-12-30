// Pawnshop frontend — chat-first UI, wired to the game API.
// Milestone 10: complete UI integration.

const API_BASE = '';

let state = null;
let lastError = null;
let serverLogs = []; // server-side diagnostic log buffer for diagnostics panel
let chat = []; // {who, text, role} player/customer chat messages shown in transcript
let submitHandler = null; // stable reference so listeners don't accumulate

function $(id) { return document.getElementById(id); }

async function api(path, { method = 'GET', body } = {}, retries = 3) {
  const opts = { method };
  if (body) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(body);
  }
  let delay = 1000;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${API_BASE}/api${path}`, opts);
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        const status = res.status;
        const retryable = status === 429 || (status >= 500 && status < 600);
        if (retryable && attempt < retries) {
          await new Promise((r) => setTimeout(r, delay));
          delay = Math.min(delay * 2, 8000);
          continue;
        }
        throw new Error(err.error || `Request failed: ${status}`);
      }
      return res.json();
    } catch (err) {
      if (attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 8000);
    }
  }
}

async function fetchLogs() {
  try {
    const d = await api('/logs');
    serverLogs = d && d.logs ? d.logs : [];
  } catch (_) {
    // ignore; logs are optional diagnostics
  }
}

async function loadGame() {
  try {
    state = await api('/game');
  } catch (err) {
    state = null; // no game yet
  }
  await fetchLogs();
  render();
}

async function newGame() {
  try {
    state = await api('/new-game', { method: 'POST' });
    lastError = null;
  } catch (err) {
    lastError = err.message;
  }
  await fetchLogs();
  render();
}

async function saveGame() {
  try {
    const save = await api('/save', { method: 'POST' });
    const blob = new Blob([JSON.stringify(save, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pawnshop-save.json';
    a.click();
    URL.revokeObjectURL(url);
    lastError = null;
  } catch (err) {
    lastError = err.message;
  }
  render();
}

async function loadSave(file) {
  try {
    const text = await file.text();
    const save = JSON.parse(text);
    state = await api('/load', { method: 'POST', body: save });
    lastError = null;
  } catch (err) {
    lastError = err.message;
  }
  render();
}

async function setState(result) {
  if (result && result.state) state = result.state;
  else if (result) state = result;
  lastError = null;
}

async function arriveCustomer() {
  try {
    // Waiting for a customer consumes a random number of ticks when business is slow.
    setState(await api('/customer/wait', { method: 'POST' }));
    const waitResult = await api('/customer/arrive', { method: 'POST' });
    setState(waitResult);
    // If the server reported waitedTicks, surface it as a system message.
    if (waitResult && waitResult.waitedTicks && waitResult.waitedTicks > 0) {
      chat.push({
        who: 'System',
        text: `You waited ${waitResult.waitedTicks} tick${waitResult.waitedTicks === 1 ? '' : 's'} for business to pick up.`,
        role: 'system',
      });
    }
    lastError = null;
  } catch (err) {
    lastError = err.message;
    // Never drop state on failure.
    try { state = await api('/game'); } catch (_) { /* keep existing state */ }
  }
  await fetchLogs();
  render();
}

async function negotiateAction(action, offer) {
  try {
    const result = await api('/negotiate/action', {
      method: 'POST',
      body: { action, offer },
    });
    setState(result);
    if (result.acquired) {
      state = await api('/game');
    }
    lastError = null;
  } catch (err) {
    lastError = err.message;
    // Never drop state on failure.
    try { state = await api('/game'); } catch (_) { /* keep existing state */ }
  }
  render();
}

async function sendPlayerMessage(text) {
  if (sending) return; // ignore sends while one is already in flight
  sending = true;
  render();
  try {
    // Self-healing: if a customer is present but no negotiation is open,
    // (re)start one. This recovers from stale/cached client state.
    if (state && state.currentCustomer && !state.negotiation) {
      const started = await api('/negotiate/start', { method: 'POST' });
      setState(started);
      render();
    }
    // Optimistic: show the player's message immediately.
    chat.push({ who: 'player', text, role: 'player' });
    render();

    const result = await api('/player/message', {
      method: 'POST',
      body: { message: text },
    });
    setState(result);
    if (result.customer) {
      chat.push({ who: result.customer.customer, text: result.customer.message, role: 'customer' });
    }
    lastError = null;
    pendingRetryMessage = null;
  } catch (err) {
    lastError = err.message;
    pendingRetryMessage = text; // offer a manual retry once backoff is exhausted
    // Never drop state to null on failure: keep whatever state we have.
    try {
      state = await api('/game');
    } catch (_) {
      // keep existing state on failure
    }
  } finally {
    sending = false;
    render();
  }
}

async function retrySend() {
  const text = pendingRetryMessage;
  if (!text || sending) return;
  pendingRetryMessage = null;
  lastError = null;
  render();
  await sendPlayerMessage(text);
}

async function kickOut() {
  try {
    // Requests a pending confirmation; the player must explicitly confirm.
    setState(await api('/customer/kick', { method: 'POST' }));
  } catch (err) {
    lastError = err.message;
    // Never drop state on failure.
    try { state = await api('/game'); } catch (_) { /* keep existing state */ }
  }
  render();
}

async function confirmKick() {
  try {
    setState(await api('/confirm', { method: 'POST', body: { action: 'kick' } }));
  } catch (err) {
    lastError = err.message;
    // Never drop state on failure.
    try { state = await api('/game'); } catch (_) { /* keep existing state */ }
  }
  render();
}

async function cancelKick() {
  try {
    setState(await api('/cancel', { method: 'POST' }));
  } catch (err) {
    lastError = err.message;
    // Never drop state on failure.
    try { state = await api('/game'); } catch (_) { /* keep existing state */ }
  }
  render();
}

async function confirmAccept() {
  try {
    setState(await api('/confirm', { method: 'POST', body: { action: 'accept' } }));
  } catch (err) {
    lastError = err.message;
    // Never drop state on failure.
    try { state = await api('/game'); } catch (_) { /* keep existing state */ }
  }
  render();
}

async function buybackItem(itemId, offer) {
  try {
    const cust = state.currentCustomer;
    const result = await api('/customer/buyback', {
      method: 'POST',
      body: { itemId, offer, customerId: cust.id },
    });
    setState(result);
    if (result.bought) {
      chat.push({
        who: cust ? cust.name : 'Customer',
        text: `I'll buy the ${result.bought.color} ${result.bought.shape} for $${result.price}.`,
        role: 'customer',
      });
    }
    lastError = null;
  } catch (err) {
    lastError = err.message;
    // Never drop state on failure.
    try { state = await api('/game'); } catch (_) { /* keep existing state */ }
  }
  render();
}

async function tick() {
  try {
    const result = await api('/tick', { method: 'POST' });
    setState(result);
    lastError = null;
    if (result.liquidation?.sold) {
      showSystem(`${result.liquidation.item.color} ${result.liquidation.item.shape} liquidated for $${result.liquidation.price}.`);
    }
  } catch (err) {
    lastError = err.message;
    // Never drop state on failure.
    try { state = await api('/game'); } catch (_) { /* keep existing state */ }
  }
  render();
}

async function closeDay() {
  try {
    setState(await api('/close-day', { method: 'POST' }));
  } catch (err) {
    lastError = err.message;
    // Never drop state on failure.
    try { state = await api('/game'); } catch (_) { /* keep existing state */ }
  }
  render();
}

async function newDay() {
  try {
    state = await api('/new-day', { method: 'POST' });
    lastError = null;
  } catch (err) {
    lastError = err.message;
    // Never drop state on failure.
    try { state = await api('/game'); } catch (_) { /* keep existing state */ }
  }
  render();
}

// ---------- Rendering ----------
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function formatItem(item) {
  return `${emojiOf(item.color)} ${item.color} ${emojiOf(item.shape)} ${item.shape}`;
}

function emojiOf(kind, id) {
  if (kind === 'color') return { GREEN: '🟩', BLUE: '🟦', RED: '🟥' }[id] || '⬜';
  return { CUBE: '🧊', SPHERE: '🔵', PYRAMID: '🔺' }[id] || '⬛';
}

function render() {
  fetchLogs();
  const app = $('app');
  // Always render the full page structure so elements are never destroyed
  // (which would break focus, event listeners, and lookups like $('cash')).
  app.innerHTML = `
    <header>
      <h1>Pawnshop</h1>
      <div id="shop-status">
        <span id="cash">Cash: $0</span>
        <span id="day">Day: 1</span>
        <span id="ticks">Ticks: 0</span>
        <span id="rent">Rent: $0</span>
      </div>
    </header>
    <main>
      <aside id="inventory">
        <h2>Inventory</h2>
        <div id="demand-indicators" class="panel"></div>
        <div id="inventory-list" class="panel"></div>
      </aside>
      <section id="conversation">
        <div id="customer-info">
          <span id="customer-name"></span>
          <span id="customer-state"></span>
        </div>
        <div id="transcript"></div>
        <form id="input-form">
          <input id="message-input" type="text" placeholder="Say something..." />
          <button type="submit" id="send-btn" class="primary">Send</button>
          <button type="button" id="kick-btn">Kick out</button>
          <div id="sending-indicator" class="sending-indicator" style="display:none">Waiting for customer...</div>
        </form>
      </section>
    </main>
    <aside id="controls">
      <h2>Save / Load</h2>
      <div class="button-row">
        <button id="new-game" class="primary">New game</button>
        <button id="export-save">Export save</button>
      </div>
      <div class="button-row">
        <input id="import-file" type="file" accept=".json" />
        <button id="import-save">Import save</button>
      </div>
      <h3 style="margin-top:1rem;font-size:0.8rem;">Logs</h3>
      <div id="log-panel" style="font-family:monospace;font-size:0.7rem;line-height:1.1;background:#0b0b0b;color:#888;padding:0.5rem;border-radius:0.4rem;max-height:200px;overflow:auto;"></div>
    </aside>
  `;

  if (!state) {
    const transcript = $('transcript');
    transcript.innerHTML = '<div class="msg system">No game in progress.</div>';
    $('customer-name').textContent = 'No customer';
    $('customer-state').textContent = '';
    $('message-input').disabled = true;
    $('kick-btn').disabled = true;
    document.getElementById('new-game')?.addEventListener('click', () => { newGame(); });
    document.getElementById('export-save')?.addEventListener('click', saveGame);
    document.getElementById('import-save')?.addEventListener('click', () => {
      const file = $('import-file')?.files?.[0];
      if (!file) return;
      loadSave(file);
    });
    return;
  }

  const cust = state.currentCustomer;
  const neg = state.negotiation;

  document.title = cust ? `Pawnshop — ${cust.name}` : 'Pawnshop';

  // Shop status bar.
  $('cash').textContent = `Cash: $${state.cash}`;
  $('day').textContent = `Day: ${state.day}`;
  $('ticks').textContent = `Ticks: ${state.ticks}`;
  $('rent').textContent = `Rent: $${state.rent}`;
  // Demand indicators — per-attribute current demand (README §3).
  const di = $('demand-indicators');
  if (di) {
    const rows = [];
    for (const ref of Object.keys(state.market?.demand || {})) {
      const [kind, id] = ref.split(':');
      rows.push(`<div style="font-size:0.75rem;">${emojiOf(kind, id)} ${id}: ${state.market.demand[ref]}</div>`);
    }
    di.innerHTML = '<strong>Demand</strong><div style="font-size:0.65rem;color:var(--muted);margin-top:0.25rem;">' + rows.join('') + '</div>';
  }

  // Inventory list — derived from individual item records (README §3).
  const il = $('inventory-list');
  if (il) {
    if (!state.inventory || state.inventory.length === 0) {
      il.innerHTML = '<strong>Inventory</strong><div style="font-size:0.75rem;color:var(--muted);margin-top:0.25rem;">(empty)</div>';
    } else {
      const items = state.inventory.map((item) => {
        return `<div style="font-size:0.75rem;margin:0.25rem 0;">${formatItem(item)}</div>`;
      }).join('');
      il.innerHTML = `<strong>Inventory</strong> (${state.inventory.length})<div style="font-size:0.65rem;color:var(--muted);margin-top:0.25rem;">${items}</div>`;
    }
  }

  // Customer info.
  const nameEl = $('customer-name');
  const stateEl = $('customer-state');
  if (cust) {
    const returning = (cust.visits || 0) > 1;
    nameEl.textContent = cust.name + (returning ? ' (returning)' : '');
    stateEl.textContent = `${cust.personality} · urgency ${cust.circumstances?.urgency ?? '?'}` + (returning ? ` · visit #${cust.visits}` : '');
  } else {
    nameEl.textContent = 'No customer';
    stateEl.textContent = '';
  }

  // Transcript.
  const transcript = $('transcript');
  transcript.innerHTML = '';
  const messages = buildMessages();
  for (const m of messages) {
    const div = document.createElement('div');
    div.className = `msg ${m.role}`;
    div.innerHTML = `<strong>${m.who}:</strong> ${escapeHtml(m.text)}`;
    transcript.appendChild(div);
  }
  transcript.scrollTop = transcript.scrollHeight;

  // Customer details / negotiation controls.
  const custInfo = document.createElement('div');
  custInfo.id = 'customer-details';

  const interactive = !(state.closed || state.bankrupt) && state.ticks < state.dailyAllowance;
  // An open negotiation continues even after the daily allowance is exhausted
  // (README §4). The input stays enabled while it's the player's turn regardless
  // of allowance; only starting brand-new interactions requires allowance.
  const canType = !(state.closed || state.bankrupt) && cust && neg && neg.status === 'open' && neg.turn === 'player';
  $('message-input').disabled = !canType;

  if (cust && !neg) {
    const itemLine = cust.offeringItem
      ? `<div><strong>Offering:</strong> ${formatItem(cust.offeringItem)} <span style="color:var(--accent)">asking $${cust.askingPrice}</span></div>`
      : '<div><strong>Offering:</strong> (no item)</div>';
    custInfo.innerHTML = itemLine;
    $('kick-btn').style.display = 'inline-block';
    $('kick-btn').disabled = !interactive || !cust;
  } else if (cust && neg) {
    let itemLine = '';
    if (neg.item) {
      itemLine = `<div><strong>Item:</strong> ${formatItem(neg.item)} · asking $${neg.askingPrice}</div>`;
    }
    let actionHtml = '';
    if (neg.status === 'open' && neg.turn === 'player') {
      $('input-form').style.display = 'flex';
      $('kick-btn').style.display = 'inline-block';
      const retryBtn = pendingRetryMessage
        ? `<button id="btn-retry" class="primary" style="margin-left:0.4rem">Retry send</button>`
        : '';
      actionHtml = `
        <div style="margin:0.5rem 0;color:var(--muted);font-size:0.85rem;">
          Type your reply below — e.g. “How about $20?”
          ${retryBtn}
        </div>`;
    } else if (neg.status === 'open' && neg.turn === 'customer') {
      $('input-form').style.display = 'flex';
      $('kick-btn').style.display = 'inline-block';
      actionHtml = `<div style="font-style:italic;color:var(--muted)">Waiting for ${cust.name} to respond...</div>`;
    } else if (neg.status === 'accepted') {
      $('input-form').style.display = 'flex';
      $('kick-btn').style.display = 'inline-block';
      actionHtml = `<div style="color:var(--success)">Accepted — item purchased for $${neg.finalPrice}.</div>`;
    } else if (neg.status === 'rejected') {
      $('input-form').style.display = 'none';
      $('kick-btn').style.display = 'inline-block';
      actionHtml = `<div style="color:var(--error)">Offer rejected.</div>`;
    } else if (neg.status === 'walked_away') {
      $('input-form').style.display = 'none';
      $('kick-btn').style.display = 'none';
      actionHtml = `<div style="color:var(--error)">Customer walked away.</div>`;
    } else if (neg.status === 'abandoned') {
      $('input-form').style.display = 'none';
      $('kick-btn').style.display = 'none';
      actionHtml = `<div style="color:var(--muted)">Negotiation ended.</div>`;
    }
    // Confirmation prompt for destructive actions.
    if (state.pendingConfirm) {
      const isKick = state.pendingConfirm.type === 'kick';
      const target = isKick ? state.pendingConfirm.customerId : negotiation.currentOffer;
      custInfo.innerHTML = `
        <div style="color:var(--warning);font-weight:600;margin-bottom:0.5rem;">
          ${isKick ? `Kick out ${target}?` : `Accept the customer's offer of $${target}?`}
        </div>
        <button id="btn-confirm" class="primary" style="margin-right:0.4rem">Confirm</button>
        <button id="btn-cancel" class="primary" style="background:var(--border);color:var(--fg)">Cancel</button>
      `;
      $('input-form').style.display = 'none';
      $('kick-btn').style.display = 'none';
    } else {
      custInfo.innerHTML = itemLine + actionHtml;
    }
  } else {
    custInfo.innerHTML = '<button id="btn-arrive" class="primary">Wait for customer</button>';
    $('input-form').style.display = 'flex';
    $('kick-btn').style.display = 'none';
  }

  const existing = document.querySelector('#customer-details');
  if (existing) existing.replaceWith(custInfo);
  else {
    const info = $('customer-info');
    info?.parentNode?.insertBefore(custInfo, info.nextSibling);
  }

  document.getElementById('btn-arrive')?.addEventListener('click', () => arriveCustomer());

  // Error banner.
  document.querySelector('#error-banner')?.remove();
  if (lastError) {
    const banner = document.createElement('div');
    banner.id = 'error-banner';
    banner.style.cssText = 'color:var(--error);background:rgba(220,38,38,0.15);border:1px solid var(--error);padding:0.5rem 0.75rem;border-radius:0.5rem;margin-bottom:0.75rem;font-size:0.85rem;';
    banner.textContent = lastError;
    custInfo.parentNode?.insertBefore(banner, custInfo);
  }

  // Diagnostic log panel so you can see exactly what's happening server-side.
  const lp = document.getElementById('log-panel');
  if (lp) {
    lp.innerHTML = serverLogs
      .slice(-12)
      .map((e) => '<div style="font-size:0.72rem;line-height:1.2;">[' + e.t + '] ' + escapeHtml(e.m) + '</div>')
      .join('');
    lp.scrollTop = lp.scrollHeight;
  }

  // Attach dynamic button listeners (fresh each render).
  document.getElementById('new-game')?.addEventListener('click', newGame);
  document.getElementById('export-save')?.addEventListener('click', saveGame);
  document.getElementById('import-save')?.addEventListener('click', () => {
    const file = $('import-file')?.files?.[0];
    if (!file) return;
    loadSave(file);
  });
  document.getElementById('btn-retry')?.addEventListener('click', retrySend);
  document.getElementById('btn-confirm')?.addEventListener('click', () => {
    if (state.pendingConfirm?.type === 'kick') confirmKick();
    else if (state.pendingConfirm?.type === 'accept') confirmAccept();
  });
  document.getElementById('btn-cancel')?.addEventListener('click', cancelKick);

  // Re-focus the input so typing works immediately after every re-render,
  // especially on mobile where the keyboard dismisses on submit.
  // Keep the input focused during an open negotiation so typing always works,
  // regardless of whose turn it is.
  if (interactive && cust && neg && neg.status === 'open') {
    $('message-input')?.focus();
  }

  // Attach input submit listener (fresh each render).
  const form = $('input-form');
  if (form) {
    if (submitHandler) form.removeEventListener('submit', submitHandler);
    submitHandler = async (e) => {
      e.preventDefault();
      const input = $('message-input');
      if (!input.value.trim()) return;
      const text = input.value.trim();
      input.value = '';
      await sendPlayerMessage(text);
    };
    form.addEventListener('submit', submitHandler);
  }
}

function buildMessages() {
  const msgs = [];
  const events = state.eventLog?.slice(-8) ?? [];
  for (const e of events) {
    if (e.type === 'game_start') {
      msgs.push({ role: 'system', who: 'System', text: 'New game started.' });
    } else if (e.type === 'item_purchased') {
      msgs.push({ role: 'system', who: 'System', text: `Purchased ${e.color} ${e.shape} for $${e.price} from ${e.customerId}.` });
    } else if (e.type === 'item_sold') {
      msgs.push({ role: 'system', who: 'System', text: `Sold ${e.color} ${e.shape} to ${e.buyer} for $${e.price}.` });
    } else if (e.type === 'customer_kicked') {
      msgs.push({ role: 'system', who: 'System', text: `Customer ${e.customerId} was kicked out.` });
    } else if (e.type === 'customer_visit') {
      msgs.push({ role: 'system', who: 'System', text: `${e.customerId} arrived.` });
    }
  }
  // Player/customer chat messages appear interleaved in the transcript.
  for (const c of chat.slice(-8)) {
    msgs.push({ role: c.role, who: c.who, text: c.text });
  }
  return msgs;
}

function showSystem(text) {
  const transcript = $('transcript');
  const div = document.createElement('div');
  div.className = 'msg system';
  div.textContent = text;
  transcript.appendChild(div);
  transcript.scrollTop = transcript.scrollHeight;
}

loadGame();
