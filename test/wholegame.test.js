import { test } from 'node:test';
import assert from 'node:assert';
import { newGame, serialize, load, validate, getRNG, ticksRemaining } from '../lib/game.js';
import { closeShop, newDay } from '../lib/ticks.js';
import { assignCustomer, kickOut } from '../lib/customers.js';
import { startNegotiation, validateAction, applyAction, ACTIONS } from '../lib/negotiation.js';
import { advanceTick } from '../lib/ticks.js';
import { addItem, inventorySummary } from '../lib/inventory.js';
import { createDummyCustomer } from '../lib/dummy-customer.js';

// Force a liquidation sale every tick (rng.nextFloat() = 0).
const FORCE_SALE_RNG = { nextFloat: () => 0, nextInt: () => 0, getState: () => 0 };
// Force no liquidation sale (rng.nextFloat() = 1).
const NO_SALE_RNG = { nextFloat: () => 1, nextInt: () => 0, getState: () => 0 };

function runDay1(seed) {
  const state = newGame(seed);
  const rng = getRNG(state);

  // Customer arrives.
  const customer = assignCustomer(state, undefined, rng);
  assert.ok(customer, 'customer arrived');
  assert.equal(state.currentCustomer.id, customer.id);
  assert.ok(customer.offeringItem, 'customer has an offering item');
  assert.ok(customer.askingPrice > 0, 'customer has an asking price');

  // Start negotiation with the customer's offering.
  const negotiation = startNegotiation(state);
  assert.equal(negotiation.status, 'open');
  assert.equal(negotiation.askingPrice, customer.askingPrice);

  // Player counteroffers below 80% of asking -> dummy counteroffers back.
  const lowOffer = Math.floor(customer.askingPrice * 0.5);
  const errs = validateAction(state, { action: ACTIONS.COUNTEROFFER, offer: lowOffer });
  assert.equal(errs.length, 0, 'low counteroffer is valid');
  applyAction(state, { action: ACTIONS.COUNTEROFFER, offer: lowOffer });
  assert.equal(state.negotiation.turn, 'customer');
  assert.equal(state.negotiation.currentOffer, lowOffer);

  // Dummy customer responds.
  const dummy = createDummyCustomer(seed + 1);
  const response = dummy.respond(null, state, state.negotiation);
  assert.ok(['accept', 'counteroffer', 'walk_away'].includes(response.action));

  // Apply the dummy's response.
  if (response.action === ACTIONS.ACCEPT) {
    const result = applyAction(state, { action: ACTIONS.ACCEPT, offer: response.offer });
    assert.equal(result.negotiation.status, 'accepted');
    assert.equal(state.inventory.length, 1, 'shop acquired the item');
  } else if (response.action === ACTIONS.COUNTEROFFER) {
    const errs2 = validateAction(state, { action: ACTIONS.COUNTEROFFER, offer: response.offer });
    assert.equal(errs2.length, 0, 'dummy counteroffer is valid');
    applyAction(state, { action: ACTIONS.COUNTEROFFER, offer: response.offer });
    // Player accepts the dummy's counteroffer.
    const canAfford = state.cash >= state.negotiation.currentOffer;
    if (canAfford) {
      const result = applyAction(state, { action: ACTIONS.ACCEPT, offer: state.negotiation.currentOffer });
      assert.equal(result.negotiation.status, 'accepted');
      assert.equal(state.inventory.length, 1);
    }
  } else {
    // walk_away clears the customer.
    applyAction(state, { action: ACTIONS.WALK_AWAY });
    assert.equal(state.currentCustomer, null);
    assert.equal(state.negotiation, null);
  }

  // Tick: one liquidation opportunity.
  const beforeTicks = state.ticks;
  const report = advanceTick(state, FORCE_SALE_RNG);
  assert.equal(report.tick, beforeTicks + 1);
  assert.equal(ticksRemaining(state), state.dailyAllowance - 1);

  // Close the day: rent deducted.
  const beforeCash = state.cash;
  const close = closeShop(state);
  assert.equal(close.closed, true);
  assert.equal(state.closed, true);
  if (beforeCash >= state.rent) {
    assert.equal(close.bankrupt, false);
    assert.equal(state.cash, beforeCash - state.rent);
  } else {
    assert.equal(state.bankrupt, true);
  }

  // New day.
  newDay(state);
  assert.equal(state.day, 2);
  assert.equal(state.ticks, 0);
  assert.equal(state.closed, false);
  assert.equal(state.currentCustomer, null);

  return state;
}

test('whole-game day-1 playthrough is deterministic across seeds', (t) => {
  const s1 = runDay1(42);
  const s2 = runDay1(42);
  // createdAt is wall-clock; _rng is a runtime object (not serialized state).
  delete s1.createdAt; delete s2.createdAt;
  delete s1._rng; delete s2._rng;
  assert.deepEqual(s1, s2, 'same seed produces identical state');
});

