import { test } from 'node:test';
import assert from 'node:assert';
import {
  newGame,
  serialize,
  load,
  validate,
  isBankrupt,
  ticksRemaining,
  canInteract,
  sanitizeForClient,
} from '../lib/game.js';
import { TUNING } from '../lib/tuning.js';
import { allAttributeRefs } from '../lib/attributes.js';

test('newGame produces a valid initial state', (t) => {
  const state = newGame(42);
  assert.equal(state.schemaVersion, 1);
  assert.equal(state.cash, TUNING.STARTING_CASH);
  assert.equal(state.day, 1);
  assert.equal(state.ticks, 0);
  assert.equal(state.closed, false);
  assert.equal(state.bankrupt, false);
  assert.equal(state.inventory.length, 0);
  assert.equal(state.eventLog.length, 1);
  assert.equal(state.eventLog[0].type, 'game_start');
  assert.equal(state.customers.length, 9);
});

test('newGame is deterministic given a seed', (t) => {
  const a = newGame(7);
  const b = newGame(7);
  assert.deepEqual(a.market.baseValues, b.market.baseValues);
  assert.deepEqual(a.market.demand, b.market.demand);
  assert.equal(a.cash, b.cash);
});

test('different seeds produce different markets', (t) => {
  const a = newGame(1);
  const b = newGame(2);
  let differs = false;
  for (const ref of allAttributeRefs()) {
    const key = `${ref.kind}:${ref.id}`;
    if (a.market.baseValues[key] !== b.market.baseValues[key]) {
      differs = true;
      break;
    }
  }
  assert.ok(differs, 'expected base values to differ between seeds');
});

test('all six attributes have base values and demand', (t) => {
  const state = newGame(1);
  for (const ref of allAttributeRefs()) {
    const key = `${ref.kind}:${ref.id}`;
    assert.ok(key in state.market.baseValues, `missing baseValue ${key}`);
    assert.ok(key in state.market.demand, `missing demand ${key}`);
    assert.ok(state.market.demand[key] >= 0 && state.market.demand[key] <= 100);
  }
});

test('serialize round-trips through load', (t) => {
  const state = newGame(123);
  state.cash = 42;
  state.ticks = 5;
  state.day = 3;
  state.inventory.push({
    id: 'item-1',
    color: 'GREEN',
    shape: 'CUBE',
    acquisitionPrice: 7,
  });
  const saved = serialize(state);
  const restored = load(saved);
  assert.equal(restored.cash, 42);
  assert.equal(restored.ticks, 5);
  assert.equal(restored.day, 3);
  assert.equal(restored.inventory.length, 1);
  assert.equal(restored.inventory[0].id, 'item-1');
});

test('serialize does not carry internal runtime fields', (t) => {
  const state = newGame(1);
  const saved = serialize(state);
  assert.ok(!('_rng' in saved));
  assert.ok(!('_nextItemId' in saved));
});

test('sanitizeForClient strips private customer fields from browser state', (t) => {
  const state = newGame(1);
  state.customers[0].privateInventory = [{ id: 'item-1', color: 'GREEN', shape: 'CUBE', acquisitionPrice: 5 }];
  state.customers[0].financialSituation = 'desperate';
  state.customers[0].memories = [{ type: 'player_action', action: 'counteroffer' }];
  state.customers[0].beliefs = [{ content: 'player is rich', confidence: 0.8 }];
  state.customers[0].history = [{ type: 'visit', day: 1 }];

  const safe = sanitizeForClient(state);
  const cust = safe.customers[0];
  assert.ok(!('privateInventory' in cust));
  assert.ok(!('financialSituation' in cust));
  assert.ok(!('memories' in cust));
  assert.ok(!('beliefs' in cust));
  assert.ok(!('history' in cust));
  // Non-private fields remain.
  assert.equal(cust.id, state.customers[0].id);
  assert.equal(cust.name, state.customers[0].name);
});

test('load rejects malformed saves', (t) => {
  assert.throws(() => load(null));
  assert.throws(() => load({}));
  assert.throws(() => load({ schemaVersion: 99 }));
  assert.throws(() => load({ ...newGame(1), market: {} }));
});

test('validate returns no errors for a good state', (t) => {
  const state = newGame(5);
  assert.deepEqual(validate(state), []);
});

test('validate catches invalid customer', (t) => {
  const state = newGame(5);
  state.customers.push({ id: '' });
  const errors = validate(state);
  assert.ok(errors.length > 0);
});

test('validate catches invalid inventory item', (t) => {
  const state = newGame(5);
  state.inventory.push({ id: 'x', color: 'PURPLE', shape: 'CUBE', acquisitionPrice: 1 });
  const errors = validate(state);
  assert.ok(errors.some((e) => e.includes('color') || e.includes('Invalid inventory')));
});

test('isBankrupt and ticksRemaining', (t) => {
  const state = newGame(1);
  assert.equal(isBankrupt(state), false);
  assert.equal(ticksRemaining(state), TUNING.DAILY_INTERACTION_ALLOWANCE);
  state.allowanceUsed = TUNING.DAILY_INTERACTION_ALLOWANCE;
  assert.equal(ticksRemaining(state), 0);
  assert.equal(canInteract(state), false);
});

test('randomSeed returns a positive 32-bit seed', async (t) => {
  const { randomSeed } = await import('../lib/rng.js');
  const s = randomSeed();
  assert.ok(s > 0 && s <= 0xffffffff);
});
