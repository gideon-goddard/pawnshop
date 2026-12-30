// Pawnshop frontend — chat-first UI, wired to the game API.

const API_BASE = '';

let state = null;
let lastError = null;
let serverLogs = [];
let chat = []; // {who, text, role} player/customer/chat messages
let sending = false;
let pendingRetryMessage = null;
let pendingCustomerRetry = false;
let voice = null; // SpeechRecognition instance
let voiceListening = false;
let voiceSupported = typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
let autoVoice = voiceSupported; // hands-free: start listening on every player turn
let voiceAutoKey = null; // negotiation item+offer we already auto-started for
let advanceTimer = null; // debounced leave-customer timer
let arriveTimer = null; // debounced arrive-customer timer
let shellMounted = false;
function $(id) { return document.getElementById(id); }

async function api(path, { method = 'GET', body } = {}, retries = 3) {
  const opts = { method };
  if (body !== undefined) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(body);
  }
  let delay = 1000;
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(`${API_BASE}/api${path}`, opts);
    } catch (networkErr) {
      if (attempt >= retries) throw networkErr;
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 8000);
      continue;
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({ error: res.statusText }));
      // Do not auto-retry 504 timeouts — the server already waited the full LLM timeout.
      const retryable = res.status === 429 || res.status === 502 || res.status === 503;
      if (retryable && attempt < retries) {
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(delay * 2, 8000);
        continue;
      }
      const err = new Error(data.error || `Request failed: ${res.status}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }

    return res.json();
  }
}

async function fetchLogs() {
  try {
    const d = await api('/logs', {}, 0);
    serverLogs = d && Array.isArray(d.logs) ? d.logs : [];
  } catch (_) {
    // Logs are optional diagnostics.
  }
}

let itemValues = []; // {id, color, shape, acquisitionPrice, resaleValue, margin}
let negotiationValue = null; // {value, margin, offer, item}
let negotiationValueKey = null; // item id + current offer, to avoid refetch/render loop

async function fetchValues() {
  if (!state) return;
  try {
    const d = await api('/inventory/values', {}, 0);
    itemValues = (d && d.values) || [];
  } catch (_) {
    // Values are optional diagnostics.
  }
}


async function fetchNegotiationValue() {
  if (!state) return;
  const neg = state.negotiation;
  if (!neg || neg.status !== 'open' || !neg.item) {
    negotiationValue = null;
    negotiationValueKey = null;
    return;
  }
  const key = `${neg.item.id}:${neg.currentOffer}`;
  if (key === negotiationValueKey) return; // already have this value
  negotiationValueKey = key;
  try {
    const d = await api('/negotiation/value', {}, 0);
    negotiationValue = d && d.value != null ? d : null;
    // Re-render once the value loads so the margin appears on the first offer.
    render();
  } catch (_) {
    // Optional diagnostics.
  }
}

function setState(result) {
  if (result && result.state) state = result.state;
  else if (result) state = result;
  lastError = null;
}

function addChat(who, text, role) {
  chat.push({ who, text, role });
}

function announceLiquidation(liq) {
  if (liq && liq.sold && liq.item) {
    addChat('System', `Liquidated ${liq.item.color} ${liq.item.shape} for $${liq.price}.`, 'system');
  }
}

async function refreshStateAfterError() {
  try {
    state = await api('/game', {}, 0);
  } catch (_) {
    // Keep existing state on failure.
  }
}

async function loadGame() {
  try {
    state = await api('/game', {}, 0);
  } catch (_) {
    state = null;
  }
  await fetchLogs();
  render();
}

async function newGame() {
  try {
    state = await api('/new-game', { method: 'POST' }, 0);
    chat = [];
    pendingRetryMessage = null;
    pendingCustomerRetry = false;
    lastError = null;
    // Reset hands-free voice/timer state so the fresh game starts clean.
    voiceAutoKey = null;
    voiceListening = false;
    voice = null;
    advanceTimer = null;
    arriveTimer = null;
    addChat('System', 'New game started.', 'system');
  } catch (err) {
    lastError = err.message;
  }
  await fetchLogs();
  render();
}

async function saveGame() {
  try {
    const save = await api('/save', { method: 'POST' }, 0);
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
    state = await api('/load', { method: 'POST', body: save }, 0);
    chat = [];
    pendingRetryMessage = null;
    pendingCustomerRetry = false;
    lastError = null;
    addChat('System', `Save loaded (Day ${state.day}, Cash $${state.cash}).`, 'system');
  } catch (err) {
    lastError = err.message;
  }
  await fetchLogs();
  render();
}

async function arriveCustomer() {
  if (sending) return;
  sending = true;
  render();
  try {
    // Waiting for a customer consumes 0–3 ticks when business is slow.
    const waitResult = await api('/customer/wait', { method: 'POST' }, 0);
    setState(waitResult);
    if (waitResult && waitResult.waitedTicks > 0) {
      addChat(
        'System',
        `You waited ${waitResult.waitedTicks} tick${waitResult.waitedTicks === 1 ? '' : 's'} for business to pick up.`,
        'system'
      );
      for (const rep of waitResult.liquidations || []) {
        announceLiquidation(rep?.liquidation);
      }
    }
    const remaining = Math.max(0, state.dailyAllowance - state.allowanceUsed);
    if (remaining <= 0) {
      addChat('System', 'No ticks remaining today. Close the shop to end the day.', 'system');
      lastError = null;
      return;
    }
    const arriveResult = await api('/customer/arrive', { method: 'POST' }, 0);
    setState(arriveResult);
    if (state.currentCustomer) {
      const item = state.currentCustomer.offeringItem;
      addChat(
        'System',
        `${state.currentCustomer.name} arrived offering ${item.color} ${item.shape} for $${state.currentCustomer.askingPrice}.`,
        'system'
      );
    }
    lastError = null;
  } catch (err) {
    lastError = err.message;
    await refreshStateAfterError();
  } finally {
    sending = false;
    await fetchLogs();
    render();
  }
}

async function leaveCustomer() {
  try {
    const result = await api('/customer/leave', { method: 'POST' }, 0);
    setState(result);
    if (result.left) {
      addChat('System', `${result.left} left the shop.`, 'system');
    }
    pendingCustomerRetry = false;
    pendingRetryMessage = null;
  } catch (err) {
    lastError = err.message;
    await refreshStateAfterError();
  }
  await fetchLogs();
  render();
}

async function sendPlayerMessage(text, { isRetry = false } = {}) {
  if (sending) return;
  sending = true;
  if (!isRetry) {
    addChat('You', text, 'player');
  }
  render();
  try {
    // Self-healing: if a customer is present with no negotiation open, start one.
    if (state && state.currentCustomer && !state.negotiation) {
      const started = await api('/negotiate/start', { method: 'POST' }, 0);
      setState(started);
    }

    const result = await api('/player/message', {
      method: 'POST',
      body: { message: text },
    }, 0);
    setState(result);
    pendingRetryMessage = null;
    pendingCustomerRetry = false;

    announceLiquidation(result.liquidation);
    if (result.customer) {
      addChat(result.customer.customer, result.customer.message, 'customer');
      announceLiquidation(result.customer.liquidation);
    }
    lastError = null;
  } catch (err) {
    lastError = err.message;
    if (err.data && err.data.needsCustomerRetry) {
      if (err.data.state) state = err.data.state;
      announceLiquidation(err.data.liquidation);
      pendingRetryMessage = null;
      pendingCustomerRetry = true;
    } else {
      pendingRetryMessage = text;
      await refreshStateAfterError();
    }
  } finally {
    sending = false;
    await fetchLogs();
    render();
  }
}


function voiceToggle() {
  if (!voiceSupported) {
    lastError = 'Voice input is not supported in this browser (try Chrome/Edge).';
    render();
    return;
  }
  if (voiceListening) {
    voiceStop();
    return;
  }
  voiceStart();
}

function voiceStart() {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  voice = new Ctor();
  // Check microphone permission before .start()
  if (navigator.permissions) {
    navigator.permissions.query({name: 'microphone'}).then(result => {
      if (result.status === 'denied') {
        lastError = 'Microphone permanently denied. Click the "Reset voice permissions" button above to open Chrome settings and change to Allow.';
        voiceListening = false;
        render();
        return;
      }
    });
  }
  voice.continuous = false;
  voice.interimResults = false;
  voice.lang = 'en-US';
  voice.onstart = () => {
    voiceListening = true;
    lastError = null;
    render();
  };
  voice.onresult = async (event) => {
    const text = event.results[0][0].transcript.trim();
    voiceListening = false;
    render();
    if (!text) return;
    await sendPlayerMessage(text);
  };
  voice.onerror = (err) => {
    voiceListening = false;
    lastError = 'Voice error: ' + (err.error || 'unknown');
    render();
  };
  voice.onend = () => {
    voiceListening = false;
    render();
  };
  try {
    voice.start();
  } catch (err) {
    voiceListening = false;
    lastError = 'Could not start voice input.';
    render();
  }
}

function voiceStop() {
  try { voice?.stop(); } catch (_) { /* ignore */ }
  voice = null;
  voiceListening = false;
  render();
}


async function retryCustomerTurn() {
  if (sending) return;
  sending = true;
  render();
  try {
    const result = await api('/llm-customer', { method: 'POST', body: {} }, 0);
    setState(result);
    pendingCustomerRetry = false;
    if (result.customer) {
      addChat(result.customer.customer, result.customer.message, 'customer');
      announceLiquidation(result.customer.liquidation);
    }
    lastError = null;
  } catch (err) {
    lastError = err.message;
    pendingCustomerRetry = true;
    if (err.data?.state) state = err.data.state;
    else await refreshStateAfterError();
  } finally {
    sending = false;
    await fetchLogs();
    render();
  }
}

async function retrySend() {
  const text = pendingRetryMessage;
  if (!text || sending) return;
  pendingRetryMessage = null;
  lastError = null;
  await sendPlayerMessage(text, { isRetry: true });
}

async function kickOut() {
  try {
    setState(await api('/customer/kick', { method: 'POST' }, 0));
  } catch (err) {
    lastError = err.message;
    await refreshStateAfterError();
  }
  render();
}

async function confirmAction(action) {
  try {
    const result = await api('/confirm', { method: 'POST', body: { action } }, 0);
    setState(result);
    if (action === 'kick') {
      addChat('System', 'You kicked the customer out.', 'system');
    } else if (action === 'accept' && result.acquired) {
      addChat(
        'System',
        `Purchased ${result.acquired.color} ${result.acquired.shape} for $${result.acquired.acquisitionPrice}.`,
        'system'
      );
      announceLiquidation(result.liquidation);
    }
    pendingRetryMessage = null;
    pendingCustomerRetry = false;
  } catch (err) {
    lastError = err.message;
    await refreshStateAfterError();
  }
  await fetchLogs();
  render();
}

async function cancelConfirm() {
  try {
    setState(await api('/cancel', { method: 'POST' }, 0));
  } catch (err) {
    lastError = err.message;
    await refreshStateAfterError();
  }
  render();
}

async function buybackItem(item) {
  const cust = state?.currentCustomer;
  if (!cust) return;
  const raw = window.prompt(
    `Sell ${item.color} ${item.shape} (paid $${item.acquisitionPrice}) to ${cust.name} for how much?`,
    String(Math.max(1, Math.round(item.acquisitionPrice)))
  );
  if (raw === null) return;
  const price = Number(raw.replace(/[$,\s]/g, ''));
  if (!Number.isFinite(price) || price <= 0) {
    lastError = 'Offer must be a positive number.';
    render();
    return;
  }
  try {
    const result = await api('/customer/buyback', {
      method: 'POST',
      body: { itemId: item.id, offer: price, customerId: cust.id },
    }, 0);
    setState(result);
    if (result.bought) {
      addChat(
        cust.name,
        `I'll buy the ${result.bought.color} ${result.bought.shape} for $${result.price}.`,
        'customer'
      );
    }
    lastError = null;
  } catch (err) {
    lastError = err.message;
    await refreshStateAfterError();
  }
  await fetchLogs();
  render();
}

