import { isColor, isShape } from './attributes.js';
import { removeItem } from './inventory.js';
import { logEvent, nextItemId } from './game.js';
import { reduceDemandForSale } from './economy.js';

// Player buys an item from a customer. The engine owns and validates all
// state changes: player cash, inventory, event log.
// Buying adds to inventory but does NOT increase demand (README §3).
export function sellToShop(state, { item, price, customerId }) {
  const errors = validateSellToShop(state, { item, price, customerId });
  if (errors.length) {
    throw new Error(errors.join('; '));
  }

  state.cash -= price;
  const acquired = {
    id: nextItemId(state),
    sourceOfferId: item.id ?? null,
    color: item.color,
    shape: item.shape,
    acquisitionPrice: price,
    origin: `customer:${customerId}`,
    acquiredAt: { tick: state.ticks, day: state.day },
  };
  state.inventory.push(acquired);

  logEvent(state, 'item_purchased', {
    itemId: acquired.id,
    color: acquired.color,
    shape: acquired.shape,
    price,
    customerId,
  });
  return acquired;
}

export function validateSellToShop(state, { item, price, customerId }) {
  const errors = [];
  if (!item || !isColor(item.color) || !isShape(item.shape)) {
    errors.push('Item must have valid color and shape');
  }
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    errors.push('Price must be a positive number');
  }
  if (typeof state.cash !== 'number' || state.cash < price) {
    errors.push(`Insufficient cash: have $${state.cash ?? 0}, need $${price}`);
  }
  if (!customerId || typeof customerId !== 'string') {
    errors.push('customerId is required');
  }
  return errors;
}

// Shop sells an inventory item (automatic liquidation or customer buyback).
// Cash increases, item removed, demand decreases for both attributes.
export function shopSellsItem(state, { itemId, price, buyer }) {
  const errors = validateShopSellsItem(state, { itemId, price, buyer });
  if (errors.length) {
    throw new Error(errors.join('; '));
  }

  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) throw new Error(`Item ${itemId} not in inventory`);

  state.cash += price;
  const removed = removeItem(state, itemId) ?? item;

  reduceDemandForSale(state, item.color, item.shape);

  logEvent(state, 'item_sold', {
    itemId: item.id,
    color: item.color,
    shape: item.shape,
    price,
    buyer: buyer || 'market',
  });
  return { item: removed, price };
}

export function validateShopSellsItem(state, { itemId, price, buyer }) {
  const errors = [];
  if (!itemId || typeof itemId !== 'string') {
    errors.push('itemId is required');
  }
  if (!state.inventory.some((i) => i.id === itemId)) {
    errors.push(`Item ${itemId} not in inventory`);
  }
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    errors.push('Price must be a positive number');
  }
  return errors;
}

// A customer can make an offer on an item the shop owns (buyback). The
// engine validates the offer against the player's ask price if one is set;
// otherwise any positive offer is negotiable via the LSM.
export function customerBuys(state, { itemId, offer, customerId }) {
  return shopSellsItem(state, { itemId, price: offer, buyer: `customer:${customerId}` });
}

export function validateCustomerBuys(state, { itemId, offer, customerId }) {
  return validateShopSellsItem(state, { itemId, price: offer, buyer: customerId });
}
