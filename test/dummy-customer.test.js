import { test } from 'node:test';
import assert from 'node:assert';
import { createDummyCustomer, IS_DUMMY } from '../lib/dummy-customer.js';

test('dummy customer is deterministic given a seed', (t) => {
  const a = createDummyCustomer(42);
  const b = createDummyCustomer(42);
  const negotiation = { askingPrice: 30, playerOffer: null, currentOffer: 30 };
  const state = { cash: 100 };
  const ra = a.respond(null, state, negotiation);
  const rb = b.respond(null, state, negotiation);
  assert.deepEqual(ra, rb);
});

test('different seeds can produce different behavior', (t) => {
  const a = createDummyCustomer(1);
  const b = createDummyCustomer(999);
  const negotiation = { askingPrice: 30, playerOffer: null, currentOffer: 30 };
  const state = { cash: 100 };
  let differs = false;
  for (let i = 0; i < 50; i++) {
    const ra = a.respond(null, state, negotiation);
    const rb = b.respond(null, state, negotiation);
    if (ra.action !== rb.action || ra.offer !== rb.offer) {
      differs = true;
      break;
    }
  }
  assert.ok(differs, 'expected different seeds to diverge');
});

test('dummy accepts high offers (>= 80% of asking)', (t) => {
  const dummy = createDummyCustomer(0); // seed 0 never walks away on first call? verify below
  const negotiation = { askingPrice: 30, playerOffer: 25, currentOffer: 25 };
  const state = { cash: 100 };
  // Force multiple responses until one accepts or counteroffers below asking.
  let accepted = false;
  for (let i = 0; i < 100; i++) {
    const r = dummy.respond(null, state, negotiation);
    if (r.action === 'accept') {
      accepted = true;
      assert.equal(r.offer, 25);
      break;
    }
  }
  assert.ok(accepted, 'expected dummy to accept a >=80% offer eventually');
});

test('dummy counteroffers below 80% of asking', (t) => {
  const dummy = createDummyCustomer(0);
  const negotiation = { askingPrice: 30, playerOffer: 20, currentOffer: 30 };
  const state = { cash: 100 };
  let countered = false;
  for (let i = 0; i < 100; i++) {
    const r = dummy.respond(null, state, negotiation);
    if (r.action === 'counteroffer') {
      countered = true;
      assert.equal(r.offer, 27); // 90% of 30
      break;
    }
  }
  assert.ok(countered, 'expected dummy to counteroffer');
});

test('IS_DUMMY flag is true', (t) => {
  assert.equal(IS_DUMMY, true);
});
