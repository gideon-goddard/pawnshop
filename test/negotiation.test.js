import { test } from 'node:test';
import assert from 'node:assert';
import { newGame } from '../lib/game.js';
import { getRNG } from '../lib/game.js';
import { assignCustomer } from '../lib/customers.js';
import {
  startNegotiation,
  validateAction,
  applyAction,
  ACTIONS,
  abandonNegotiation,
} from '../lib/negotiation.js';

function setup(state) {
  const rng = getRNG(state);
  const customer = assignCustomer(state, 'marlo', rng);
  return customer;
}

test('startNegotiation creates an open negotiation', (t) => {
  const state = newGame(1);
  state.cash = 100;
  setup(state);
  const negotiation = startNegotiation(state, {
    customerId: 'marlo',
    item: { id: 'c1', color: 'GREEN', shape: 'CUBE' },
    askingPrice: 30,
  });
  assert.equal(negotiation.status, 'open');
  assert.equal(negotiation.askingPrice, 30);
  assert.equal(negotiation.currentOffer, 30);
  assert.equal(negotiation.turn, 'player');
  assert.equal(negotiation.customerId, 'marlo');
/* negotiation does not emit an event on start */
});

test('startNegotiation rejects when negotiation already open', (t) => {
  const state = newGame(1);
  state.cash = 100;
  setup(state);
  startNegotiation(state, {
    customerId: 'marlo',
    item: { id: 'c1', color: 'GREEN', shape: 'CUBE' },
    askingPrice: 30,
  });
  assert.throws(() =>
    startNegotiation(state, {
      customerId: 'marlo',
      item: { id: 'c2', color: 'RED', shape: 'PYRAMID' },
      askingPrice: 40,
    })
  );
});

test('startNegotiation rejects invalid item or price', (t) => {
  const state = newGame(1);
  state.cash = 100;
  setup(state);
  assert.throws(() =>
    startNegotiation(state, { customerId: 'marlo', item: {}, askingPrice: 30 })
  );
  assert.throws(() =>
    startNegotiation(state, {
      customerId: 'marlo',
      item: { id: 'c1', color: 'GREEN', shape: 'CUBE' },
      askingPrice: -5,
    })
  );
});

test('validateAction accept requires matching offer and sufficient cash', (t) => {
  const state = newGame(1);
  state.cash = 100;
  setup(state);
  startNegotiation(state, {
    customerId: 'marlo',
    item: { id: 'c1', color: 'GREEN', shape: 'CUBE' },
    askingPrice: 30,
  });

  // Matching offer, sufficient cash → valid.
  assert.deepEqual(validateAction(state, { action: ACTIONS.ACCEPT, offer: 30 }), []);

  // Mismatched offer → invalid.
  const errors1 = validateAction(state, { action: ACTIONS.ACCEPT, offer: 25 });
  assert.ok(errors1.length > 0);

  // Insufficient cash → invalid.
  state.cash = 10;
  const errors2 = validateAction(state, { action: ACTIONS.ACCEPT, offer: 30 });
  assert.ok(errors2.some((e) => e.includes('Insufficient cash')));
});

test('validateAction counteroffer requires positive offer', (t) => {
  const state = newGame(1);
  state.cash = 100;
  setup(state);
  startNegotiation(state, {
    customerId: 'marlo',
    item: { id: 'c1', color: 'GREEN', shape: 'CUBE' },
    askingPrice: 30,
  });
  assert.deepEqual(
    validateAction(state, { action: ACTIONS.COUNTEROFFER, offer: 20 }),
    []
  );
  const errors = validateAction(state, { action: ACTIONS.COUNTEROFFER, offer: 0 });
  assert.ok(errors.length > 0);
});

test('applyAction accept completes purchase and removes customer item', (t) => {
  const state = newGame(1);
  state.cash = 100;
  setup(state);
  startNegotiation(state, {
    customerId: 'marlo',
    item: { id: 'c1', color: 'GREEN', shape: 'CUBE' },
    askingPrice: 30,
  });
  const { acquired, negotiation } = applyAction(state, {
    action: ACTIONS.ACCEPT,
    offer: 30,
  });
  assert.equal(state.cash, 70);
  assert.equal(negotiation.status, 'accepted');
  assert.equal(acquired.color, 'GREEN');
  assert.equal(acquired.acquisitionPrice, 30);
});

test('applyAction counteroffer sets player offer and flips turn', (t) => {
  const state = newGame(1);
  setup(state);
  startNegotiation(state, {
    customerId: 'marlo',
    item: { id: 'c1', color: 'GREEN', shape: 'CUBE' },
    askingPrice: 30,
  });
  const { negotiation } = applyAction(state, {
    action: ACTIONS.COUNTEROFFER,
    offer: 20,
  });
  assert.equal(negotiation.playerOffer, 20);
  assert.equal(negotiation.currentOffer, 20);
  assert.equal(negotiation.turn, 'customer');
});

test('applyAction reject ends negotiation', (t) => {
  const state = newGame(1);
  setup(state);
  startNegotiation(state, {
    customerId: 'marlo',
    item: { id: 'c1', color: 'GREEN', shape: 'CUBE' },
    askingPrice: 30,
  });
  const { negotiation } = applyAction(state, { action: ACTIONS.REJECT });
  assert.equal(negotiation.status, 'rejected');
});

test('applyAction walk_away ends negotiation and clears customer', (t) => {
  const state = newGame(1);
  setup(state);
  startNegotiation(state, {
    customerId: 'marlo',
    item: { id: 'c1', color: 'GREEN', shape: 'CUBE' },
    askingPrice: 30,
  });
  const { negotiation } = applyAction(state, { action: ACTIONS.WALK_AWAY });
  assert.equal(negotiation.status, 'walked_away');
  assert.equal(state.currentCustomer, null);
  assert.equal(state.negotiation, null);
});

test('validateAction rejects when no open negotiation', (t) => {
  const state = newGame(1);
  const errors = validateAction(state, { action: ACTIONS.ACCEPT, offer: 10 });
  assert.ok(errors.some((e) => e.includes('No open negotiation')));
});

test('abandonNegotiation marks and clears negotiation', (t) => {
  const state = newGame(1);
  setup(state);
  startNegotiation(state, {
    customerId: 'marlo',
    item: { id: 'c1', color: 'GREEN', shape: 'CUBE' },
    askingPrice: 30,
  });
  const abandoned = abandonNegotiation(state);
  assert.equal(abandoned.status, 'abandoned');
  assert.equal(state.negotiation, null);
});
