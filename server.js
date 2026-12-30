import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { loadEnv } from './lib/env.js';
loadEnv();

import {
  newGame,
  serialize,
  load,
  validate,
  getRNG,
  sanitizeForClient,
} from './lib/game.js';
import { sellToShop, shopSellsItem, customerBuys } from './lib/transactions.js';
import { advanceTick, closeShop, newDay } from './lib/ticks.js';
import { assignCustomer, kickOut } from './lib/customers.js';
import { createLLMAdapter } from './lib/llm-adapter.js';
import { buildCustomerContext, addMemory, addBelief } from './lib/memory.js';
import {
  startNegotiation,
  validateAction,
  applyAction,
  abandonNegotiation,
  ACTIONS,
} from './lib/negotiation.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PORT = process.env.PORT || 3000;

// Persistent server-side log buffer (last 200 entries) for client-side
// diagnostics. Each entry: { t: timestamp, m: message }.
const LOGS = [];
const MAX_LOGS = 200;
function log(msg) {
  const entry = { t: new Date().toISOString().slice(11, 19), m: String(msg) };
  LOGS.push(entry);
  if (LOGS.length > MAX_LOGS) LOGS.shift(LOGS.length - MAX_LOGS);
  console.log(`[${entry.t}] ${entry.m}`);
}

// In-memory game state for the single-player session.
let gameState = null;

function requireState(res) {
  if (!gameState) {
    res.status(409).json({ error: 'No game in progress. Start a new game.' });
    return false;
  }
  return true;
}

function runCustomerTurn(state, res, playerMessage = '') {
  const customer = state.currentCustomer;
  if (!customer) {
    res.status(409).json({ error: 'No customer present' });
    return false;
  }
  const negotiation = state.negotiation;
  if (!negotiation || negotiation.status !== 'open') {
    res.status(409).json({ error: 'No open negotiation' });
    return false;
  }

  const context = buildCustomerContext(state, customer);
  const systemPrompt =
    'You are a customer in a pawnshop negotiation. Respond with JSON only: ' +
    '{message, action, offer}. Actions: counteroffer, accept, reject, walk_away. ' +
    'Never promise to change game state directly — the engine validates everything. ' +
    `Context: ${JSON.stringify(context)}`;

  const adapter = createLLMAdapter();
  adapter
    .getCustomerResponse({ systemPrompt, messages: playerMessage
      ? [{ role: 'user', content: playerMessage }]
      : [] }, state, negotiation)
    .then((response) => {
      const result = applyAction(state, { action: response.action, offer: response.offer });
      const tick = advanceTick(state, getRNG(state));
      res.json({
        state: sanitizeForClient(state),
        customer: customer.name,
        negotiation: result.negotiation,
        acquired: result.acquired,
        response,
        liquidation: tick.liquidation,
      });
    })
    .catch((err) => {
      res.status(400).json({ error: err.message });
    });
  return true;
}
function jsonState(res, state) {
  res.json(sanitizeForClient(state));
};

const app = express();
app.use(express.json());
app.use(express.static(join(__dirname, 'public')));

app.post('/api/new-game', (_req, res) => {
  gameState = newGame();
  log('NEW GAME');
  const errors = validate(gameState);
  if (errors.length) {
    log('new-game validate errors: ' + errors.join('; '));
    res.status(500).json({ error: 'Failed to initialize game', details: errors });
    return;
  }
  log('new game: cash=' + gameState.cash + ' ticks=' + gameState.ticks);
  jsonState(res, gameState);
});

app.get('/api/game', (_req, res) => {
  if (!requireState(res)) return;
  jsonState(res, gameState);
});

app.post('/api/save', (_req, res) => {
  if (!requireState(res)) return;
  res.json(sanitizeForClient(gameState));
});

