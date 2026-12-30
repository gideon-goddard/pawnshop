import { test } from 'node:test';
import assert from 'node:assert';
import { newGame } from '../lib/game.js';
import { addItem } from '../lib/inventory.js';
import {
  advanceTick,
  liquidationOpportunity,
  liquidationProbability,
  closeShop,
  newDay,
} from '../lib/ticks.js';
import { TUNING } from '../lib/tuning.js';

test('advanceTick consumes allowance and returns liquidation report', (t) => {
  const state = newGame(1);
  const rng = { nextFloat: () => 0.99, nextInt: () => 0, getState: () => 0 }; // never triggers sale
  const report = advanceTick(state, rng);
  assert.equal(state.ticks, 1);
  assert.equal(state.allowanceUsed, 1);
  assert.equal(report.tick, 1);
  assert.equal(report.liquidation.sold, false);
});

test('liquidationOpportunity does not sell when rng fails', (t) => {
  const state = newGame(1);
  addItem(state, { color: 'GREEN', shape: 'CUBE', acquisitionPrice: 5 });
  const before = [...state.inventory];
  const rng = { nextFloat: () => 1.0, nextInt: () => 0, getState: () => 0 }; // never buy
  const result = liquidationOpportunity(state, rng);
  assert.equal(result.sold, false);
  assert.equal(state.inventory.length, before.length);
});

test('liquidationOpportunity sells an item when rng passes', (t) => {
  const state = newGame(1);
  state.cash = 100;
  addItem(state, { color: 'GREEN', shape: 'CUBE', acquisitionPrice: 5 });
  const rng = { nextFloat: () => 0.0, getState: () => 0 }; // always buy
  const result = liquidationOpportunity(state, rng);
  assert.equal(result.sold, true);
  assert.equal(state.inventory.length, 0);
  assert.ok(state.cash > 100);
  assert.equal(result.price >= 1, true);
});

test('liquidationProbability is between 0 and 1', (t) => {
  const state = newGame(1);
  const p = liquidationProbability(state);
  assert.ok(p >= 0 && p <= 1);
});

test('liquidationProbability decreases with saturation', (t) => {
  const state = newGame(1);
  const base = liquidationProbability(state);
  for (let i = 0; i < 6; i++) {
    addItem(state, { color: 'GREEN', shape: 'CUBE', acquisitionPrice: 0 });
  }
  const saturated = liquidationProbability(state);
  assert.ok(saturated < base);
});

test('closeShop deducts rent', (t) => {
  const state = newGame(1);
  state.cash = 100;
  const result = closeShop(state);
  assert.equal(state.cash, 100 - TUNING.DAILY_RENT);
  assert.equal(state.closed, true);
  assert.equal(result.rent, TUNING.DAILY_RENT);
  assert.equal(result.bankrupt, false);
});

test('closeShop marks bankrupt when cash insufficient', (t) => {
  const state = newGame(1);
  state.cash = 0;
  const result = closeShop(state);
  assert.equal(state.bankrupt, true);
  assert.equal(result.bankrupt, true);
});

test('closeShop is idempotent', (t) => {
  const state = newGame(1);
  state.cash = 100;
  closeShop(state);
  const cashAfterFirst = state.cash;
  closeShop(state);
  assert.equal(state.cash, cashAfterFirst);
});

test('newDay resets ticks and allowance, increments day', (t) => {
  const state = newGame(1);
  state.ticks = 25;
  state.allowanceUsed = 25;
  state.closed = true;
  state.day = 3;
  newDay(state);
  assert.equal(state.day, 4);
  assert.equal(state.ticks, 0);
  assert.equal(state.allowanceUsed, 0);
  assert.equal(state.closed, false);
});

test('advanceTick returns null liquidation when closed or bankrupt', (t) => {
  const state = newGame(1);
  state.closed = true;
  const rng = { nextFloat: () => 0, getState: () => 0 };
  const report = advanceTick(state, rng);
  assert.equal(report.liquidation, null);
  assert.equal(state.ticks, 0);
});
