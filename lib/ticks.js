import { shopSellsItem } from './transactions.js';
import { attributeCounts, evolveDemand } from './economy.js';
import { allAttributeRefs } from './attributes.js';
import { TUNING } from './tuning.js';
import { resaleValue } from './economy.js';

// Advance one tick: consume an interaction allowance and trigger one
// independent liquidation opportunity (zero or one item sold).
// Returns a report describing what happened.
export function advanceTick(state, rng) {
  if (state.closed || state.bankrupt) {
    return { tick: state.ticks, liquidation: null };
  }

  state.ticks += 1;
  state.allowanceUsed += 1;

  evolveDemand(state, rng);
  const liquidation = liquidationOpportunity(state, rng);

  state.rngState = rng.getState();
  return { tick: state.ticks, liquidation };
}

// One independent liquidation opportunity: sells at most one item.
// Probability of sale depends on demand and inventory saturation; sale price
// uses current market conditions.
export function liquidationOpportunity(state, rng) {
  if (state.inventory.length === 0) {
    return { sold: false, reason: 'no inventory' };
  }

  const prob = liquidationProbability(state);
  if (rng.nextFloat() >= prob) {
    return { sold: false, reason: 'no sale' };
  }

  // Pick the item with the best sale prospects (highest resale value).
  const best = state.inventory
    .map((item) => ({ item, value: resaleValue(item, state) }))
    .sort((a, b) => b.value - a.value)[0];

  const price = Math.max(1, Math.round(best.value));
  const result = shopSellsItem(state, {
    itemId: best.item.id,
    price,
    buyer: 'market',
  });
  return { sold: true, item: result.item, price };
}

// Probability that a liquidation opportunity results in a sale.
// Base probability adjusted by average demand (higher demand = more likely)
// and saturation (more saturated = less likely).
export function liquidationProbability(state) {
  const params = state.economyParameters || TUNING;
  const counts = attributeCounts(state);
  let demandSum = 0;
  for (const ref of allAttributeRefs()) {
    demandSum += state.market.demand[`${ref.kind}:${ref.id}`] ?? 50;
  }
  const avgDemand = demandSum / allAttributeRefs().length; // 0–100

  let saturationPenalty = 0;
  for (const ref of allAttributeRefs()) {
    const excess = Math.max(
      0,
      counts[`${ref.kind}:${ref.id}`] - params.SATURATION_THRESHOLD
    );
    saturationPenalty += excess;
  }

  // Base + demand influence (-0.15..+0.15) - saturation influence.
  const prob =
    params.LIQUIDATION_BASE_PROBABILITY +
    (avgDemand - 50) * 0.003 -
    saturationPenalty * 0.05;
  return Math.max(0, Math.min(1, prob));
}

// Close the shop: deduct rent. If the player can't pay, the game ends.
export function closeShop(state) {
  if (state.closed) {
    return { closed: true, rent: 0, bankrupt: state.bankrupt };
  }

  state.closed = true;
  const rent = state.rent;
  state.cash -= rent;

  let bankrupt = false;
  if (state.cash < 0) {
    state.bankrupt = true;
    bankrupt = true;
  }

  return { closed: true, rent, bankrupt };
}

// Reopen for a new day: reset allowance and closed flag.
// Called when the player starts a new day after closing.
export function newDay(state) {
  state.day += 1;
  state.ticks = 0;
  state.allowanceUsed = 0;
  state.closed = false;
  state.currentCustomer = null;
  state.negotiation = null;
  state.pendingConfirm = null;
}