app.post('/api/load', (req, res) => {
  try {
    gameState = load(req.body);
    const errors = validate(gameState);
    if (errors.length) {
      res.status(400).json({ error: 'Invalid save state', details: errors });
      return;
    }
    jsonState(res, gameState);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/buy', (req, res) => {
  if (!requireState(res)) return;
  try {
    const { item, price, customerId } = req.body;
    sellToShop(gameState, { item, price, customerId });
    jsonState(res, gameState);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/sell', (req, res) => {
  if (!requireState(res)) return;
  try {
    const { itemId, price, buyer } = req.body;
    shopSellsItem(gameState, { itemId, price, buyer });
    jsonState(res, gameState);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/tick', (req, res) => {
  if (!requireState(res)) return;
  const rng = getRNG(gameState);
  const report = advanceTick(gameState, rng);
  res.json({ state: sanitizeForClient(gameState), liquidation: report.liquidation });
});

app.post('/api/close-day', (req, res) => {
  if (!requireState(res)) return;
  const result = closeShop(gameState);
  res.json({ ...result, state: sanitizeForClient(gameState) });
});

app.post('/api/new-day', (req, res) => {
  if (!requireState(res)) return;
  newDay(gameState);
  res.json(sanitizeForClient(gameState));
});

// Wait for a customer: business is slow, so waiting consumes a random number
// of ticks (0–3) and triggers liquidation opportunities with no customer present.
app.post('/api/customer/wait', (req, res) => {
  if (!requireState(res)) return;
  try {
    log('WAIT');
    const rng = getRNG(gameState);
    const ticksToWait = Math.floor(rng.nextFloat() * 4); // 0, 1, 2, or 3
    const reports = [];
    for (let i = 0; i < ticksToWait; i++) {
      reports.push(advanceTick(gameState, rng));
    }
    log('wait: ' + ticksToWait + ' ticks');
    res.json({ state: sanitizeForClient(gameState), waitedTicks: ticksToWait, liquidations: reports });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Customer arrives and begins a visit. The negotiation opens immediately so
// the player can start haggling without an extra click. Returns full state.
app.post('/api/customer/arrive', (req, res) => {
  if (!requireState(res)) return;
  try {
    const { customerId } = req.body;
    log('ARRIVE');
    const rng = getRNG(gameState);
    assignCustomer(gameState, customerId, rng);
    // Open the negotiation right away — no separate "start" step needed.
    startNegotiation(gameState);
    res.json({ state: sanitizeForClient(gameState), negotiation: gameState.negotiation });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/negotiate/action', (req, res) => {
  if (!requireState(res)) return;
  try {
    const { action, offer } = req.body;
    const errors = validateAction(gameState, { action, offer });
    if (errors.length) {
      res.status(400).json({ error: 'Invalid action', details: errors });
      return;
    }
    const result = applyAction(gameState, { action, offer });
    res.json({
      state: sanitizeForClient(gameState),
      negotiation: result.negotiation,
      acquired: result.acquired,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
// Begin a negotiation with the current customer (used when a customer is
// present but no negotiation is open yet).
app.post('/api/negotiate/start', (req, res) => {
  if (!requireState(res)) return;
  try {
    if (!gameState.currentCustomer) {
      res.status(409).json({ error: 'No customer present' });
      return;
    }
    const negotiation = startNegotiation(gameState, {
      customerId: gameState.currentCustomer.id,
      item: gameState.currentCustomer.offeringItem,
      askingPrice: gameState.currentCustomer.askingPrice,
    });
    res.json({ state: sanitizeForClient(gameState), negotiation });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Kick the current customer out — sets a pending confirmation so the player
// must explicitly confirm before the customer is ejected.
app.post('/api/customer/kick', (req, res) => {
  if (!requireState(res)) return;
  try {
    if (!gameState.currentCustomer) {
      res.status(409).json({ error: 'No customer present' });
      return;
    }
    gameState.pendingConfirm = { type: 'kick', customerId: gameState.currentCustomer.id };
    res.json({ state: sanitizeForClient(gameState), pendingConfirm: gameState.pendingConfirm });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Confirm a pending destructive action (kick out or accept offer).
app.post('/api/confirm', (req, res) => {
  if (!requireState(res)) return;
  try {
    const { action } = req.body;
    const pending = gameState.pendingConfirm;
    log('CONFIRM: ' + action);
    if (!pending || pending.type !== action) {
      res.status(409).json({ error: 'No pending confirmation for that action' });
      return;
    }
    gameState.pendingConfirm = null;
    if (action === 'kick') {
      kickOut(gameState);
      res.json({ state: sanitizeForClient(gameState), confirmed: 'kick' });
    } else if (action === 'accept') {
      const negotiation = gameState.negotiation;
      if (!negotiation || negotiation.status !== 'open') {
        res.status(409).json({ error: 'No open negotiation to accept' });
        return;
      }
      const result = applyAction(gameState, { action: ACTIONS.ACCEPT, offer: negotiation.currentOffer });
      const tick = advanceTick(gameState, getRNG(gameState));
      res.json({
        state: sanitizeForClient(gameState),
        confirmed: 'accept',
        negotiation: result.negotiation,
        acquired: result.acquired,
        liquidation: tick.liquidation,
      });
    } else {
      res.status(400).json({ error: 'Unknown confirmation action' });
    }
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Cancel a pending confirmation.
app.post('/api/cancel', (req, res) => {
  if (!requireState(res)) return;
  gameState.pendingConfirm = null;
  res.json(sanitizeForClient(gameState));
});

// Customer buys an item the shop owns (buyback). Engine validates via
// customerBuys: cash increases, item removed, demand decreases.
app.post('/api/customer/buyback', (req, res) => {
  if (!requireState(res)) return;
  try {
    const { itemId, offer, customerId } = req.body;
    const customer = customerId || gameState.currentCustomer;
    if (!customer) {
      res.status(409).json({ error: 'No customer present' });
      return;
    }
    const result = customerBuys(gameState, { itemId, offer, customerId: customer });
    res.json({ state: sanitizeForClient(gameState), bought: result.item, price: result.price });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// LLM-driven customer turn: build bounded context, call NIM, apply action,
// then tick + liquidation. Client applies via /api/negotiate/action semantics
// (response includes resulting negotiation state).
app.post('/api/llm-customer', async (_req, res) => {
  if (!requireState(res)) return;
  const { playerMessage } = _req.body || {};
  runCustomerTurn(gameState, res, playerMessage);
});

// Player free-text message: parse intent as a structured negotiation action,
// apply it via the engine, then the customer responds (LLM) and both sides
// tick + liquidate. Returns the combined resulting state.
app.post('/api/player/message', async (req, res) => {
  if (!requireState(res)) return;
  try {
    const { message } = req.body;
    log('PLAYER MSG: ' + message);
    if (typeof message !== 'string' || !message.trim()) {
      res.status(400).json({ error: 'Message is required' });
      return;
    }
    const negotiation = gameState.negotiation;
    if (!negotiation || negotiation.status !== 'open') {
      log('no open negotiation; cust=' + !!(gameState && gameState.currentCustomer));
      res.status(409).json({ error: 'No open negotiation' });
      return;
    }
    if (negotiation.turn !== 'player') {
      res.status(409).json({ error: 'It is not the player turn', expectedTurn: negotiation.turn });
      return;
    }

    // the four engine actions. Never change state directly.
    const adapter = createLLMAdapter();
    const customer = gameState.currentCustomer;
    const rosterEntry = gameState.customers.find((c) => c.id === customer.id);
    const context = buildCustomerContext(gameState, customer);
    const systemPrompt =
      'You are the pawnshop player responding to a customer. ' +
      'Translate the player text into ONE structured negotiation action. ' +
      'Respond with JSON only: {message, action, offer}. Actions: counteroffer, accept, reject, walk_away. ' +
      'Use counteroffer when proposing a different price (e.g. “How about $20?”). ' +
      'Use accept ONLY when agreeing to the customer’s exact current asking price (' +
      `$${negotiation.currentOffer} here). ` +
      'For counteroffer/accept, offer MUST be a positive number (extract any $ amount from the text). ' +
      'For reject/walk_away, offer is null. ' +
      `Context: ${JSON.stringify(context)}`;

    const parsed = await adapter.getCustomerResponse(
      { systemPrompt, messages: [{ role: 'user', content: message }] },
      gameState,
      negotiation
    );

    // Fallback: if the LLM picked counteroffer/accept but didn't extract a
    // valid offer, pull the first dollar amount from the player's raw text so
    // the player can always lowball freely regardless of LLM extraction.
    let offer = parsed.offer;
    if ((parsed.action === ACTIONS.COUNTEROFFER || parsed.action === ACTIONS.ACCEPT) && !Number.isFinite(offer)) {
      const match = message.match(/\$\s*(\d+(?:\.\d+)?)/);
      offer = match ? Number(match[1]) : null;
    }

    // Accept requires explicit confirmation so the player can't accidentally
    // take the customer's asking price with a mistyped message.
    if (parsed.action === ACTIONS.ACCEPT) {
      gameState.pendingConfirm = {
        type: 'accept',
        customerId: negotiation.customerId,
        offer: offer ?? negotiation.currentOffer,
      };
      res.json({
        state: sanitizeForClient(gameState),
        player: { message, ...parsed },
        negotiation: gameState.negotiation,
        pendingConfirm: gameState.pendingConfirm,
      });
      return;
    }

    const result = applyAction(gameState, { action: parsed.action, offer });
    const tick = advanceTick(gameState, getRNG(gameState));

    // Remember what the player did so customers learn over repeated visits.
    // Write to the persistent roster entry so memories survive save/load.
    addMemory(rosterEntry, {
      type: 'player_action',
      action: parsed.action,
      offer: parsed.offer,
      createdAt: { tick: gameState.ticks, day: gameState.day },
      confidence: 1.0,
    });
    if (parsed.action === ACTIONS.COUNTEROFFER && typeof parsed.offer === 'number') {
      addBelief(rosterEntry, {
        content: `The player values ${negotiation.item.color} ${negotiation.item.shape} around $${parsed.offer}.`,
        confidence: 0.6,
        evidence: [{ type: 'offer', amount: parsed.offer, tick: gameState.ticks }],
      });
    }

    // Customer turn: LLM responds to the player's action.
    let customerResponse = null;
    if (gameState.negotiation && gameState.negotiation.status === 'open') {
      const custResponse = await runCustomerTurnAsync(gameState, message);
      customerResponse = custResponse;
      // Remember what the customer said this visit.
      addMemory(rosterEntry, {
        type: 'customer_message',
        action: customerResponse.action,
        offer: customerResponse.offer,
        createdAt: { tick: gameState.ticks, day: gameState.day },
        confidence: 1.0,
      });
    }

    res.json({
      state: sanitizeForClient(gameState),
      player: { message, ...parsed },
      negotiation: result.negotiation,
      acquired: result.acquired,
      liquidation: tick.liquidation,
      customer: customerResponse,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Async variant of runCustomerTurn that returns the response instead of
// sending it over HTTP, used as the customer half of a player message turn.
async function runCustomerTurnAsync(state, playerMessage = '') {
  const customer = state.currentCustomer;
  const negotiation = state.negotiation;
  if (!customer || !negotiation || negotiation.status !== 'open') {
    return null;
  }
  const context = buildCustomerContext(state, customer);
  const systemPrompt =
    'You are a customer in a pawnshop negotiation. Respond with JSON only: ' +
    '{message, action, offer}. Actions: counteroffer, accept, reject, walk_away. ' +
    'Never promise to change game state directly — the engine validates everything. ' +
    'Never counteroffer above your own asking price — the engine will clamp it anyway. ' +
    `Context: ${JSON.stringify(context)}`;
  const adapter = createLLMAdapter();
  if (negotiation.turn !== 'customer') {
    throw new Error('It is not the customer turn');
  }

  const response = await adapter.getCustomerResponse(
    {
      systemPrompt,
      messages: playerMessage
        ? [{ role: 'user', content: playerMessage }]
        : [],
    },
    state,
    negotiation
  );
  const result = applyAction(state, { action: response.action, offer: response.offer });
  const tick = advanceTick(state, getRNG(state));
  // Return the clamped offer the engine actually committed to, so dialogue
  // and structured offer never disagree.
  const finalOffer = result.negotiation.currentOffer;
  return {
    customer: customer.name,
    message: response.message.replace(/\$\s*\d+(?:\.\d+)?|(?<![\d.])\d+(?:\.\d+)?\s*[,.]?\s*(?:credits|cash|dollars|bucks)\b|\b\d+(?:\.\d+)?\s+for\s+(?:it|me)\b/gi, `$${finalOffer}`),
    action: response.action,
    offer: finalOffer,
    negotiation: result.negotiation,
    acquired: result.acquired,
    liquidation: tick.liquidation,
  };
}

// Get the server-side log buffer for client-side diagnostics.
app.get('/api/logs', (_req, res) => {
  res.json({ logs: LOGS });
});

// Health endpoint for ops/load balancers.
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// SPA fallback: every non-API route serves index.html so client-side
// routing (if added later) works on refresh.
app.get('*', (_req, res) => {
  res.sendFile(join(__dirname, 'public', 'index.html'));
});

const server = createServer(app);
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Pawnshop server listening on http://0.0.0.0:${PORT}`);
});

export default server;
