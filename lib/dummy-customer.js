// Deterministic dummy customer implementation.
// TESTING FIXTURE ONLY. Real gameplay must always use an LLM. This dummy
// must NOT be exposed as a player-facing production option.
//
// Behavior: accepts offers at or above 80% of asking, counteroffers at
// 90% of asking otherwise, walks away with low probability.
// Fully deterministic given a seed.

import { createRNG } from './rng.js';
import { ACTIONS } from './negotiation.js';

const DEFAULT_ASKING = 30;
const FALLBACK_SEED = 0x9e3779b9;

export function createDummyCustomer(seed = 0) {
  const rng = createRNG(seed === 0 ? FALLBACK_SEED : seed);
  return {
    seed,
    // Produce a structured customer response given the shop state and
    // negotiation. Returns { message, action, offer }.
    respond(context, gameState, negotiation) {
      const asking = (negotiation && negotiation.askingPrice) || DEFAULT_ASKING;

      // Walk away with ~10% chance if the player's last offer was low.
      const playerOffer = negotiation && negotiation.playerOffer;
      const walkAwayChance =
        playerOffer !== null && playerOffer < asking * 0.5 ? 0.4 : 0.1;

      if (rng.nextFloat() < walkAwayChance) {
        return {
          message: "I've changed my mind. Goodbye.",
          action: ACTIONS.WALK_AWAY,
          offer: null,
        };
      }

      const cash = gameState && gameState.cash;

      // Accept if the offer meets or exceeds 80% of asking and is affordable.
      if (
        playerOffer !== null &&
        playerOffer >= asking * 0.8 &&
        cash !== undefined &&
        cash >= playerOffer
      ) {
        return {
          message: "That works for me. We have a deal.",
          action: ACTIONS.ACCEPT,
          offer: playerOffer,
        };
      }

      // Otherwise counteroffer at 90% of asking, never below 1.
      const counter = Math.max(1, Math.round(asking * 0.9));
      return {
        message: `I can do ${counter}.`,
        action: ACTIONS.COUNTEROFFER,
        offer: counter,
      };
    },
  };
}

export const IS_DUMMY = true;
