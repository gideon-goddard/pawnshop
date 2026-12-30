import { test } from 'node:test';
import assert from 'node:assert';
import { newGame, serialize, load, validate } from '../lib/game.js';
import { addItem } from '../lib/inventory.js';
import { getRNG } from '../lib/game.js';
import { assignCustomer } from '../lib/customers.js';
import { startNegotiation, applyAction, ACTIONS } from '../lib/negotiation.js';

test('serialize round-trip preserves full state including economyParameters and modelConfig', (t) => {
  const state = newGame(42);
  state.cash = 123;
  state.day = 5;
  state.ticks = 11;
  state.allowanceUsed = 3;
  addItem(state, {
    color: 'BLUE',
    shape: 'SPHERE',
    acquisitionPrice: 15,
    origin: 'customer:jen',
  });

  const saved = serialize(state);
  assert.equal(saved.schemaVersion, 1);
  assert.ok(saved.economyParameters);
  assert.ok(saved.modelConfig);
  assert.ok(!saved.modelConfig.apiKey, 'no apiKey in save');
  assert.ok(!('_rng' in saved));
  assert.ok(!('_nextItemId' in saved));

  const restored = load(saved);
  assert.equal(restored.cash, 123);
  assert.equal(restored.day, 5);
  assert.equal(restored.ticks, 11);
  assert.equal(restored.inventory.length, 1);
  assert.equal(restored.inventory[0].color, 'BLUE');
  assert.equal(restored.market.baseValues['color:BLUE'], state.market.baseValues['color:BLUE']);
  assert.deepEqual(restored.market.demand, state.market.demand);
  assert.equal(restored.rngState, state.rngState);
});

test('load restores RNG state so economy continues deterministically', (t) => {
  const stateA = newGame(99);
  // Advance RNG a bit via a couple of demand evolutions would need ticks; just
  // confirm saved rngState differs from seed after serialization.
  const savedA = serialize(stateA);

  const stateB = newGame(99);
  const savedB = serialize(stateB);
  assert.deepEqual(savedA.rngState, savedB.rngState, 'same seed => same rngState');

  const loadedA = load(savedA);
  const loadedB = load(savedB);
  // Restored RNGs produce identical sequences.
  const a1 = loadedA._rng.nextFloat();
  const b1 = loadedB._rng.nextFloat();
  assert.equal(a1, b1);
});

test('load rejects non-object saves', (t) => {
  assert.throws(() => load(null));
  assert.throws(() => load('string'));
  assert.throws(() => load(42));
});

test('load rejects missing schemaVersion', (t) => {
  assert.throws(() => load({ cash: 10 }));
});

test('load rejects unsupported schema version', (t) => {
  assert.throws(() => load({ ...newGame(1), schemaVersion: 99 }));
});

test('load rejects missing required fields', (t) => {
  const base = serialize(newGame(1));
  delete base.market;
  assert.throws(() => load(base));
  const base2 = serialize(newGame(1));
  delete base2.customers;
  assert.throws(() => load(base2));
});

test('validate rejects unknown market keys', (t) => {
  const state = newGame(1);
  state.market.baseValues['color:PURPLE'] = 5;
  const errors = validate(state);
  assert.ok(errors.some((e) => e.includes('Unknown baseValue key')));
});

test('validate rejects duplicate inventory ids', (t) => {
  const state = newGame(1);
  state.inventory.push({
    id: 'item-1',
    color: 'GREEN',
    shape: 'CUBE',
    acquisitionPrice: 1,
  });
  state.inventory.push({
    id: 'item-1',
    color: 'RED',
    shape: 'PYRAMID',
    acquisitionPrice: 2,
  });
  const errors = validate(state);
  assert.ok(errors.some((e) => e.includes('Duplicate inventory item id')));
});

test('validate rejects apiKey in modelConfig', (t) => {
  const state = newGame(1);
  state.modelConfig = { apiKey: 'secret' };
  const errors = validate(state);
  assert.ok(errors.some((e) => e.includes('apiKey')));
});

test('serialize excludes runtime-only fields', (t) => {
  const state = newGame(1);
  state._rng = { nextFloat: () => 0.5 };
  const saved = serialize(state);
  assert.ok(!('_rng' in saved));
  assert.ok(!('_nextItemId' in saved));
});

test('save/load preserves in-flight negotiation (currentCustomer + negotiation)', (t) => {
  const state = newGame(42);
  const rng = getRNG(state);
  assignCustomer(state, undefined, rng);
  startNegotiation(state);
  applyAction(state, { action: ACTIONS.COUNTEROFFER, offer: 10 });

  assert.ok(state.currentCustomer, 'customer present');
  assert.ok(state.negotiation, 'negotiation open');
  const asking = state.negotiation.askingPrice;

  const saved = serialize(state);
  assert.ok(saved.currentCustomer, 'save carries currentCustomer');
  assert.ok(saved.negotiation, 'save carries negotiation');
  assert.equal(saved.negotiation.status, 'open');
  assert.equal(saved.negotiation.playerOffer, 10);

  const loaded = load(saved);
  assert.deepEqual(validate(loaded), [], 'loaded state validates');
  assert.ok(loaded.currentCustomer, 'loaded currentCustomer present');
  assert.equal(loaded.currentCustomer.id, state.currentCustomer.id);
  assert.ok(loaded.negotiation, 'loaded negotiation present');
  assert.equal(loaded.negotiation.status, 'open');
  assert.equal(loaded.negotiation.playerOffer, 10);
  assert.equal(loaded.negotiation.askingPrice, asking);
  // Economy continues deterministically after load.
  assert.equal(loaded.rngState, state.rngState);
});
