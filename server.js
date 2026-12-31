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
  ticksRemaining,
} from './lib/game.js';
import { sellToShop, shopSellsItem, customerBuys } from './lib/transactions.js';
import { advanceTick, closeShop, newDay } from './lib/ticks.js';
import { assignCustomer, endVisit, kickOut } from './lib/customers.js';
import { createLLMAdapter, normalizeOffer } from './lib/llm-adapter.js';
import { buildCustomerContext, addMemory, addBelief } from './lib/memory.js';
import { resaleValue } from './lib/economy.js';
import {
  startNegotiation,
  validateAction,
  applyAction,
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

// Merge the live persistent roster entry into the active visit object so
// memories, beliefs, and history stay up to date even after save/load.
function getLiveCustomer(state) {
  const customer = state.currentCustomer;
  if (!customer) return null;
  const rosterEntry = state.customers.find((c) => c.id === customer.id);
  if (!rosterEntry) return customer;
  return {
    ...rosterEntry,
    ...customer,
    visits: rosterEntry.visits ?? customer.visits,
    lastVisitDay: rosterEntry.lastVisitDay ?? customer.lastVisitDay,
    history: rosterEntry.history ?? customer.history ?? [],
    memories: rosterEntry.memories ?? customer.memories ?? [],
    beliefs: rosterEntry.beliefs ?? customer.beliefs ?? [],
  };
}

function httpStatusForError(err) {
  if (err?.status === 429) return 429;
  if (err?.name === 'AbortError') return 504;
  if (err?.status >= 500) return 502;
  return 400;
}

function rewriteClampedOffer(message, action, rawOffer, finalOffer) {
  if (action !== ACTIONS.COUNTEROFFER || rawOffer === finalOffer) {
    return message;
  }
  return message.replace(
    /\$\s*\d+(?:\.\d+)?|(?<![\d.])\d+(?:\.\d+)?\s*[,.]?\s*(?:credits|cash|dollars|bucks)\b|\b\d+(?:\.\d+)?\s+for\s+(?:it|me)\b/gi,
    `$${finalOffer}`
  );
}



function personalityInstructions(personality) {
  switch (personality.toLowerCase()) {
    case 'desperate_regular':
      return 'You are in a tight financial situation. Make an opening offer that reflects urgency but dont price yourself out of the market. Be direct and mention needing the cash soon.';
    case 'collector':
      return 'You are a collector who values this item for its rarity or personal significance. Make a reasonable opening offer but emphasize the items value to you. Be patient and hold out for a price that reflects its true worth to you.';
    case 'businessman':
      return 'You are a sharp businessman. Make a calculated opening offer based on the items value. Be direct, no-nonsense, and focus on the numbers. Start with a firm but fair offer.';
    case 'strange_local':
    default:
      return 'You are a local customer with your own reasons for selling. Make an opening offer that seems reasonable to you. Be somewhat unpredictable in your approach.';
  }
}
function jsonState(res, state) {
  res.json(sanitizeForClient(state));
}

const app = express();
app.use(express.json({ limit: '2mb' }));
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
  res.json(serialize(gameState));
});

