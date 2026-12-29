// Centralized tuning parameters. These are the "open tuning decisions" from
// README §13 — deliberately not finalized, kept in one place, and documented
// with their initial defaults. Do not scatter magic numbers elsewhere.

export const TUNING = {
  // Starting cash for a new game.
  STARTING_CASH: 100,

  // Fixed daily rent, deducted when the shop closes. Does not escalate.
  DAILY_RENT: 10,

  // Finite daily interaction allowance (ticks). Player messages and customer
  // responses each consume one tick.
  DAILY_INTERACTION_ALLOWANCE: 30,

  // Base value ranges per attribute (inclusive min, exclusive max).
  // Exact ranges are tuning decisions.
  COLOR_BASE_VALUE: {
    GREEN: { min: 5, max: 15 },
    BLUE: { min: 10, max: 25 },
    RED: { min: 20, max: 40 },
  },
  SHAPE_BASE_VALUE: {
    CUBE: { min: 5, max: 15 },
    SPHERE: { min: 10, max: 20 },
    PYRAMID: { min: 15, max: 30 },
  },

  // Initial demand range (0–100 scale) for each attribute at new game.
  INITIAL_DEMAND_MIN: 30,
  INITIAL_DEMAND_MAX: 70,

  // Resale value formula coefficients (tuning decisions).
  // resale = colorBase + shapeBase + demandAdjustment - saturationPenalty
  DEMAND_VALUE_COEFFICIENT: 0.5,   // per demand point (0–100)
  SATURATION_PENALTY_PER_ITEM: 1.5, // per item beyond threshold
  SATURATION_THRESHOLD: 3,          // items of an attribute before penalty

  // Demand changes.
  DEMAND_RECOVERY_RATE: 2,          // demand points recovered per tick (toward 50)
  DEMAND_FLUCTUATION: 5,            // max random demand swing per tick
  DEMAND_SALE_REDUCTION: 10,        // demand points reduced when attribute sells

  // Liquidation probability base (0–1). Modified by demand/saturation at runtime.
  LIQUIDATION_BASE_PROBABILITY: 0.25,
};
