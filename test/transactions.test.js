import { test } from 'node:test';
import assert from 'node:assert';
import { newGame } from '../lib/game.js';
import {
  addItem,
  inventorySummary,
} from '../lib/inventory.js';
import {
  sellToShop,
  validateSellToShop,
  shopSellsItem,
  validateShopSellsItem,
  customerBuys,
  validateCustomerBuys,
} from '../lib/transactions.js';

test('sellToShop transfers cash to customer and adds item', (t) => {
  const state = newGame(1);
  state.cash = 50;
  const item = { id: 'cust-item', color: 'GREEN', shape: 'CUBE' };
  const acquired = sellToShop(state, { item, price: 20, customerId: 'marlo' });
  assert.equal(state.cash, 30);
  assert.equal(acquired.acquisitionPrice, 20);
  assert.equal(acquired.origin, 'customer:marlo');
  assert.equal(state.inventory.length, 1);
  assert.equal(state.eventLog[state.eventLog.length - 1].type, 'item_purchased');
});

test('sellToShop rejects insufficient cash', (t) => {
  const state = newGame(1);
  state.cash = 5;
  const item = { id: 'x', color: 'GREEN', shape: 'CUBE' };
  assert.throws(() => sellToShop(state, { item, price: 20, customerId: 'marlo' }));
});

test('sellToShop rejects non-positive price', (t) => {
  const state = newGame(1);
  state.cash = 100;
  const item = { id: 'x', color: 'GREEN', shape: 'CUBE' };
  const errors = validateSellToShop(state, { item, price: 0, customerId: 'marlo' });
  assert.ok(errors.length > 0);
});

test('shopSellsItem increases cash, removes item, reduces demand', (t) => {
  const state = newGame(1);
  state.cash = 10;
  state.market.demand['color:GREEN'] = 70;
  state.market.demand['shape:CUBE'] = 70;
  const item = addItem(state, { color: 'GREEN', shape: 'CUBE', acquisitionPrice: 3 });
  const result = shopSellsItem(state, { itemId: item.id, price: 12, buyer: 'market' });
  assert.equal(state.cash, 22);
  assert.equal(result.item.id, item.id);
  assert.equal(state.inventory.length, 0);
  assert.equal(state.market.demand['color:GREEN'], 60);
  assert.equal(state.market.demand['shape:CUBE'], 60);
  assert.equal(state.eventLog[state.eventLog.length - 1].type, 'item_sold');
});

test('shopSellsItem rejects missing item and bad price', (t) => {
  const state = newGame(1);
  assert.throws(() =>
    shopSellsItem(state, { itemId: 'nope', price: 5, buyer: 'market' })
  );
  const errors = validateShopSellsItem(state, { itemId: 'nope', price: -1, buyer: 'x' });
  assert.ok(errors.length > 0);
});

test('customerBuys is a buyback through shopSellsItem', (t) => {
  const state = newGame(1);
  state.cash = 0;
  const item = addItem(state, { color: 'RED', shape: 'PYRAMID', acquisitionPrice: 4 });
  const result = customerBuys(state, { itemId: item.id, offer: 8, customerId: 'jen' });
  assert.equal(state.cash, 8);
  assert.equal(result.item.id, item.id);
  const errors = validateCustomerBuys(state, { itemId: 'nope', offer: 1, customerId: 'jen' });
  assert.ok(errors.length > 0);
});

test('buy does not increase demand (README: buying adds inventory, no demand increase)', (t) => {
  const state = newGame(1);
  const before = { ...state.market.demand };
  state.cash = 100;
  sellToShop(state, {
    item: { id: 'i', color: 'GREEN', shape: 'CUBE' },
    price: 10,
    customerId: 'marlo',
  });
  for (const key of Object.keys(before)) {
    assert.equal(state.market.demand[key], before[key]);
  }
});