app.post('/api/load', (req, res) => {
  try {
    const candidate = load(req.body);
    const errors = validate(candidate);
    if (errors.length) {
      res.status(400).json({ error: 'Invalid save state', details: errors });
      return;
    }
    gameState = candidate;
    log('LOAD GAME: day=' + gameState.day + ' cash=' + gameState.cash);
    jsonState(res, gameState);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/buy', (req, res) => {
  if (!requireState(res)) return;
  try {
    const { item, price, customerId } = req.body || {};
    sellToShop(gameState, { item, price, customerId });
    jsonState(res, gameState);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/sell', (req, res) => {
  if (!requireState(res)) return;
  try {
    const { itemId, price, buyer } = req.body || {};
    shopSellsItem(gameState, { itemId, price, buyer });
    jsonState(res, gameState);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/tick', (_req, res) => {
  if (!requireState(res)) return;
  const rng = getRNG(gameState);
  const report = advanceTick(gameState, rng);
  res.json({ state: sanitizeForClient(gameState), liquidation: report.liquidation });
});

app.post('/api/close-day', (_req, res) => {
  if (!requireState(res)) return;
  if (gameState.negotiation && gameState.negotiation.status === 'open') {
    res.status(409).json({ error: 'Finish or kick out the current customer before closing the shop.' });
    return;
  }
  if (gameState.currentCustomer) {
    endVisit(gameState);
  }
  gameState.pendingConfirm = null;
  const result = closeShop(gameState);
  log('CLOSE DAY: rent=' + result.rent + ' cash=' + gameState.cash + ' bankrupt=' + result.bankrupt);
  res.json({ ...result, state: sanitizeForClient(gameState) });
});

app.post('/api/new-day', (_req, res) => {
  if (!requireState(res)) return;
  if (gameState.bankrupt) {
    res.status(409).json({ error: 'Game over — start a new game.' });
    return;
  }
  if (!gameState.closed) {
    res.status(409).json({ error: 'Close the shop before starting a new day.' });
    return;
  }
  newDay(gameState);
  log('NEW DAY: day=' + gameState.day);
  res.json(sanitizeForClient(gameState));
});

// Wait for a customer: business is slow, so waiting consumes a random number
// of ticks (0–3, bounded by remaining allowance) and triggers liquidation
// opportunities with no customer present.
app.post('/api/customer/wait', (_req, res) => {
  if (!requireState(res)) return;
  try {
    if (gameState.closed || gameState.bankrupt) {
      res.status(409).json({ error: gameState.bankrupt ? 'Game over — bankrupt.' : 'Shop is closed.' });
      return;
    }
    if (gameState.currentCustomer) {
      res.status(409).json({ error: 'A customer is already present' });
      return;
    }
    const remaining = ticksRemaining(gameState);
    if (remaining <= 0) {
      res.status(409).json({ error: 'No ticks remaining today. Close the shop to end the day.' });
      return;
    }
    log('WAIT');
    const rng = getRNG(gameState);
    const ticksToWait = Math.min(Math.floor(rng.nextFloat() * 4), remaining); // 0..3, capped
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
    if (gameState.closed || gameState.bankrupt) {
      res.status(409).json({ error: gameState.bankrupt ? 'Game over — bankrupt.' : 'Shop is closed.' });
      return;
    }
    if (ticksRemaining(gameState) <= 0) {
      res.status(409).json({ error: 'No ticks remaining today. Close the shop to end the day.' });
      return;
    }
    const { customerId } = req.body || {};
    log('ARRIVE');
    const rng = getRNG(gameState);
    assignCustomer(gameState, customerId, rng);
    // Open the negotiation right away — no separate "start" step needed.
    startNegotiation(gameState);
    log('arrived: ' + gameState.currentCustomer.name + ' asking $' + gameState.currentCustomer.askingPrice);
    res.json({ state: sanitizeForClient(gameState), negotiation: gameState.negotiation });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// End a finished (non-open) customer visit so the player can wait for the next customer.
app.post('/api/customer/leave', (_req, res) => {
  if (!requireState(res)) return;
  if (!gameState.currentCustomer) {
    res.status(409).json({ error: 'No customer present' });
    return;
  }
  if (gameState.negotiation && gameState.negotiation.status === 'open') {
    res.status(409).json({ error: 'Negotiation is still open. Finish or kick out the customer.' });
    return;
  }
  const customer = endVisit(gameState);
  gameState.pendingConfirm = null;
  log('LEAVE: ' + customer.name);
  res.json({ state: sanitizeForClient(gameState), left: customer.name });
});

app.post('/api/negotiate/action', (req, res) => {
  if (!requireState(res)) return;
  try {
    const { action, offer } = req.body || {};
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
app.post('/api/negotiate/start', (_req, res) => {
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
app.post('/api/customer/kick', (_req, res) => {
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
    const { action } = req.body || {};
    const pending = gameState.pendingConfirm;
    log('CONFIRM: ' + action);
    if (!pending || pending.type !== action) {
      res.status(409).json({ error: 'No pending confirmation for that action' });
      return;
    }
    gameState.pendingConfirm = null;
    if (action === 'kick') {
      if (!gameState.currentCustomer) {
        res.status(409).json({ error: 'No customer present to kick out' });
        return;
      }
      kickOut(gameState);
      res.json({ state: sanitizeForClient(gameState), confirmed: 'kick' });
    } else if (action === 'accept') {
      const negotiation = gameState.negotiation;
      if (!negotiation || negotiation.status !== 'open') {
        res.status(409).json({ error: 'No open negotiation to accept' });
        return;
      }
      if (pending.offer !== undefined && pending.offer !== negotiation.currentOffer) {
        res.status(409).json({ error: 'Offer changed since confirmation was requested' });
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
app.post('/api/cancel', (_req, res) => {
  if (!requireState(res)) return;
  gameState.pendingConfirm = null;
  res.json(sanitizeForClient(gameState));
});

// Customer buys an item the shop owns (buyback). Engine validates via
// customerBuys: cash increases, item removed, demand decreases.
app.post('/api/customer/buyback', (req, res) => {
  if (!requireState(res)) return;
  try {
    const { itemId, offer, customerId } = req.body || {};
    const resolvedCustomerId =
      typeof customerId === 'string' && customerId.trim()
        ? customerId.trim()
        : gameState.currentCustomer?.id;
    if (!resolvedCustomerId) {
      res.status(409).json({ error: 'No customer present' });
      return;
    }
    const numericOffer = normalizeOffer(offer);
    const result = customerBuys(gameState, {
      itemId,
      offer: numericOffer,
      customerId: resolvedCustomerId,
    });
    log('BUYBACK: ' + result.item.color + ' ' + result.item.shape + ' -> ' + resolvedCustomerId + ' for $' + result.price);
    res.json({ state: sanitizeForClient(gameState), bought: result.item, price: result.price });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Current market resale value and margin (resale − acquisition price) for each
// inventory item, so the player can see the best they can liquidate at.
app.get('/api/inventory/values', (_req, res) => {
  if (!requireState(res)) return;
  try {
    const values = (gameState.inventory || []).map((item) => {
      const value = Math.round(resaleValue(item, gameState));
      const margin = value - (item.acquisitionPrice ?? 0);
      return {
        id: item.id,
        color: item.color,
        shape: item.shape,
        acquisitionPrice: item.acquisitionPrice ?? 0,
        resaleValue: value,
        margin,
      };
    });
    res.json({ values });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Current market resale value and margin (resale − current offer) for the
// item in the open negotiation, so the player can see the best they can
// liquidate the customer's offering at versus what they'd pay.
app.get('/api/negotiation/value', (_req, res) => {
  if (!requireState(res)) return;
  try {
    const negotiation = gameState.negotiation;
    if (!negotiation || negotiation.status !== 'open' || !negotiation.item) {
      return res.json({ value: null });
    }
    const value = Math.round(resaleValue(negotiation.item, gameState));
    const margin = value - negotiation.currentOffer;
    res.json({
      value,
      margin,
      offer: negotiation.currentOffer,
      item: negotiation.item,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
// LLM-driven customer turn: build bounded context, call NIM, apply action,
// then tick + liquidation.
app.post('/api/llm-customer', async (req, res) => {
  if (!requireState(res)) return;
  try {
    const { playerMessage } = req.body || {};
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
    if (negotiation.turn !== 'customer') {
      res.status(409).json({ error: 'It is not the customer turn', expectedTurn: negotiation.turn });
      return;
    }
    const customerResponse = await runCustomerTurnAsync(gameState, playerMessage || '');
    const rosterEntry = gameState.customers.find((c) => c.id === customer.id);
    if (rosterEntry && customerResponse) {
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
      customer: customerResponse,
      negotiation: customerResponse?.negotiation,
      acquired: customerResponse?.acquired,
      response: customerResponse,
      liquidation: customerResponse?.liquidation,
    });
  } catch (err) {
    log('LLM customer error: ' + err.message);
    res.status(httpStatusForError(err)).json({ error: err.message, state: sanitizeForClient(gameState) });
  }
});

// Player free-text message: parse intent as a structured negotiation action,
// apply it via the engine, then the customer responds (LLM) and both sides
// tick + liquidate. Returns the combined resulting state.
app.post('/api/player/message', async (req, res) => {
  if (!requireState(res)) return;
  try {
    const { message } = req.body || {};
    log('PLAYER MSG: ' + message);
    if (typeof message !== 'string' || !message.trim()) {
      res.status(400).json({ error: 'Message is required' });
      return;
    }
    if (gameState.closed || gameState.bankrupt) {
      res.status(409).json({ error: gameState.bankrupt ? 'Game over — bankrupt.' : 'Shop is closed.' });
      return;
    }
    if (gameState.pendingConfirm) {
      res.status(409).json({ error: 'Confirm or cancel the pending action first.' });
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

    // Parse player intent into one of the four engine actions. Never change state directly.
    const adapter = createLLMAdapter();
    const liveCustomer = getLiveCustomer(gameState);
    const rosterEntry = gameState.customers.find((c) => c.id === liveCustomer.id);
    const parserPrompt =
      'Translate the pawnshop player text into ONE JSON object: {message, action, offer}. ' +
      'Actions: counteroffer, accept, reject, walk_away. ' +
      `Item: ${negotiation.item.color} ${negotiation.item.shape}. ` +
      `Customer asking/current offer: $${negotiation.currentOffer}. Shop cash: $${gameState.cash}. ` +
      'Use counteroffer when proposing a different price (e.g. "How about $20?"). ' +
      `Use accept ONLY when agreeing to $${negotiation.currentOffer}. ` +
      'For counteroffer/accept, offer MUST be a positive number. For reject/walk_away, offer is null. ' +
      'Output JSON only.';

    const parseStart = Date.now();
    const rawText = await adapter.callModel(
      [
        { role: 'system', content: parserPrompt },
        { role: 'user', content: message },
      ],
      { maxTokens: 160, temperature: 0.1 }
    );
    log(`LLM parse: ${Date.now() - parseStart}ms`);
    let rawParsed = adapter.parseStructuredResponse(rawText);
    // Unambiguous acceptance language is forced to accept server-side so a
    // customer's offer can never be rejected by an LLM misclassification
    // (e.g. "okay" / "deal" parsed as reject). It still routes through
    // pendingConfirm so the player explicitly confirms before buying.
    const ACCEPT_WORDS = /^\s*(ok(ay)?|deal|yes|yea|yeah|yep|i accept|i'll take it|i will take it|sounds good|alright|fine|done|sold|take it)\s*[.!]?\s*$/i;
    if (ACCEPT_WORDS.test(message)) {
      rawParsed = {
        ...(rawParsed || {}),
        message,
        action: ACTIONS.ACCEPT,
        offer: negotiation.currentOffer,
      };
    }


    let rawOffer = normalizeOffer(rawParsed?.offer);
    if ((rawParsed?.action === ACTIONS.COUNTEROFFER || rawParsed?.action === ACTIONS.ACCEPT) && rawOffer === null) {
      const match = message.match(/\$\s*(\d+(?:\.\d+)?)/) || message.match(/\b(\d+(?:\.\d+)?)\b/);
      if (match) {
        rawOffer = Number(match[1]);
      } else if (rawParsed.action === ACTIONS.ACCEPT) {
        rawOffer = negotiation.currentOffer;
      }
    }

    const parsed = adapter.validateAndBuild(gameState, negotiation, {
      ...rawParsed,
      offer: rawOffer,
    });

    // Accept requires explicit confirmation so the player can't accidentally
    // take the customer's asking price with a mistyped message.
    if (parsed.action === ACTIONS.ACCEPT) {
      gameState.pendingConfirm = {
        type: 'accept',
        customerId: negotiation.customerId,
        offer: parsed.offer,
      };
      res.json({
        state: sanitizeForClient(gameState),
        player: { ...parsed, message },
        negotiation: gameState.negotiation,
        pendingConfirm: gameState.pendingConfirm,
      });
      return;
    }

    const result = applyAction(gameState, { action: parsed.action, offer: parsed.offer });
    const tick = advanceTick(gameState, getRNG(gameState));

    // Remember what the player did so customers learn over repeated visits.
    // Write to the persistent roster entry so memories survive save/load.
    if (rosterEntry) {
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
    }

    // Customer turn: LLM responds to the player's action.
    let customerResponse = null;
    if (gameState.negotiation && gameState.negotiation.status === 'open') {
      try {
        customerResponse = await runCustomerTurnAsync(gameState, message);
        if (rosterEntry && customerResponse) {
          addMemory(rosterEntry, {
            type: 'customer_message',
            action: customerResponse.action,
            offer: customerResponse.offer,
            createdAt: { tick: gameState.ticks, day: gameState.day },
            confidence: 1.0,
          });
        }
      } catch (custErr) {
        // Player's turn is already committed; surface the error cleanly with
        // updated state so the UI can offer a "Retry customer response" action
        // instead of soft-locking on turn === 'customer'.
        log('Customer turn failed after player action: ' + custErr.message);
        res.status(httpStatusForError(custErr)).json({
          error: custErr.message,
          needsCustomerRetry: true,
          state: sanitizeForClient(gameState),
          player: { ...parsed, message },
          negotiation: result.negotiation,
          liquidation: tick.liquidation,
        });
        return;
      }
    }

    res.json({
      state: sanitizeForClient(gameState),
      player: { ...parsed, message },
      negotiation: result.negotiation,
      acquired: result.acquired,
      liquidation: tick.liquidation,
      customer: customerResponse,
    });
  } catch (err) {
    log('Player message error: ' + err.message);
    res.status(httpStatusForError(err)).json({ error: err.message });
  }
});

// Async customer turn used by both /api/player/message and /api/llm-customer.
async function runCustomerTurnAsync(state, playerMessage = '') {
  const customer = getLiveCustomer(state);
  const negotiation = state.negotiation;
  if (!customer || !negotiation || negotiation.status !== 'open') {
    return null;
  }
  if (negotiation.turn !== 'customer') {
    throw new Error('It is not the customer turn');
  }
  const context = buildCustomerContext(state, customer);
  const systemPrompt =
    'You are a customer in a pawnshop negotiation. Respond with JSON only: ' +
    '{message, action, offer}. Actions: counteroffer, accept, reject, walk_away. ' +
    'Never promise to change game state directly — the engine validates everything. ' +
    'Never counteroffer above your own asking price — the engine will clamp it anyway. ' +
    `personalityInstructions(${customer.personality || 'strange_local'}): ${personalityInstructions(customer.personality || 'strange_local')} ` +
    `Context: ${JSON.stringify(context)}`;
  const adapter = createLLMAdapter();

  const userContent = playerMessage && playerMessage.trim()
    ? playerMessage
    : `Respond to the shop owner's ${negotiation.playerOffer !== null ? `offer of $${negotiation.playerOffer}` : 'opening move'}.`;

  const custStart = Date.now();
  const rawText = await adapter.callModel(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
    { maxTokens: 320, temperature: 0.7 }
  );
  log(`LLM customer: ${Date.now() - custStart}ms`);
  const rawParsed = adapter.parseStructuredResponse(rawText);
  let rawOffer = normalizeOffer(rawParsed?.offer);
  if (rawParsed?.action === ACTIONS.ACCEPT && rawOffer === null) {
    rawOffer = negotiation.currentOffer;
  }
  const response = adapter.validateAndBuild(state, negotiation, {
    ...rawParsed,
    offer: rawOffer,
  });

  const result = applyAction(state, { action: response.action, offer: response.offer });
  const tick = advanceTick(state, getRNG(state));
  // Return the clamped offer the engine actually committed to, and rewrite
  // amounts in dialogue only when a counteroffer was actually clamped.
  const finalOffer = result.negotiation.currentOffer;
  const finalMessage = rewriteClampedOffer(
    response.message,
    response.action,
    response.offer,
    finalOffer
  );
  return {
    customer: customer.name,
    message: finalMessage,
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

// Return JSON 404 for unknown API routes instead of the SPA HTML fallback.
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// SPA fallback: every non-API route serves index.html so client-side
// routing (if added later) works on refresh.
app.get('*', (_req, res) => {
  res.sendFile(join(__dirname, 'public', 'index.html'));
});

import https from 'https';
import fs from 'fs';
const server = https.createServer({
  key: fs.readFileSync(join(__dirname, 'certs', 'key.pem')),
  cert: fs.readFileSync(join(__dirname, 'certs', 'cert.pem'))
}, app);
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Pawnshop server listening on https://0.0.0.0:${PORT}`);
});

export default server;