async function closeDay() {
  try {
    const result = await api('/close-day', { method: 'POST' }, 0);
    setState(result);
    if (result.bankrupt) {
      addChat('System', `Shop closed. Paid $${result.rent} rent — you are BANKRUPT!`, 'system');
    } else {
      addChat('System', `Shop closed. Paid $${result.rent} rent.`, 'system');
    }
  } catch (err) {
    lastError = err.message;
    await refreshStateAfterError();
  }
  await fetchLogs();
  render();
}

async function newDay() {
  try {
    state = await api('/new-day', { method: 'POST' }, 0);
    lastError = null;
    addChat('System', `Day ${state.day} begins.`, 'system');
  } catch (err) {
    lastError = err.message;
    await refreshStateAfterError();
  }
  await fetchLogs();
  render();
}

// ---------- Rendering ----------
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text == null ? '' : String(text);
  return div.innerHTML;
}

function emojiOf(kind, id) {
  if (kind === 'color') {
    const color = { GREEN: 'G', BLUE: 'B', RED: 'R' }[id] || '?';
    return `<span class="attr-color attr-${id}">${escapeHtml(color)}</span>`;
  }
  const shape = { CUBE: '□', SPHERE: '○', PYRAMID: '△' }[id] || '?';
  return `<span class="attr-shape attr-${id}">${escapeHtml(shape)}</span>`;
}

