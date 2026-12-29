import { test } from 'node:test';
import assert from 'node:assert';
import { newGame } from '../lib/game.js';
import { TUNING } from '../lib/tuning.js';
import {
  resaleValue,
  attributeCounts,
  saturationPenalty,
  demandAdjustment,
  reduceDemandForSale,
  evolveDemand,
} from '../lib/economy.js';

function makeState() {
  const state = newGame(1);
  // Give items known attributes without touching base values/demand.
  state.inventory = [];
  return state;
}

test('resale value uses base values + demand adjustment, not purchase price', (t) => {
  const state = makeState();
  const item = { id: 'i1', color: 'GREEN', shape: 'CUBE', acquisitionPrice: 999 };
  const vExpensive = resaleValue(item, state);
  item.acquisitionPrice = 0;
  const vCheap = resaleValue(item, state);
  assert.equal(vExpensive, vCheap, 'purchase price must not influence resale value');
});

test('resale value increases with demand', (t) => {
  const state = makeState();
  const item = { id: 'i1', color: 'GREEN', shape: 'CUBE', acquisitionPrice: 0 };
  const vLow = resaleValue(item, state);
  state.market.demand['color:GREEN'] = 100;
  state.market.demand['shape:CUBE'] = 100;
  const vHigh = resaleValue(item, state);
  assert.ok(vHigh > vLow, 'higher demand must increase resale value');
});

test('resale value decreases with saturation', (t) => {
  const state = makeState();
  const item = { id: 'i1', color: 'GREEN', shape: 'CUBE', acquisitionPrice: 0 };
  // Add 5 more GREEN CUBEs so count exceeds the saturation threshold (3).
  for (let i = 2; i <= 6; i++) {
    state.inventory.push({ id: `i${i}`, color: 'GREEN', shape: 'CUBE', acquisitionPrice: 0 });
  }
  const vSaturated = resaleValue(item, state);
  state.inventory = [{ id: 'i1', color: 'GREEN', shape: 'CUBE', acquisitionPrice: 0 }];
  const vNormal = resaleValue(item, state);
  assert.ok(vSaturated < vNormal, 'saturation must reduce resale value');
});

test('saturation affects all items sharing an attribute', (t) => {
  const state = makeState();
  const base = resaleValue(
    { id: 'a', color: 'GREEN', shape: 'CUBE', acquisitionPrice: 0 },
    state
  );
  // Fill inventory with GREEN items of a different shape.
  for (let i = 0; i < 5; i++) {
    state.inventory.push({
      id: `g${i}`,
      color: 'GREEN',
      shape: 'SPHERE',
      acquisitionPrice: 0,
    });
  }
  const after = resaleValue(
    { id: 'a', color: 'GREEN', shape: 'CUBE', acquisitionPrice: 0 },
    state
  );
  assert.ok(after < base, 'saturation of color must reduce value of all color items');
});

test('attributeCounts tallies color and shape independently', (t) => {
  const state = makeState();
  state.inventory = [
    { id: '1', color: 'GREEN', shape: 'CUBE', acquisitionPrice: 0 },
    { id: '2', color: 'GREEN', shape: 'SPHERE', acquisitionPrice: 0 },
    { id: '3', color: 'BLUE', shape: 'CUBE', acquisitionPrice: 0 },
  ];
  const counts = attributeCounts(state);
  assert.equal(counts['color:GREEN'], 2);
  assert.equal(counts['color:BLUE'], 1);
  assert.equal(counts['shape:CUBE'], 2);
  assert.equal(counts['shape:SPHERE'], 1);
});

test('reduceDemandForSale lowers demand for both attributes', (t) => {
  const state = makeState();
  state.market.demand['color:GREEN'] = 70;
  state.market.demand['shape:CUBE'] = 70;
  reduceDemandForSale(state, 'GREEN', 'CUBE');
  assert.equal(state.market.demand['color:GREEN'], 60);
  assert.equal(state.market.demand['shape:CUBE'], 60);
});

test('demand clamps at 0 after sale reduction', (t) => {
  const state = makeState();
  state.market.demand['color:GREEN'] = 5;
  state.market.demand['shape:CUBE'] = 5;
  reduceDemandForSale(state, 'GREEN', 'CUBE');
  assert.equal(state.market.demand['color:GREEN'], 0);
  assert.equal(state.market.demand['shape:CUBE'], 0);
});

test('evolveDemand recovers toward neutral and stays in bounds', (t) => {
  const state = makeState();
  // Force extreme demand.
  for (const key of Object.keys(state.market.demand)) {
    state.market.demand[key] = 0;
  }
  const rng = { nextInt: () => TUNING.DEMAND_FLUCTUATION }; // neutral fluctuation
  evolveDemand(state, rng);
  for (const key of Object.keys(state.market.demand)) {
    assert.equal(state.market.demand[key], 2, 'demand should recover by RECOVERY_RATE toward neutral');
  }
});

test('evolveDemand clamps at 0 and 100', (t) => {
  const state = makeState();
  const rng = { nextInt: () => 100 }; // max upward fluctuation
  for (const key of Object.keys(state.market.demand)) {
    state.market.demand[key] = 100;
  }
  evolveDemand(state, rng);
  for (const key of Object.keys(state.market.demand)) {
    assert.equal(state.market.demand[key], 100, 'demand should clamp at 100');
  }
});
