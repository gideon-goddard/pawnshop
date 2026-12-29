import { test } from 'node:test';
import assert from 'node:assert';
import { newGame } from '../lib/game.js';
import { addItem, removeItem, getItem, inventorySummary } from '../lib/inventory.js';

test('addItem creates a unique item with acquisition record', (t) => {
  const state = newGame(1);
  const item = addItem(state, {
    color: 'GREEN',
    shape: 'CUBE',
    acquisitionPrice: 10,
    origin: 'purchase',
  });
  assert.ok(item.id, 'item has an id');
  assert.equal(item.color, 'GREEN');
  assert.equal(item.shape, 'CUBE');
  assert.equal(item.acquisitionPrice, 10);
  assert.equal(item.origin, 'purchase');
  assert.equal(state.inventory.length, 1);
  assert.equal(state.eventLog[state.eventLog.length - 1].type, 'item_acquired');
});

test('addItem assigns unique ids across additions', (t) => {
  const state = newGame(1);
  const a = addItem(state, { color: 'GREEN', shape: 'CUBE', acquisitionPrice: 1 });
  const b = addItem(state, { color: 'BLUE', shape: 'SPHERE', acquisitionPrice: 2 });
  assert.notEqual(a.id, b.id);
  assert.equal(state.inventory.length, 2);
});

test('addItem rejects non-finite price', (t) => {
  const state = newGame(1);
  assert.throws(() =>
    addItem(state, { color: 'GREEN', shape: 'CUBE', acquisitionPrice: NaN })
  );
});

test('getItem and removeItem by id', (t) => {
  const state = newGame(1);
  const item = addItem(state, { color: 'RED', shape: 'PYRAMID', acquisitionPrice: 5 });
  assert.equal(getItem(state, item.id).id, item.id);
  const removed = removeItem(state, item.id);
  assert.equal(removed.id, item.id);
  assert.equal(getItem(state, item.id), null);
  assert.equal(state.inventory.length, 0);
});

test('removeItem returns undefined for missing id', (t) => {
  const state = newGame(1);
  assert.equal(removeItem(state, 'nope'), undefined);
});

test('inventorySummary derives counts from records', (t) => {
  const state = newGame(1);
  addItem(state, { color: 'GREEN', shape: 'CUBE', acquisitionPrice: 1 });
  addItem(state, { color: 'GREEN', shape: 'SPHERE', acquisitionPrice: 1 });
  addItem(state, { color: 'BLUE', shape: 'CUBE', acquisitionPrice: 1 });
  const summary = inventorySummary(state);
  assert.equal(summary.total, 3);
  assert.equal(summary.colors.GREEN, 2);
  assert.equal(summary.colors.BLUE, 1);
  assert.equal(summary.shapes.CUBE, 2);
  assert.equal(summary.shapes.SPHERE, 1);
});
