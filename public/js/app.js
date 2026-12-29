// Pawnshop frontend — chat-first UI.
// Talks to the server-side game API. Milestone 1: shell only.

const API_BASE = '';

let state = {
  cash: 0,
  day: 1,
  ticks: 0,
  rent: 0,
  customer: null,
  inventory: [],
  transcript: [],
};

function $(id) { return document.getElementById(id); }

function render() {
  $('cash').textContent = `Cash: $${state.cash}`;
  $('day').textContent = `Day: ${state.day}`;
  $('ticks').textContent = `Ticks: ${state.ticks}`;
  $('rent').textContent = `Rent: $${state.rent}`;

  const nameEl = $('customer-name');
  const stateEl = $('customer-state');
  if (state.customer) {
    nameEl.textContent = state.customer.name;
    stateEl.textContent = state.customer.mood || '';
  } else {
    nameEl.textContent = 'No customer';
    stateEl.textContent = '';
  }

  const transcript = $('transcript');
  transcript.innerHTML = '';
  for (const m of state.transcript) {
    const div = document.createElement('div');
    div.className = `msg ${m.role}`;
    div.textContent = `${m.role === 'player' ? 'You' : m.role === 'customer' ? (state.customer?.name || 'Customer') : 'System'}: ${m.text}`;
    transcript.appendChild(div);
  }
  transcript.scrollTop = transcript.scrollHeight;
}

async function loadGame() {
  try {
    const res = await fetch(`${API_BASE}/api/game`);
    state = await res.json();
  } catch (err) {
    console.warn('No game state yet:', err);
  }
  render();
}

async function sendMessage(text) {
  const res = await fetch(`${API_BASE}/api/message`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(`Message failed: ${res.status}`);
  state = await res.json();
  render();
}

$('input-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('message-input');
  if (!input.value.trim()) return;
  // Optimistic local echo.
  state.transcript.push({ role: 'player', text: input.value });
  render();
  input.value = '';
  try {
    await sendMessage(input.value);
  } catch (err) {
    console.error(err);
  }
});

$('kick-btn').addEventListener('click', async () => {
  // placeholder — implemented with negotiation FSM in a later milestone
  console.log('kick out');
});

$('new-game').addEventListener('click', async () => {
  const res = await fetch(`${API_BASE}/api/new-game`, { method: 'POST' });
  state = await res.json();
  render();
});

$('export-save').addEventListener('click', async () => {
  const res = await fetch(`${API_BASE}/api/save`);
  const save = await res.json();
  const blob = new Blob([JSON.stringify(save, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'pawnshop-save.json';
  a.click();
  URL.revokeObjectURL(url);
});

$('import-save').addEventListener('click', async () => {
  const file = $('import-file').files?.[0];
  if (!file) return;
  const text = await file.text();
  const save = JSON.parse(text);
  const res = await fetch(`${API_BASE}/api/load`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(save),
  });
  if (!res.ok) throw new Error(`Import failed: ${res.status}`);
  state = await res.json();
  render();
});

loadGame();
