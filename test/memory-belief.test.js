import { test } from 'node:test';
import assert from 'node:assert';
import { newGame, getRNG, serialize, load, validate } from '../lib/game.js';
import { assignCustomer } from '../lib/customers.js';
import { startNegotiation, applyAction, ACTIONS } from '../lib/negotiation.js';
import { advanceTick } from '../lib/ticks.js';
import {
  addMemory,
  addBelief,
  getMemories,
  getBeliefs,
  buildCustomerContext,
} from '../lib/memory.js';

// Force no liquidation sale so tick outcomes are deterministic.
const NO_SALE_RNG = { nextFloat: () => 1, getState: () => 0 };

function setupNegotiation(seed) {
  const state = newGame(seed);
  const rng = getRNG(state);
  const customer = assignCustomer(state, undefined, rng);
  startNegotiation(state);
  // state.currentCustomer is the serialized visit object (copy of roster entry).
  return { state, customer: state.currentCustomer, rng };
}

test('addMemory appends with confidence and accessible flag', (t) => {
  const { state, customer } = setupNegotiation(1);
  addMemory(customer, {
    type: 'player_action',
    action: ACTIONS.COUNTEROFFER,
    offer: 20,
    createdAt: { tick: state.ticks, day: state.day },
  });
  const memories = getMemories(customer);
  assert.equal(memories.length, 1);
  assert.equal(memories[0].action, ACTIONS.COUNTEROFFER);
  assert.equal(memories[0].offer, 20);
  assert.equal(memories[0].confidence, 1.0);
  assert.equal(memories[0].accessible, true);
});

test('addBelief appends with confidence and evidence', (t) => {
  const { state, customer } = setupNegotiation(1);
  addBelief(customer, {
    content: 'The player overvalues BLUE items.',
    confidence: 0.7,
    evidence: [{ type: 'offer', amount: 20, tick: state.ticks }],
  });
  const beliefs = getBeliefs(customer);
  assert.equal(beliefs.length, 1);
  assert.equal(beliefs[0].content, 'The player overvalues BLUE items.');
  assert.equal(beliefs[0].confidence, 0.7);
  assert.equal(beliefs[0].evidence.length, 1);
});

test('buildCustomerContext returns bounded context with memories and beliefs', (t) => {
  const { state, customer } = setupNegotiation(1);
  addMemory(customer, { type: 'observation', content: 'noted' });
  addBelief(customer, { content: 'believed', confidence: 0.5 });
  const context = buildCustomerContext(state, customer);
  assert.equal(context.customer.id, customer.id);
  assert.equal(context.memories.length, 1);
  assert.equal(context.beliefs.length, 1);
  assert.ok(context.shop.cash !== undefined);
});

test('memories and beliefs survive serialize/load round-trip', (t) => {
  const { state, customer } = setupNegotiation(42);
  addMemory(customer, { type: 'player_action', action: ACTIONS.ACCEPT, offer: 30 });
  addBelief(customer, { content: 'player is generous', confidence: 0.8 });

  const fullState = { ...state };
  const serialized = serialize(fullState);
  assert.ok(serialized.currentCustomer.memories);
  assert.ok(serialized.currentCustomer.beliefs);

  const loaded = load(serialized);
  assert.deepEqual(validate(loaded), []);
  const loadedCustomer = loaded.currentCustomer;
  assert.ok(loadedCustomer, 'currentCustomer restored');
  assert.equal(loadedCustomer.memories[0].action, ACTIONS.ACCEPT);
  assert.equal(loadedCustomer.beliefs[0].content, 'player is generous');
});