function formatItem(item) {
  return `${emojiOf('color', item.color)} ${escapeHtml(item.color)} ${emojiOf('shape', item.shape)} ${escapeHtml(item.shape)}`;
}

function deriveSummary(inventory) {
  const colors = { GREEN: 0, BLUE: 0, RED: 0 };
  const shapes = { CUBE: 0, SPHERE: 0, PYRAMID: 0 };
  for (const item of inventory || []) {
    if (item.color in colors) colors[item.color] += 1;
    if (item.shape in shapes) shapes[item.shape] += 1;
  }
  return { colors, shapes };
}

function mountShell() {
  if (shellMounted) return;
  shellMounted = true;
  const app = $('app');
  app.innerHTML = `
    <header>
      <h1>Pawnshop</h1>
      <div id="shop-status">
        <span id="cash">Cash: $0</span>
        <span id="day">Day: 1</span>
        <span id="ticks">Ticks left: 0</span>
        <span id="rent">Rent: $0</span>
      </div>
    </header>
    <main>
      <aside id="inventory">
        <h2>Market &amp; Inventory</h2>
        <div id="demand-indicators" class="panel"></div>
        <div id="inventory-summary" class="panel"></div>
        <div id="inventory-list" class="panel"></div>
      </aside>
      <section id="conversation">
        <div id="customer-info">
          <span id="customer-name"></span>
          <span id="customer-state"></span>
        </div>
        <div id="error-banner" style="display:none"></div>
        <div id="customer-details"></div>
        <div id="transcript"></div>
        <form id="input-form">
          <input id="message-input" type="text" placeholder="Say something..." autocomplete="off" />
          <button type="submit" id="send-btn" class="primary">Send</button>
          <button type="button" id="kick-btn" class="danger">Kick out</button>
        </form>
        <div id="sending-indicator" class="sending-indicator" style="display:none">Waiting for response...</div>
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
      <h3 class="logs-heading">Logs</h3>
      <div id="log-panel"></div>
    </aside>
  `;

  $('new-game').addEventListener('click', () => newGame());
  $('export-save').addEventListener('click', () => saveGame());
  $('import-save').addEventListener('click', () => {
    const file = $('import-file')?.files?.[0];
    if (!file) {
      lastError = 'Choose a save JSON file first.';
      render();
      return;
    }
    loadSave(file);
  });
  $('kick-btn').addEventListener('click', () => kickOut());
  $('input-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('message-input');
    const text = input.value.trim();
    if (!text || sending) return;
    input.value = '';
    await sendPlayerMessage(text);
  });
}

