import { test } from 'node:test';
import assert from 'node:assert';
import { newGame, serialize, load, validate, getRNG, ticksRemaining } from '../lib/game.js';
import { assignCustomer } from '../lib/customers.js';
import {
  startNegotiation,
  validateAction,
  applyAction,
  ACTIONS,
  abandonNegotiation,
} from '../lib/negotiation.js';
import { advanceTick } from '../lib/ticks.js';

// Force no liquidation sale so tick outcomes are deterministic.
const NO_SALE_RNG = { nextFloat: () => 1, getState: () => 0 };

function setupNegotiation(seed) {
  const state = newGame(seed);
  const rng = getRNG(state);
  const customer = assignCustomer(state, undefined, rng);
  startNegotiation(state);
  return { state, customer, rng };
}

test('player counteroffer via free text sets offer and flips turn to customer', (t) => {
  const { state } = setupNegotiation(42);
  const beforeTicks = state.ticks;
  const asking = state.negotiation.askingPrice;
  const offer = Math.max(1, Math.floor(asking * 0.6));

  const errs = validateAction(state, { action: ACTIONS.COUNTEROFFER, offer });
  assert.equal(errs.length, 0, 'counteroffer is valid');
  applyAction(state, { action: ACTIONS.COUNTEROFFER, offer });
  assert.equal(state.negotiation.status, 'open');
  assert.equal(state.negotiation.turn, 'customer');
  const result = applyAction(state, { action: ACTIONS.ACCEPT, offer: state.negotiation.currentOffer });
  assert.equal(result.negotiation.status, 'accepted');
  assert.equal(state.inventory.length, 1, 'shop acquired the item');
});

test('player accept completes purchase and clears negotiation', (t) => {
  const { state } = setupNegotiation(42);
  assert.ok(state.cash >= state.negotiation.currentOffer, 'player can afford asking');

  const errs = validateAction(state, {
    action: ACTIONS.ACCEPT,
    offer: state.negotiation.currentOffer,
  });
  assert.equal(errs.length, 0, 'accept is valid');
  const beforeCash = state.cash;
  const offer = state.negotiation.currentOffer;
  const result = applyAction(state, { action: ACTIONS.ACCEPT, offer });
  assert.equal(result.negotiation.status, 'accepted');
  assert.equal(state.inventory.length, 1, 'shop acquired the item');
  assert.equal(state.cash, beforeCash - offer, 'cash deducted by engine');
});

test('player walk_away ends negotiation and clears customer', (t) => {
  const { state } = setupNegotiation(42);
  const result = applyAction(state, { action: ACTIONS.WALK_AWAY });
  assert.equal(result.negotiation.status, 'walked_away');
  assert.equal(state.currentCustomer, null);
  assert.equal(state.negotiation, null);
});

test('tick after player action consumes allowance and may liquidate', (t) => {
  const { state, rng } = setupNegotiation(42);
  applyAction(state, { action: ACTIONS.COUNTEROFFER, offer: 5 });
  const before = state.ticks;
  const report = advanceTick(state, rng);
  assert.equal(report.tick, before + 1);
  assert.equal(ticksRemaining(state), state.dailyAllowance - state.allowanceUsed);
});

test('save/load round-trip preserves negotiation after player counteroffer + tick', (t) => {
  const { state, rng } = setupNegotiation(42);
  applyAction(state, { action: ACTIONS.COUNTEROFFER, offer: 7 });
  advanceTick(state, rng);

  const saved = serialize(state);
  assert.ok(saved.negotiation, 'negotiation carried in save');
  assert.equal(saved.negotiation.playerOffer, 7);

  const loaded = load(saved);
  assert.deepEqual(validate(loaded), [], 'loaded state validates');
  assert.equal(loaded.negotiation.status, 'open');
  assert.equal(loaded.negotiation.playerOffer, 7);
  assert.equal(loaded.negotiation.turn, 'customer');
  assert.equal(loaded.ticks, state.ticks);
  assert.equal(loaded.rngState, state.rngState);
});
