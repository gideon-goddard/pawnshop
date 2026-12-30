import { TUNING } from './tuning.js';
import { allAttributeRefs } from './attributes.js';

const NEUTRAL_DEMAND = 50;

// Count of inventory items carrying each attribute key ('color:GREEN', etc.).
export function attributeCounts(state) {
  const counts = {};
  for (const ref of allAttributeRefs()) {
    counts[`${ref.kind}:${ref.id}`] = 0;
  }
  for (const item of state.inventory) {
    counts[`color:${item.color}`] += 1;
    counts[`shape:${item.shape}`] += 1;
  }
  return counts;
}

// Saturation penalty for one item: excess items beyond the threshold for each
// of its attributes. Affects every unsold item sharing the attribute.
export function saturationPenalty(state, item) {
  const params = state.economyParameters || TUNING;
  const counts = attributeCounts(state);
  let penalty = 0;
  for (const key of [`color:${item.color}`, `shape:${item.shape}`]) {
    const excess = Math.max(0, counts[key] - params.SATURATION_THRESHOLD);
    penalty += excess * params.SATURATION_PENALTY_PER_ITEM;
  }
  return penalty;
}

// Demand adjustment to value: positive when demand is above neutral (50),
// negative below. Averaged across the item's two attributes.
export function demandAdjustment(state, item) {
  const params = state.economyParameters || TUNING;
  const colorDemand = state.market.demand[`color:${item.color}`] ?? NEUTRAL_DEMAND;
  const shapeDemand = state.market.demand[`shape:${item.shape}`] ?? NEUTRAL_DEMAND;
  const avgDemand = (colorDemand + shapeDemand) / 2;
  return (avgDemand - NEUTRAL_DEMAND) * params.DEMAND_VALUE_COEFFICIENT;
}

// Resale value of an item under current market conditions. Purchase price is
// deliberately NOT a factor — only base values, demand, and saturation.
export function resaleValue(item, state) {
  const colorBase = state.market.baseValues[`color:${item.color}`] ?? 0;
  const shapeBase = state.market.baseValues[`shape:${item.shape}`] ?? 0;
  const value =
    colorBase +
    shapeBase +
    demandAdjustment(state, item) -
    saturationPenalty(state, item);
  return Math.max(0, value);
}

// Reduce demand for both attributes of a sold/liquidated item.
export function reduceDemandForSale(state, color, shape) {
  const params = state.economyParameters || TUNING;
  for (const key of [`color:${color}`, `shape:${shape}`]) {
    state.market.demand[key] = Math.max(
      0,
      Math.min(100, (state.market.demand[key] ?? NEUTRAL_DEMAND) - params.DEMAND_SALE_REDUCTION)
    );
  }
}

// Per-tick demand evolution: gradual recovery toward neutral plus random
// fluctuation. Called once per tick.
export function evolveDemand(state, rng) {
  const params = state.economyParameters || TUNING;
  for (const ref of allAttributeRefs()) {
    const key = `${ref.kind}:${ref.id}`;
    let demand = state.market.demand[key] ?? NEUTRAL_DEMAND;
    // Recover toward neutral demand.
    if (demand < NEUTRAL_DEMAND) demand += params.DEMAND_RECOVERY_RATE;
    else if (demand > NEUTRAL_DEMAND) demand -= params.DEMAND_RECOVERY_RATE;
    // Random fluctuation.
    demand += rng.nextInt(
      2 * params.DEMAND_FLUCTUATION + 1
    ) - params.DEMAND_FLUCTUATION;
    state.market.demand[key] = Math.max(0, Math.min(100, Math.round(demand)));
  }
}

// Demand key helper for callers.
export function demandKey(kind, id) {
  return `${kind}:${id}`;
}
