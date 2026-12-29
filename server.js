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
} from './lib/game.js';
import { sellToShop, shopSellsItem } from './lib/transactions.js';
import { advanceTick, closeShop, newDay } from './lib/ticks.js';
import { assignCustomer, kickOut } from './lib/customers.js';
import { createLLMAdapter } from './lib/llm-adapter.js';
import { buildCustomerContext } from './lib/memory.js';
import {
  startNegotiation,
  validateAction,
  applyAction,
  abandonNegotiation,
  ACTIONS,
} from './lib/negotiation.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

// In-memory game state for the single-player session.
let gameState = null;

function requireState(res) {
  if (!gameState) {
    res.status(409).json({ error: 'No game in progress. Start a new game.' });
    return false;
  }
  return true;
}

function jsonState(res, state) {
  res.json(serialize(state));
}

app.use(express.json());
app.use(express.static(join(__dirname, 'public')));

app.post('/api/new-game', (_req, res) => {
  gameState = newGame();
  const errors = validate(gameState);
  if (errors.length) {
    res.status(500).json({ error: 'Failed to initialize game', details: errors });
    return;
  }
  jsonState(res, gameState);
});

app.get('/api/game', (_req, res) => {
  if (!requireState(res)) return;
  jsonState(res, gameState);
});

app.post('/api/save', (_req, res) => {
  if (!requireState(res)) return;
  res.json(serialize(gameState));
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
  res.json({ state: serialize(gameState), liquidation: report.liquidation });
});

app.post('/api/close-day', (req, res) => {
  if (!requireState(res)) return;
  const result = closeShop(gameState);
  res.json({ ...result, state: serialize(gameState) });
});

app.post('/api/new-day', (req, res) => {
  if (!requireState(res)) return;
  newDay(gameState);
  res.json(serialize(gameState));
});

// Customer arrives and begins a visit. Returns full state so the client can
// re-render shop status too.
app.post('/api/customer/arrive', (req, res) => {
  if (!requireState(res)) return;
  try {
    const { customerId } = req.body;
    const rng = getRNG(gameState);
    assignCustomer(gameState, customerId, rng);
    res.json({ state: serialize(gameState) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Begin a negotiation with the current customer.
app.post('/api/negotiate/start', (req, res) => {
  if (!requireState(res)) return;
  try {
    const { item, askingPrice } = req.body;
    if (!gameState.currentCustomer) {
      res.status(409).json({ error: 'No customer present' });
      return;
    }
    const negotiation = startNegotiation(gameState, {
      customerId: gameState.currentCustomer.id,
      item,
      askingPrice,
    });
    res.json({ state: serialize(gameState), negotiation });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Submit a structured negotiation action (LLM or player-proposed).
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
      state: serialize(gameState),
      negotiation: result.negotiation,
      acquired: result.acquired,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Kick the current customer out.
app.post('/api/customer/kick', (req, res) => {
  if (!requireState(res)) return;
  try {
    kickOut(gameState);
    res.json({ state: serialize(gameState) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// LLM-driven customer turn: build bounded context, call NIM, return a
// validated structured response the client can apply via /api/negotiate/action.
app.post('/api/llm-customer', async (req, res) => {
  if (!requireState(res)) return;
  try {
    const adapter = createLLMAdapter();
    const customer = gameState.currentCustomer;
    if (!customer) {
      res.status(409).json({ error: 'No customer present' });
      return;
    }
    const negotiation = gameState.negotiation;
    if (!negotiation || negotiation.status !== 'open') {
      res.status(409).json({ error: 'No open negotiation' });
      return;
    }

    // Bounded context: only what the customer should know.
    const context = buildCustomerContext(gameState, customer);

    const systemPrompt =
      'You are a customer in a pawnshop negotiation. Respond with JSON only: ' +
      '{message, action, offer}. Actions: counteroffer, accept, reject, walk_away. ' +
      'Never promise to change game state directly — the engine validates everything. ' +
      `Context: ${JSON.stringify(context)}`;

    const response = await adapter.getCustomerResponse(
      { systemPrompt, messages: [] },
      gameState,
      negotiation
    );
    res.json({ state: serialize(gameState), customer: customer.name, ...response });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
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
server.listen(PORT, () => {
  console.log(`Pawnshop server listening on http://localhost:${PORT}`);
});

export default server;
