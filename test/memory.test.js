import { test } from 'node:test';
import assert from 'node:assert';
import { newGame } from '../lib/game.js';
import { logEvent } from '../lib/game.js';
import {
  getCustomerEvents,
  addMemory,
  getMemories,
  addBelief,
  getBeliefs,
  buildCustomerContext,
} from '../lib/memory.js';

function seedEvents(state, customerId) {
  logEvent(state, 'customer_visit', { customerId, day: 1 });
  logEvent(state, 'item_purchased', { customerId, price: 10 });
  logEvent(state, 'customer_visit', { customerId: 'other', day: 2 });
  logEvent(state, 'item_purchased', { customerId, price: 20 });
/* newGame already logs game_start */
}

test('getCustomerEvents returns relevant events for a customer, newest first', (t) => {
  const state = newGame(1);
  seedEvents(state, 'marlo');
  const events = getCustomerEvents(state, 'marlo', 10);
  assert.equal(events.length, 4);
  assert.equal(events[0].type, 'item_purchased');
  assert.equal(events[0].price, 20);
  assert.equal(events[3].type, 'game_start');
});

test('getCustomerEvents excludes unrelated customers', (t) => {
  const state = newGame(1);
  seedEvents(state, 'marlo');
  const events = getCustomerEvents(state, 'jen', 10);
  // jen only has game_start (relevant to all).
  assert.ok(events.every((e) => e.customerId === 'jen' || e.type === 'game_start'));
});

test('getCustomerEvents bounds by maxEvents', (t) => {
  const state = newGame(1);
  for (let i = 0; i < 25; i++) {
    logEvent(state, 'item_purchased', { customerId: 'marlo', price: i });
  }
  const events = getCustomerEvents(state, 'marlo', 10);
  assert.equal(events.length, 10);
});

test('addMemory and getMemories return newest first, bounded', (t) => {
  const customer = { id: 'marlo', name: 'Marlo' };
  addMemory(customer, { text: 'old', createdAt: { day: 1 } });
  addMemory(customer, { text: 'new', createdAt: { day: 3 } });
  addMemory(customer, { text: 'mid', createdAt: { day: 2 } });
  const memories = getMemories(customer, 10);
  assert.equal(memories.length, 3);
  assert.equal(memories[0].text, 'new');
  assert.equal(memories[1].text, 'mid');
  assert.equal(memories[2].text, 'old');
});

test('getMemories respects max bound', (t) => {
  const customer = { id: 'marlo' };
  for (let i = 0; i < 20; i++) {
    addMemory(customer, { text: `m${i}`, createdAt: { day: i } });
  }
  assert.equal(getMemories(customer, 5).length, 5);
});

test('inaccessible memories are filtered out', (t) => {
  const customer = { id: 'marlo' };
  addMemory(customer, { text: 'forgotten', accessible: false });
  addMemory(customer, { text: 'remembered', accessible: true });
  assert.equal(getMemories(customer, 10).length, 1);
  assert.equal(getMemories(customer, 10)[0].text, 'remembered');
});

test('addBelief and getBeliefs carry confidence and evidence', (t) => {
  const customer = { id: 'marlo' };
  addBelief(customer, {
    text: 'The owner overvalues BLUE items.',
    confidence: 0.8,
    evidence: ['item_purchased#3'],
  });
  const beliefs = getBeliefs(customer, 10);
  assert.equal(beliefs.length, 1);
  assert.equal(beliefs[0].confidence, 0.8);
  assert.deepEqual(beliefs[0].evidence, ['item_purchased#3']);
});

test('buildCustomerContext returns bounded context', (t) => {
  const state = newGame(1);
  state.cash = 50;
  state.day = 3;
  state.allowanceUsed = 7;
  seedEvents(state, 'marlo');
  const customer = {
    id: 'marlo',
    name: 'Marlo',
    personality: 'desperate regular',
    visits: 2,
    circumstances: { urgency: 60 },
    memories: [],
    beliefs: [],
  };
  const ctx = buildCustomerContext(state, customer);
  assert.equal(ctx.customer.name, 'Marlo');
  assert.equal(ctx.shop.cash, 50);
  assert.equal(ctx.shop.day, 3);
  assert.equal(ctx.shop.ticksRemaining, 23);
  assert.equal(ctx.recentEvents.length, 4);
});
