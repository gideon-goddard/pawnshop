// Pawnshop frontend — chat-first UI, wired to the game API.
// Milestone 10: complete UI integration.

const API_BASE = '';

let state = null;
let lastError = null;

function $(id) { return document.getElementById(id); }

// ---------- API ----------
async function api(path, { method = 'GET', body } = {}) {
  const opts = { method };
  if (body) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`${API_BASE}/api${path}`, opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `Request failed: ${res.status}`);
  }
  return res.json();
}

async function loadGame() {
  try {
    state = await api('/game');
  } catch (err) {
    state = null; // no game yet
  }
  render();
}

async function newGame() {
  try {
    state = await api('/new-game', { method: 'POST' });
    lastError = null;
  } catch (err) {
    lastError = err.message;
  }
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
    setState(await api('/customer/arrive', { method: 'POST' }));
  } catch (err) {
    lastError = err.message;
    try { state = await api('/game'); } catch (_) { state = null; }
  }
  render();
}

async function startNegotiation() {
  try {
    const cust = state.currentCustomer;
    setState(await api('/negotiate/start', {
      method: 'POST',
      body: {
        item: cust.offeringItem,
        askingPrice: cust.askingPrice,
      },
    }));
  } catch (err) {
    lastError = err.message;
    try { state = await api('/game'); } catch (_) { state = null; }
  }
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
    try { state = await api('/game'); } catch (_) { state = null; }
  }
  render();
}

async function kickOut() {
  try {
    setState(await api('/customer/kick', { method: 'POST' }));
  } catch (err) {
    lastError = err.message;
    try { state = await api('/game'); } catch (_) { state = null; }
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
    try { state = await api('/game'); } catch (_) { state = null; }
  }
  render();
}

async function closeDay() {
  try {
    setState(await api('/close-day', { method: 'POST' }));
  } catch (err) {
    lastError = err.message;
    try { state = await api('/game'); } catch (_) { state = null; }
  }
  render();
}

