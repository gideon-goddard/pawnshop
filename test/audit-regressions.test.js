import { test } from 'node:test';
import assert from 'node:assert';
import { newGame, serialize, load, validate, sanitizeForClient, getRNG } from '../lib/game.js';
import { normalizeOffer, createLLMAdapter } from '../lib/llm-adapter.js';
import { validateSellToShop } from '../lib/transactions.js';
import { addMemory, getMemories } from '../lib/memory.js';
import { resaleValue } from '../lib/economy.js';
import { assignCustomer } from '../lib/customers.js';
import { newDay } from '../lib/ticks.js';

test('normalizeOffer parses dollar strings and commas correctly', () => {
  assert.equal(normalizeOffer('$20'), 20);
  assert.equal(normalizeOffer('$1,250.50'), 1250.5);
  assert.equal(normalizeOffer('about 45 bucks'), 45);
  assert.equal(normalizeOffer(30), 30);
  assert.equal(normalizeOffer('no price here'), null);
  assert.equal(normalizeOffer(NaN), null);
});

test('validateAndBuild accepts currency string offers', () => {
  const adapter = createLLMAdapter();
  const state = { cash: 100, negotiation: { status: 'open', currentOffer: 30, askingPrice: 30 } };
  const result = adapter.validateAndBuild(state, state.negotiation, {
    message: 'How about $20?',
    action: 'counteroffer',
    offer: '$20',
  });
  assert.equal(result.offer, 20);
  assert.equal(result.action, 'counteroffer');
});

test('parseStructuredResponse handles bare code fences and CRLF', () => {
  const adapter = createLLMAdapter();
  const parsed = adapter.parseStructuredResponse("```\r\n{\"message\":\"ok\",\"action\":\"reject\",\"offer\":null}\r\n```");
  assert.equal(parsed.action, 'reject');
  assert.equal(parsed.message, 'ok');
});

test('sanitizeForClient strips private fields from currentCustomer too', () => {
  const state = newGame(42);
  const rng = getRNG(state);
  assignCustomer(state, 'marlo', rng);
  state.customers[0].memories = [{ type: 'secret' }];
  state.currentCustomer.memories = [{ type: 'secret' }];
  state.currentCustomer.beliefs = [{ content: 'secret belief' }];
  state.currentCustomer.privateInventory = [{ id: 'p1' }];
  state.currentCustomer.financialSituation = 'broke';
  state.currentCustomer.history = [{ type: 'visit' }];

  const safe = sanitizeForClient(state);
  assert.ok(!('memories' in safe.currentCustomer));
  assert.ok(!('beliefs' in safe.currentCustomer));
  assert.ok(!('privateInventory' in safe.currentCustomer));
  assert.ok(!('financialSituation' in safe.currentCustomer));
  assert.ok(!('history' in safe.currentCustomer));
  assert.ok(!('_rng' in safe));
});

test('load rejects null market cleanly', () => {
  const bad = { ...serialize(newGame(1)), market: null };
  assert.throws(() => load(bad), /Save market missing/);
});

test('validate rejects NaN numeric fields and out-of-range demand', () => {
  const state = newGame(1);
  state.day = NaN;
  state.ticks = NaN;
  state.market.demand['color:GREEN'] = 150;
  state.market.baseValues['color:RED'] = -5;
  const errors = validate(state);
  assert.ok(errors.some((e) => e.includes('day')));
  assert.ok(errors.some((e) => e.includes('ticks')));
  assert.ok(errors.some((e) => e.includes('Invalid demand')));
  assert.ok(errors.some((e) => e.includes('Invalid baseValue')));
});

test('validateSellToShop rejects invalid color or shape', () => {
  const state = newGame(1);
  const errs = validateSellToShop(state, {
    item: { color: 'PURPLE', shape: 'HEXAGON' },
    price: 5,
    customerId: 'marlo',
  });
  assert.ok(errs.length > 0);
});

test('getMemories sorts same-day memories by tick descending', () => {
  const c = { memories: [] };
  addMemory(c, { text: 'early', createdAt: { day: 1, tick: 2 } });
  addMemory(c, { text: 'late', createdAt: { day: 1, tick: 9 } });
  addMemory(c, { text: 'mid', createdAt: { day: 1, tick: 5 } });
  const memories = getMemories(c, 10);
  assert.deepEqual(memories.map((m) => m.text), ['late', 'mid', 'early']);
});

test('resaleValue respects saved state.economyParameters', () => {
  const state = newGame(1);
  state.market.demand['color:GREEN'] = 80;
  state.market.demand['shape:CUBE'] = 80;
  const item = { color: 'GREEN', shape: 'CUBE' };
  const baseVal = resaleValue(item, state);
  state.economyParameters = { ...state.economyParameters, DEMAND_VALUE_COEFFICIENT: 2.0 };
  assert.ok(resaleValue(item, state) > baseVal);
});

test('newDay clears pendingConfirm', () => {
  const state = newGame(1);
  state.pendingConfirm = { type: 'kick', customerId: 'marlo' };
  newDay(state);
  assert.equal(state.pendingConfirm, null);
});

test('assignCustomer records current tick on circumstances.generatedAt', () => {
  const state = newGame(1);
  state.ticks = 7;
  const c = assignCustomer(state, 'marlo', getRNG(state));
  assert.equal(c.circumstances.generatedAt.tick, 7);
});

test('createLLMConfig disables thinking by default for Nemotron models', async () => {
  const { createLLMConfig } = await import('../lib/llm-adapter.js');
  const prevModel = process.env.NIM_MODEL;
  const prevThink = process.env.NIM_ENABLE_THINKING;
  delete process.env.NIM_ENABLE_THINKING;
  try {
    process.env.NIM_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
    assert.equal(createLLMConfig().enableThinking, false);
    process.env.NIM_ENABLE_THINKING = 'true';
    assert.equal(createLLMConfig().enableThinking, true);
  } finally {
    if (prevModel !== undefined) process.env.NIM_MODEL = prevModel;
    else delete process.env.NIM_MODEL;
    if (prevThink !== undefined) process.env.NIM_ENABLE_THINKING = prevThink;
    else delete process.env.NIM_ENABLE_THINKING;
  }
});

test('parseStructuredResponse strips <think> blocks before parsing JSON', () => {
  const adapter = createLLMAdapter();
  const parsed = adapter.parseStructuredResponse(
    '<think>Let me analyze the {offer} carefully.</think>\n{"message":"I can do $25.","action":"counteroffer","offer":25}'
  );
  assert.equal(parsed.action, 'counteroffer');
  assert.equal(parsed.offer, 25);
});