function renderLogs() {
  const lp = $('log-panel');
  if (!lp) return;
  lp.innerHTML = serverLogs
    .slice(-12)
    .map((e) => `<div class="log-entry">[${escapeHtml(e.t)}] ${escapeHtml(e.m)}</div>`)
    .join('');
  lp.scrollTop = lp.scrollHeight;
}

function renderError() {
  const banner = $('error-banner');
  if (!banner) return;
  if (lastError) {
    banner.style.display = 'block';
    banner.textContent = lastError + ' <button id="voice-perm-reset" style="margin-left:.4em; white-space:nowrap">Reset voice permissions</button>';
  } else {
    banner.style.display = 'none';
    banner.textContent = '';
  }
}


// Voice-perm-reset button handler: opens Chrome mic settings so the user can clear the denied permission.
document.getElementById('voice-perm-reset')?.addEventListener('click', () => {
  // Open Chrome's microphone settings page
  window.open('chrome://settings/content/microphone', '_blank');
  // Also clear localStorage as a best-effort
  try { localStorage.removeItem('voice-perm-granted'); } catch (e) {}
});
function render() {
  mountShell();
  renderError();
  fetchValues();
  fetchNegotiationValue();
  const sendingEl = $('sending-indicator');
  if (sendingEl) sendingEl.style.display = sending ? 'block' : 'none';

  if (!state) {
    $('cash').textContent = 'Cash: $0';
    $('day').textContent = 'Day: 1';
    $('ticks').textContent = 'Ticks left: 0';
    $('rent').textContent = 'Rent: $0';
    $('demand-indicators').style.display = 'none';
    $('inventory-summary').style.display = 'none';
    $('inventory-list').innerHTML = '<div class="empty">Start a new game to begin.</div>';
    $('customer-name').textContent = 'No game in progress';
    $('customer-state').textContent = '';
    $('customer-details').innerHTML = '';
    $('transcript').innerHTML = '<div class="msg system">Click “New game” or import a save JSON file.</div>';
    $('input-form').style.display = 'none';
    $('message-input').disabled = true;
    $('send-btn').disabled = true;
    $('kick-btn').disabled = true;
    document.title = 'Pawnshop';
    return;
  }

  $('demand-indicators').style.display = '';
  $('inventory-summary').style.display = '';

  const cust = state.currentCustomer;
  const neg = state.negotiation;
  const remaining = Math.max(0, state.dailyAllowance - state.allowanceUsed);
  const interactive = !(state.closed || state.bankrupt) && remaining > 0;
  // Open negotiations continue even after the daily allowance is exhausted (README §4).
  const canType = !(state.closed || state.bankrupt)
    && !state.pendingConfirm
    && !!cust && !!neg && neg.status === 'open' && neg.turn === 'player';

  document.title = cust ? `Pawnshop — ${cust.name}` : 'Pawnshop';

  // Status bar.
  $('cash').textContent = `Cash: $${state.cash}`;
  $('day').textContent = `Day: ${state.day}`;
  $('ticks').textContent = `Ticks left: ${remaining}/${state.dailyAllowance}`;
  $('rent').textContent = `Rent: $${state.rent}${state.bankrupt ? ' · BANKRUPT' : state.closed ? ' · CLOSED' : ''}`;

  // Demand indicators with compact bars.
  const di = $('demand-indicators');
  const demandRows = Object.entries(state.market?.demand || {}).map(([key, val]) => {
    const [kind, id] = key.split(':');
    const pct = Math.max(0, Math.min(100, Number(val) || 0));
    return `
      <div class="demand-row">
        <span class="demand-label">${emojiOf(kind, id)} ${escapeHtml(id)}</span>
        <div class="demand-bar"><div class="demand-fill" style="width:${pct}%"></div></div>
        <span class="demand-val">${pct}</span>
      </div>`;
  });
  di.innerHTML = '<strong>Demand</strong>' + demandRows.join('');

  // Derived aggregate inventory counts (README §2 & §8).
  const summary = deriveSummary(state.inventory);
  const sumEl = $('inventory-summary');
  sumEl.innerHTML = `
    <strong>Counts</strong>
    <div class="counts-grid">
      <span>${emojiOf('color', 'GREEN')} ${summary.colors.GREEN}</span>
      <span>${emojiOf('color', 'BLUE')} ${summary.colors.BLUE}</span>
      <span>${emojiOf('color', 'RED')} ${summary.colors.RED}</span>
      <span>${emojiOf('shape', 'CUBE')} ${summary.shapes.CUBE}</span>
      <span>${emojiOf('shape', 'SPHERE')} ${summary.shapes.SPHERE}</span>
      <span>${emojiOf('shape', 'PYRAMID')} ${summary.shapes.PYRAMID}</span>
    </div>`;

  // Individual inventory list with acquisition price + sell-to-customer button.
  const il = $('inventory-list');
  if (!state.inventory || state.inventory.length === 0) {
    il.innerHTML = '<strong>Inventory (0)</strong><div class="empty">(empty)</div>';
  } else {
    il.innerHTML = `<strong>Inventory (${state.inventory.length})</strong>`;
    for (const item of state.inventory) {
      const row = document.createElement('div');
      row.className = 'item';
      const label = document.createElement('span');
      const value = itemValues.find((v) => v.id === item.id);
      const marginHtml = value
        ? ` <span class="item-value">best liquidate: $${escapeHtml(value.resaleValue)} (margin $${escapeHtml(value.margin >= 0 ? '+' : '')}${escapeHtml(value.margin)})</span>`
        : '';
      label.innerHTML = `${formatItem(item)} <span class="muted">($${escapeHtml(item.acquisitionPrice)})</span>${marginHtml}`;
      row.appendChild(label);
      if (cust && !state.closed && !state.bankrupt) {
        const sellBtn = document.createElement('button');
        sellBtn.type = 'button';
        sellBtn.className = 'sell-btn';
        sellBtn.textContent = `Sell to ${cust.name}`;
        sellBtn.addEventListener('click', () => buybackItem(item));
        row.appendChild(sellBtn);
      }
      il.appendChild(row);
    }
  }

  // Customer info header.
  const nameEl = $('customer-name');
  const stateEl = $('customer-state');
  if (cust) {
    const returning = (cust.visits || 0) > 1;
    nameEl.textContent = cust.name + (returning ? ' (returning)' : '');
    stateEl.textContent = `${cust.personality}${returning ? ` · visit #${cust.visits}` : ''}`;
  } else {
    nameEl.textContent = state.bankrupt ? 'Bankrupt' : state.closed ? 'Shop closed' : 'No customer';
    stateEl.textContent = '';
  }

  // Transcript.
  const transcript = $('transcript');
  transcript.innerHTML = '';
  const messages = buildMessages();
  for (const m of messages) {
    const div = document.createElement('div');
    div.className = `msg ${m.role}`;
    div.innerHTML = `<strong>${escapeHtml(m.who)}:</strong> ${escapeHtml(m.text)}`;
    transcript.appendChild(div);
  }
  transcript.scrollTop = transcript.scrollHeight;

  // Customer details / actions area.
  const custInfo = $('customer-details');
  custInfo.innerHTML = '';
  const inputForm = $('input-form');
  const msgInput = $('message-input');
  const sendBtn = $('send-btn');
  const kickBtn = $('kick-btn');

  msgInput.disabled = !canType || sending;
  sendBtn.disabled = !canType || sending;
  sendBtn.classList.toggle('sending', sending);
  sendBtn.textContent = sending ? 'Sending...' : 'Send';

  if (state.bankrupt) {
    inputForm.style.display = 'none';
    kickBtn.style.display = 'none';
    custInfo.innerHTML = `<div class="status-msg error">Game over — you could not pay rent of $${escapeHtml(state.rent)}. Start a new game to play again.</div>`;
  } else if (state.closed) {
    inputForm.style.display = 'none';
    kickBtn.style.display = 'none';
    custInfo.innerHTML = `
      <div class="status-msg">Shop is closed for Day ${escapeHtml(state.day)}.</div>
      <button id="btn-new-day" class="primary">Open Day ${escapeHtml(state.day + 1)}</button>`;
    $('btn-new-day')?.addEventListener('click', () => newDay());
  } else if (state.pendingConfirm) {
    inputForm.style.display = 'none';
    kickBtn.style.display = 'none';
    const isKick = state.pendingConfirm.type === 'kick';
    const targetName = cust?.name || state.pendingConfirm.customerId || 'customer';
    const offer = state.pendingConfirm.offer ?? neg?.currentOffer ?? 0;
    custInfo.innerHTML = `
      <div class="confirm-prompt">
        <div class="confirm-text">
          ${isKick ? `Kick out ${escapeHtml(targetName)}?` : `Accept the offer of $${escapeHtml(offer)}?`}
        </div>
        <div class="button-row">
          <button id="btn-confirm" class="${isKick ? 'danger' : 'primary'}">Confirm</button>
          <button id="btn-cancel">Cancel</button>
        </div>
      </div>`;
    $('btn-confirm')?.addEventListener('click', () => confirmAction(state.pendingConfirm.type));
    $('btn-cancel')?.addEventListener('click', () => cancelConfirm());
  } else if (cust && neg) {
    const itemLine = neg.item
      ? `<div class="offer-line"><strong>Item:</strong> ${formatItem(neg.item)} · asking $${escapeHtml(neg.askingPrice)} · current offer $${escapeHtml(neg.currentOffer)}${negotiationValue ? ` · best liquidate: $${escapeHtml(negotiationValue.value)} (margin $${escapeHtml(negotiationValue.margin >= 0 ? '+' : '')}${escapeHtml(negotiationValue.margin)})` : ''}</div>`
      : '';

    const voiceButtonHtml = voiceSupported
      ? ` <button id="btn-voice" type="button" class="${voiceListening ? 'danger' : 'primary'}" title="${voiceListening ? 'Stop listening' : 'Speak'}">${voiceListening ? '🔊 Listening…' : '🎤 Voice'}</button>`
      : '';

    if (neg.status === 'open' && neg.turn === 'player') {
      inputForm.style.display = 'flex';
      kickBtn.style.display = 'inline-block';
      const retryHtml = pendingRetryMessage
        ? ' <button id="btn-retry" type="button" class="primary">Retry send</button>'
        : '';
      custInfo.innerHTML = `${itemLine}<div class="hint">Type your reply below — e.g. “How about $20?” or “Deal.”${retryHtml}${voiceButtonHtml}</div>`;
      $('btn-retry')?.addEventListener('click', () => retrySend());
      $('btn-voice')?.addEventListener('click', voiceToggle);
    } else if (neg.status === 'open' && neg.turn === 'customer') {
      inputForm.style.display = 'flex';
      kickBtn.style.display = 'inline-block';
      kickBtn.disabled = sending;
      const retryCustHtml = pendingCustomerRetry || !sending
        ? ' <button id="btn-retry-customer" type="button" class="primary">Retry customer response</button>'
        : '';
      custInfo.innerHTML = `${itemLine}<div class="hint">Waiting for ${escapeHtml(cust.name)} to respond...${retryCustHtml}</div>`;
      $('btn-retry-customer')?.addEventListener('click', () => retryCustomerTurn());
    } else {
      inputForm.style.display = 'none';
      kickBtn.style.display = 'none';
      let outcome = '';
      if (neg.status === 'accepted') outcome = `<span class="success">Deal! Purchased for $${escapeHtml(neg.finalPrice)}.</span>`;
      else if (neg.status === 'rejected') outcome = `<span class="error">Offer rejected.</span>`;
      else if (neg.status === 'walked_away') outcome = `<span class="error">Customer walked away.</span>`;
      else outcome = `<span class="muted">Negotiation ended (${escapeHtml(neg.status)}).</span>`;
      custInfo.innerHTML = `
        ${itemLine}
        <div class="outcome-row">
          ${outcome}
          <button id="btn-leave" type="button" class="primary">${remaining > 0 ? 'Next customer' : 'Finish & close'}</button>
        </div>`;
      $('btn-leave')?.addEventListener('click', () => leaveCustomer());
    }
  } else if (cust && !neg) {
    inputForm.style.display = 'none';
    kickBtn.style.display = 'inline-block';
    kickBtn.disabled = false;
    const itemLine = cust.offeringItem
      ? `<div class="offer-line"><strong>Offering:</strong> ${formatItem(cust.offeringItem)} · asking $${escapeHtml(cust.askingPrice)}</div>`
      : '';
    custInfo.innerHTML = `${itemLine}<button id="btn-start-neg" type="button" class="primary">Start negotiation</button>`;
    $('btn-start-neg')?.addEventListener('click', async () => {
      try {
        setState(await api('/negotiate/start', { method: 'POST' }, 0));
      } catch (err) {
        lastError = err.message;
      }
      render();
    });
  } else {
    inputForm.style.display = 'none';
    kickBtn.style.display = 'none';
    if (interactive) {
      custInfo.innerHTML = `
        <div class="button-row">
          <button id="btn-arrive" type="button" class="primary" ${sending ? 'disabled' : ''}>Wait for customer</button>
          <button id="btn-close-day" type="button" ${sending ? 'disabled' : ''}>Close shop (pay $${escapeHtml(state.rent)})</button>
        </div>`;
      $('btn-arrive')?.addEventListener('click', () => arriveCustomer());
      $('btn-close-day')?.addEventListener('click', () => closeDay());
    } else {
      custInfo.innerHTML = `
        <div class="status-msg">Daily allowance exhausted (${escapeHtml(remaining)} ticks left).</div>
        <button id="btn-close-day" type="button" class="primary">Close shop (pay $${escapeHtml(state.rent)})</button>`;
      $('btn-close-day')?.addEventListener('click', () => closeDay());
    }
  }

  if (canType && !sending) {
    msgInput.focus();
  }

  // Hands-free continuous play: auto-start listening once per player turn.
  // Keyed on the negotiation item+offer+turn so we don't restart recognition
  // repeatedly while waiting for the user to speak.
  if (
    autoVoice &&
    cust &&
    neg &&
    neg.status === 'open' &&
    neg.turn === 'player' &&
    !voiceListening &&
    !sending &&
    !voice
  ) {
    const key = `${neg.item?.id}:${neg.currentOffer}:${neg.turn}`;
    if (key !== voiceAutoKey) {
      voiceAutoKey = key;
      voiceStart();
    }
  }

  // Auto-advance to the next customer once a deal ends and the player has
  // seen the outcome, so the whole game plays without pressing buttons.
  if (
    autoVoice &&
    cust &&
    neg &&
    ['accepted', 'rejected', 'walked_away'].includes(neg.status) &&
    !sending &&
    !advanceTimer
  ) {
    advanceTimer = setTimeout(() => {
      advanceTimer = null;
      leaveCustomer();
    }, 1200);
  }

  // Auto-arrive a customer when the shop is idle (no customer present) so
  // play continues continuously.
  if (
    autoVoice &&
    !cust &&
    !neg &&
    !state.closed &&
    !state.bankrupt &&
    remaining > 0 &&
    !sending &&
    !arriveTimer
  ) {
    arriveTimer = setTimeout(() => {
      arriveTimer = null;
      arriveCustomer();
    }, 1000);
  }
}

function buildMessages() {
  if (chat.length > 0) {
    return chat.slice(-40);
  }
  const msgs = [];
  const events = state.eventLog?.slice(-12) ?? [];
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
  return msgs;
}

loadGame();