async function newDay() {
  try {
    state = await api('/new-day', { method: 'POST' });
    lastError = null;
  } catch (err) {
    lastError = err.message;
    try { state = await api('/game'); } catch (_) { state = null; }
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
  const app = $('app');
  if (!state) {
    app.innerHTML = `
      <div style="padding:2rem;text-align:center;">
        <h1>Pawnshop</h1>
        <p>No game in progress.</p>
        <button id="btn-new-game" class="primary">New game</button>
      </div>`;
    $('btn-new-game')?.addEventListener('click', () => { newGame(); });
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

  // Customer info.
  const nameEl = $('customer-name');
  const stateEl = $('customer-state');
  if (cust) {
    nameEl.textContent = cust.name;
    stateEl.textContent = `${cust.personality} · urgency ${cust.circumstances?.urgency ?? '?'}`;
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

  if (cust && !neg) {
    const itemLine = cust.offeringItem
      ? `<div><strong>Offering:</strong> ${formatItem(cust.offeringItem)} <span style="color:var(--accent)">asking $${cust.askingPrice}</span></div>`
      : '<div><strong>Offering:</strong> (no item)</div>';
    custInfo.innerHTML = itemLine +
      `<button id="btn-start-neg" class="primary">Start negotiation</button>`;
    $('input-form').style.display = 'none';
    $('kick-btn').style.display = 'inline-block';
  } else if (cust && neg) {
    let itemLine = '';
    if (neg.item) {
      itemLine = `<div><strong>Item:</strong> ${formatItem(neg.item)} · asking $${neg.askingPrice}</div>`;
    }
    let actionHtml = '';
    if (neg.status === 'open' && neg.turn === 'player') {
      const offerVal = neg.playerOffer ?? neg.askingPrice;
      actionHtml = `
        <div style="margin:0.5rem 0;">
          <label>Your offer: $<input id="offer-input" type="number" min="1" value="${offerVal}" /></label>
          <button id="btn-offer" class="primary">Make offer</button>
          <button id="btn-accept">Accept their offer ($${neg.currentOffer})</button>
          <button id="btn-reject">Reject</button>
        </div>`;
    } else if (neg.status === 'open' && neg.turn === 'customer') {
      actionHtml = `<div style="font-style:italic;color:var(--muted)">Waiting for ${cust.name} to respond...</div>`;
    } else if (neg.status === 'accepted') {
      actionHtml = `<div style="color:var(--success)">Accepted — item purchased for $${neg.finalPrice}.</div>`;
    } else if (neg.status === 'rejected') {
      actionHtml = `<div style="color:var(--error)">Offer rejected.</div>`;
    } else if (neg.status === 'walked_away') {
      actionHtml = `<div style="color:var(--error)">Customer walked away.</div>`;
    } else if (neg.status === 'abandoned') {
      actionHtml = `<div style="color:var(--muted)">Negotiation ended.</div>`;
    }
    custInfo.innerHTML = itemLine + actionHtml;
    $('input-form').style.display = 'none';
    $('kick-btn').style.display = 'inline-block';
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

  // Attach listeners to dynamic buttons (fresh each render).
  document.querySelector('#btn-start-neg')?.addEventListener('click', () => startNegotiation());
  document.querySelector('#btn-arrive')?.addEventListener('click', () => arriveCustomer());

  const btnOffer = document.querySelector('#btn-offer');
  const btnAccept = document.querySelector('#btn-accept');
  const btnReject = document.querySelector('#btn-reject');
  const offerInput = document.querySelector('#offer-input');
  if (btnOffer) btnOffer.addEventListener('click', () => {
    const v = parseInt(offerInput?.value || '0', 10);
    if (!v || v <= 0) return;
    negotiateAction('counteroffer', v);
  });
  if (btnAccept) btnAccept.addEventListener('click', () => {
    negotiateAction('accept', neg.currentOffer);
  });
  if (btnReject) btnReject.addEventListener('click', () => {
    negotiateAction('reject');
  });

  // Error banner.
  document.querySelector('#error-banner')?.remove();
  if (lastError) {
    const banner = document.createElement('div');
    banner.id = 'error-banner';
    banner.style.cssText = 'color:var(--error);background:rgba(220,38,38,0.15);border:1px solid var(--error);padding:0.5rem 0.75rem;border-radius:0.5rem;margin-bottom:0.75rem;font-size:0.85rem;';
    banner.textContent = lastError;
    custInfo.parentNode?.insertBefore(banner, custInfo);
  }

  // Demand indicators.
  const demandEl = $('demand-indicators');
  demandEl.innerHTML = '';
  const refs = [
    { kind: 'color', id: 'GREEN' }, { kind: 'color', id: 'BLUE' }, { kind: 'color', id: 'RED' },
    { kind: 'shape', id: 'CUBE' }, { kind: 'shape', id: 'SPHERE' }, { kind: 'shape', id: 'PYRAMID' },
  ];
  for (const ref of refs) {
    const key = `${ref.kind}:${ref.id}`;
    const demand = state.market?.demand?.[key] ?? 50;
    const baseValue = state.market?.baseValues?.[key] ?? 0;
    const row = document.createElement('div');
    row.className = 'demand-row';
    row.innerHTML = `
      <span style="width:95px">${emojiOf(ref.kind, ref.id)} ${ref.id}</span>
      <span style="width:35px;text-align:right">${Math.round(demand)}</span>
      <div class="demand-bar"><div class="demand-fill" style="width:${Math.max(0, Math.min(100, demand))}%"></div></div>
      <span style="width:55px;text-align:right">base $${baseValue}</span>`;
    demandEl.appendChild(row);
  }

  // Inventory.
  const invList = $('inventory-list');
  if (!state.inventory || state.inventory.length === 0) {
    invList.innerHTML = '<div class="empty">Inventory empty.</div>';
  } else {
    const rows = state.inventory.map(item => `
      <div class="item">
        <span>${formatItem(item)}</span>
        <span>acquired $${item.acquisitionPrice}</span>
      </div>`).join('');
    invList.innerHTML = rows;
  }

  const interactive = !(state.closed || state.bankrupt) && state.ticks < state.dailyAllowance;
  $('message-input').disabled = !interactive || (!cust && !neg);
  $('kick-btn').disabled = !interactive || !cust;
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

// ---------- Event listeners ----------
$('input-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('message-input');
  if (!input.value.trim()) return;
  input.value = '';
});

$('kick-btn').addEventListener('click', kickOut);

$('new-game').addEventListener('click', newGame);

$('export-save').addEventListener('click', saveGame);

$('import-save').addEventListener('click', () => {
  const file = $('import-file').files?.[0];
  if (!file) return;
  loadSave(file);
});

loadGame();
