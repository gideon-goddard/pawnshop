// Deterministic dummy customer implementation.
// TESTING FIXTURE ONLY. Real gameplay must always use an LLM. This dummy
// must NOT be exposed as a player-facing production option.
//.
// Personality-driven behavior:
//   desperate regular: low patience, accepts low offers or walks away
//   collector: high standards, holds out for better prices
//   businessman: sharp negotiator, aggressive counteroffers
//   strange local: unpredictable, variable behavior

import { createRNG } from './rng.js';
import { ACTIONS } from './negotiation.js';

const DEFAULT_ASKING = 30;
const FALLBACK_SEED = 0x9e3779b9;

// Personality configurations — each defines acceptance threshold,
// counteroffer strategy, and default messaging.
const PERSONALITY = {
  desperate_regular: {
    acceptanceThreshold: 0.5,   // accepts at or above 50% of asking
    counterofferRatio: 0.7,     // counters at 70% of asking
    walkAwayChanceLow: 0.5,     // higher walk-away when offer is low
    walkAwayChanceHigh: 0.1,    // lower walk-away when offer is high
    messages: {
      accept: "That works for me. We have a deal.",
      counteroffer: "I can do {counter}.",
      walk_away: "I've changed my mind. Goodbye.",
    },
  },
  collector: {
    acceptanceThreshold: 0.8,   // accepts at or above 80% of asking
    counterofferRatio: 1.0,     // counters near asking price
    walkAwayChanceLow: 0.2,
    walkAwayChanceHigh: 0.05,
    messages: {
      accept: "That's fair. I'll take it.",
      counteroffer: "I was hoping for around {counter}.",
      walk_away: "This isn't quite what I'm looking for.",
    },
  },
  businessman: {
    acceptanceThreshold: 0.6,   // accepts at or above 60% of asking
    counterofferRatio: 0.6,     // counters at 60% of asking
    walkAwayChanceLow: 0.3,
    walkAwayChanceHigh: 0.15,
    messages: {
      accept: "Deal.",
      counteroffer: "How about {counter}?",
      walk_away: "Not interested. Next.",
    },
  },
  strange_local: {
    acceptanceThreshold: 0.7,   // variable: 0.6-0.8 depending on RNG
    counterofferRatio: 0.8,     // counters at 80% of asking
    walkAwayChanceLow: 0.3,
    walkAwayChanceHigh: 0.1,
    messages: {
      accept: "Works for me.",
      counteroffer: "I can do {counter}.",
      walk_away: "Maybe another time.",
    },
  },
};

// Return the personality config for a given customer personality string.
function personalityConfig(personality) {
  const lower = personality ? personality.toLowerCase().replace(/\s+/g, '_') : 'strange_local';
  return PERSONALITY[lower] || PERSONALITY.strange_local;
}

export function createDummyCustomer(seed = 0) {
  const rng = createRNG(seed === 0 ? FALLBACK_SEED : seed);
  return {
    seed,
    // Produce a structured customer response given the shop state and
    // negotiation. Returns { message, action, offer }.
    respond(context, gameState, negotiation) {
      const asking = (negotiation && negotiation.askingPrice) || DEFAULT_ASKING;

      // Determine personality from context or use default.
      const customerPersonality =
        context && context.customerPersonality
          ? context.customerPersonality
          : 'strange_local';
  const cfg = personalityConfig(customerPersonality);

      // Walk away chance modulated by how low the offer is relative to asking.
      const playerOffer = negotiation && negotiation.playerOffer;
      const isLowOffer = playerOffer !== null && playerOffer < asking * 0.5;
      const walkAwayChance =
        isLowOffer
          ? cfg.walkAwayChanceLow
          : cfg.walkAwayChanceHigh;

      if (rng.nextFloat() < walkAwayChance) {
        return {
          message: cfg.messages.walk_away,
          action: ACTIONS.WALK_AWAY,
          offer: null,
        };
      }

      // Accept if the offer meets or exceeds the personality's threshold
      // and is affordable.
      const cash = gameState && gameState.cash;
      const minAccept = asking * cfg.acceptanceThreshold;
      if (
        playerOffer !== null &&
        playerOffer >= minAccept &&
        cash !== undefined &&
        cash >= playerOffer
      ) {
        return {
          message: cfg.messages.accept,
          action: ACTIONS.ACCEPT,
          offer: playerOffer,
        };
      }

      // Otherwise counteroffer at the personality's ratio of asking.
      const counter = Math.max(1, Math.round(asking * cfg.counterofferRatio));
      return {
        message: cfg.messages.counteroffer.replace('{counter}', counter),
        action: ACTIONS.COUNTEROFFER,
        offer: counter,
      };
    },
  };
}

export const IS_DUMMY = true;
