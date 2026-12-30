import { test } from 'node:test';
import assert from 'node:assert';
import { newGame } from '../lib/game.js';
import { getRNG } from '../lib/game.js';
import {
  selectCustomer,
  generateVisitCircumstances,
  assignCustomer,
  endVisit,
  kickOut,
} from '../lib/customers.js';

test('selectCustomer returns a roster customer deterministically', (t) => {
  const rng = { nextInt: (max) => 0 }; // always first customer
  const customer = selectCustomer(rng, 1);
  assert.ok(customer);
  assert.ok(customer.id);
  assert.ok(customer.weight > 0);
});

test('generateVisitCircumstances returns bounded visit state', (t) => {
  const customer = { id: 'marlo', name: 'Marlo' };
  const rng = { nextInt: () => 50, nextFloat: () => 0.5 };
  const c = generateVisitCircumstances(customer, rng, 3);
  assert.equal(c.urgency, 50);
  assert.equal(c.patience, 50);
  assert.equal(c.motivation, 50);
  assert.equal(c.reservationPriceFactor, 1.0); // 0.7 + 0.5*0.6
  assert.equal(c.financialPressure, 50);
  assert.equal(c.concealsMotivation, false); // 0.5 is not < 0.5
  assert.equal(c.generatedAt.day, 3);
});

test('assignCustomer picks a customer and sets visit circumstances', (t) => {
  const state = newGame(1);
  const rng = getRNG(state);
  const customer = assignCustomer(state, undefined, rng);
  assert.ok(customer);
  assert.equal(state.currentCustomer.id, customer.id);
  assert.ok(customer.circumstances);
  assert.equal(customer.visits, 1);
  assert.equal(state.currentCustomer.lastVisitDay, state.day);
  assert.equal(state.eventLog[state.eventLog.length - 1].type, 'customer_visit');
});

test('assignCustomer rejects when a customer is already present', (t) => {
  const state = newGame(1);
  const rng = getRNG(state);
  assignCustomer(state, undefined, rng);
  assert.throws(() => assignCustomer(state, undefined, rng));
});

test('assignCustomer selects specific customer by id', (t) => {
  const state = newGame(1);
  const rng = getRNG(state);
  const customer = assignCustomer(state, 'jen', rng);
  assert.equal(customer.id, 'jen');
  const roster = state.customers.find((c) => c.id === 'jen');
  assert.equal(roster.visits, 1);
  assert.equal(roster.lastVisitDay, 1);
});

test('endVisit clears current customer and negotiation', (t) => {
  const state = newGame(1);
  const rng = getRNG(state);
  assignCustomer(state, undefined, rng);
  state.negotiation = { status: 'open' };
  const customer = endVisit(state);
  assert.ok(customer);
  assert.equal(state.currentCustomer, null);
  assert.equal(state.negotiation, null);
});

test('endVisit returns null when no customer present', (t) => {
  const state = newGame(1);
  assert.equal(endVisit(state), null);
});

test('kickOut clears customer and logs event', (t) => {
  const state = newGame(1);
  const rng = getRNG(state);
  assignCustomer(state, 'marlo', rng);
  const customer = kickOut(state);
  assert.equal(customer.id, 'marlo');
  assert.equal(state.currentCustomer, null);
  const last = state.eventLog[state.eventLog.length - 1];
  assert.equal(last.type, 'customer_kicked');
  assert.equal(last.customerId, 'marlo');
});