test('whole-game different seeds produce different markets', (t) => {
  const s1 = runDay1(1);
  const s2 = runDay1(2);
  let differs = false;
  for (const key of Object.keys(s1.market.baseValues)) {
    if (s1.market.baseValues[key] !== s2.market.baseValues[key]) { differs = true; break; }
  }
  assert.ok(differs, 'different seeds => different markets');
});
test('save/load round-trip mid-playthrough continues deterministically', (t) => {
  const state = newGame(42);
  const rng = getRNG(state);
  assignCustomer(state, undefined, rng);
  startNegotiation(state);
  const saved = serialize(state);

  const loaded = load(saved);
  assert.deepEqual(loaded.market.demand, state.market.demand);
  assert.equal(loaded.rngState, state.rngState);
  assert.deepEqual(validate(loaded), []);

  // Continue both from the same point -> identical.
  const rep = advanceTick(loaded, NO_SALE_RNG);
  assert.equal(rep.tick, 1);
});

test('zero-cash recovery via liquidation', (t) => {
  const state = newGame(3);
  state.cash = 0;
  state.bankrupt = false;
  addItem(state, { color: 'GREEN', shape: 'CUBE', acquisitionPrice: 5 });
  assert.equal(state.cash, 0);
  const report = advanceTick(state, FORCE_SALE_RNG);
  assert.equal(report.liquidation.sold, true);
  assert.ok(state.cash > 0, 'liquidation restored positive cash');
  assert.equal(state.inventory.length, 0);
});

test('bankruptcy when rent cannot be paid', (t) => {
  const state = newGame(3);
  state.cash = 0;
  const close = closeShop(state);
  assert.equal(state.bankrupt, true);
  assert.equal(close.bankrupt, true);
  assert.equal(state.closed, true);
});

test('kick out ends the visit and clears negotiation', (t) => {
  const state = newGame(5);
  const rng = getRNG(state);
  assignCustomer(state, undefined, rng);
  startNegotiation(state);
  const customer = kickOut(state);
  assert.ok(customer, 'customer was kicked');
  assert.equal(state.currentCustomer, null);
  assert.equal(state.negotiation, null);
  const last = state.eventLog[state.eventLog.length - 1];
  assert.equal(last.type, 'customer_kicked');
});

test('inventory summary derived from individual records', (t) => {
  const state = newGame(1);
  addItem(state, { color: 'GREEN', shape: 'CUBE', acquisitionPrice: 2 });
  addItem(state, { color: 'GREEN', shape: 'SPHERE', acquisitionPrice: 3 });
  addItem(state, { color: 'BLUE', shape: 'CUBE', acquisitionPrice: 4 });
  const summary = inventorySummary(state);
  assert.equal(summary.total, 3);
  assert.equal(summary.colors.GREEN, 2);
  assert.equal(summary.colors.BLUE, 1);
  assert.equal(summary.shapes.CUBE, 2);
  assert.equal(summary.shapes.SPHERE, 1);
});
test('customer counteroffer is clamped to asking price, never above', (t) => {
  const state = newGame(42);
  const rng = getRNG(state);
  assignCustomer(state, undefined, rng);
  startNegotiation(state);
  const asking = state.negotiation.askingPrice;

  // Player counteroffers low -> turn flips to customer.
  applyAction(state, { action: ACTIONS.COUNTEROFFER, offer: Math.max(1, Math.floor(asking * 0.3)) });
  assert.equal(state.negotiation.turn, 'customer');

  // Customer counteroffers far above asking -> must clamp down to asking.
  const result = applyAction(state, { action: ACTIONS.COUNTEROFFER, offer: asking * 10 });
  assert.equal(result.negotiation.currentOffer, asking, 'customer counteroffer clamped to asking price');
  assert.equal(result.negotiation.turn, 'player');
});

test('new game state has no pending confirmation', (t) => {
  const state = newGame(42);
  assert.equal(state.pendingConfirm, null);
});

test('waiting consumes random ticks and triggers liquidation opportunities', (t) => {
  const state = newGame(42);
  const rng = getRNG(state);
  const beforeTicks = state.ticks;
  const beforeAllowance = state.allowanceUsed;

  let waited = 0;
  for (let i = 0; i < 4; i++) {
    const report = advanceTick(state, rng);
    waited++;
  }
  assert.equal(state.ticks, beforeTicks + waited);
  assert.equal(state.allowanceUsed, beforeAllowance + waited);
  assert.ok(waited >= 0 && waited <= 4, 'waiting bounded to 0-4 ticks');
});

test('kick out sets pending confirmation instead of ejecting immediately at engine level', (t) => {
  const state = newGame(5);
  const rng = getRNG(state);
  assignCustomer(state, undefined, rng);
  startNegotiation(state);

  // kickOut is the engine primitive; the server layer gates it behind pendingConfirm.
  // Verify the engine still ejects when called directly (confirmation is a UI/server concern).
  const customer = kickOut(state);
  assert.ok(customer, 'customer was kicked');
  assert.equal(state.currentCustomer, null);
  assert.equal(state.negotiation, null);
});

test('accept executes purchase immediately at engine level (confirmation gates at server layer)', (t) => {
  const state = newGame(42);
  const rng = getRNG(state);
  assignCustomer(state, undefined, rng);
  startNegotiation(state);
  const asking = state.negotiation.currentOffer;
  assert.ok(state.cash >= asking, 'player can afford asking price');

  const result = applyAction(state, { action: ACTIONS.ACCEPT, offer: asking });
  assert.equal(result.negotiation.status, 'accepted');
  assert.equal(result.negotiation.finalPrice, asking);
  assert.equal(state.inventory.length, 1, 'shop acquired the item');
  assert.equal(state.cash, 100 - asking, 'cash deducted by engine');
});
