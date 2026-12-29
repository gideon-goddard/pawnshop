import { nextItemId, logEvent } from './game.js';

// Add an item to the shop's inventory. Records acquisition price and origin.
// Returns the new item record with a unique ID.
export function addItem(state, { color, shape, acquisitionPrice, origin }) {
  if (typeof acquisitionPrice !== 'number' || !Number.isFinite(acquisitionPrice)) {
    throw new Error('acquisitionPrice must be a finite number');
  }
  const item = {
    id: nextItemId(state),
    color,
    shape,
    acquisitionPrice,
    origin: origin || 'purchase',
    acquiredAt: { tick: state.ticks, day: state.day },
  };
  state.inventory.push(item);
  logEvent(state, 'item_acquired', {
    itemId: item.id,
    color: item.color,
    shape: item.shape,
    acquisitionPrice: item.acquisitionPrice,
    origin: item.origin,
  });
  return item;
}

// Remove an item from inventory by id. Returns the removed item or undefined.
export function removeItem(state, itemId) {
  const index = state.inventory.findIndex((i) => i.id === itemId);
  if (index === -1) return undefined;
  const [removed] = state.inventory.splice(index, 1);
  return removed;
}

// Get an item by id.
export function getItem(state, itemId) {
  return state.inventory.find((i) => i.id === itemId) ?? null;
}

// Aggregate color/shape counts derived from individual inventory records.
// These are NOT stored independently.
export function inventorySummary(state) {
  const colors = { GREEN: 0, BLUE: 0, RED: 0 };
  const shapes = { CUBE: 0, SPHERE: 0, PYRAMID: 0 };
  for (const item of state.inventory) {
    colors[item.color] = (colors[item.color] ?? 0) + 1;
    shapes[item.shape] = (shapes[item.shape] ?? 0) + 1;
  }
  return { colors, shapes, total: state.inventory.length };
}
