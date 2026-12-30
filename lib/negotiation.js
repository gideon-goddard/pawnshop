import { sellToShop } from './transactions.js';
import { endVisit } from './customers.js';

export const ACTIONS = {
  COUNTEROFFER: 'counteroffer',
  ACCEPT: 'accept',
  REJECT: 'reject',
  WALK_AWAY: 'walk_away',
};

// Start a negotiation where a customer offers to sell an item to the shop.
// The customer proposes an asking price; the engine owns all state changes.
// When called with no arguments, uses the current customer's offering item
// and asking price.
export function startNegotiation(state, { customerId, item, askingPrice } = {}) {
  if (state.negotiation) {
    throw new Error('A negotiation is already in progress');
  }
  if (!customerId) {
    if (!state.currentCustomer) throw new Error('No customer present');
    customerId = state.currentCustomer.id;
  }
  if (!item) {
    item = state.currentCustomer?.offeringItem;
  }
  if (askingPrice === undefined) {
    askingPrice = state.currentCustomer?.askingPrice;
  }
  if (!item || !item.color || !item.shape) {
    throw new Error('Item must have color and shape');
  }
  if (typeof askingPrice !== 'number' || !Number.isFinite(askingPrice) || askingPrice <= 0) {
    throw new Error('Asking price must be a positive number');
  }

  state.negotiation = {
    customerId,
    item: {
      id: item.id,
      color: item.color,
      shape: item.shape,
    },
    askingPrice,
    currentOffer: askingPrice, // customer's current offer to the shop
    playerOffer: null,         // player's last counteroffer to the customer
    turn: 'player',            // player responds first
    status: 'open',
    startedAt: { tick: state.ticks, day: state.day },
  };
  return state.negotiation;
}

// Validate a proposed structured action before applying.
// The LLM proposes actions; the engine validates them against authoritative state.
export function validateAction(state, { action, offer }) {
  const errors = [];
  const negotiation = state.negotiation;

  if (!negotiation || negotiation.status !== 'open') {
    errors.push('No open negotiation');
    return errors;
  }

  switch (action) {
    case ACTIONS.ACCEPT:
      if (typeof offer !== 'number' || !Number.isFinite(offer) || offer <= 0) {
        errors.push('Accept requires a positive offer');
      }
      if (typeof state.cash !== 'number' || state.cash < offer) {
        errors.push(`Insufficient cash: have $${state.cash ?? 0}, need $${offer}`);
      }
      // Accept must match the customer's current asking price exactly.
      if (offer !== negotiation.currentOffer) {
        errors.push(
          `Offer $${offer} does not match current asking $${negotiation.currentOffer}`
        );
      }
      break;

    case ACTIONS.COUNTEROFFER:
      if (typeof offer !== 'number' || !Number.isFinite(offer) || offer <= 0) {
        errors.push('Counteroffer requires a positive offer');
      }
      break;

    case ACTIONS.REJECT:
    case ACTIONS.WALK_AWAY:
      // No offer needed.
      break;

    default:
      errors.push(`Unknown action: ${action}`);
  }

  return errors;
}

// Apply a validated customer action to the negotiation state.
// Returns the updated negotiation object.
export function applyAction(state, { action, offer }) {
  const errors = validateAction(state, { action, offer });
  if (errors.length) {
    throw new Error(errors.join('; '));
  }

  const negotiation = state.negotiation;

  switch (action) {
    case ACTIONS.ACCEPT: {
      const acquired = sellToShop(state, {
        item: negotiation.item,
        price: offer,
        customerId: negotiation.customerId,
      });
      negotiation.status = 'accepted';
      negotiation.finalPrice = offer;
      negotiation.acquiredItemId = acquired.id;
      return { negotiation, acquired };
    }
    case ACTIONS.COUNTEROFFER: {
      if (negotiation.turn === 'player') {
        negotiation.playerOffer = offer;
      } else {
        // A customer never counteroffers above their own asking price.
        offer = Math.min(offer, negotiation.askingPrice);
      }
      negotiation.currentOffer = offer;
      negotiation.turn = negotiation.turn === 'player' ? 'customer' : 'player';
      return { negotiation };
    }
    case ACTIONS.REJECT: {
      negotiation.status = 'rejected';
      return { negotiation };
    }
    case ACTIONS.WALK_AWAY: {
      negotiation.status = 'walked_away';
      endVisit(state);
      return { negotiation };
    }
    default:
      throw new Error(`Unknown action: ${action}`);
  }
}

// End the current negotiation without applying state changes beyond what
// applyAction already did. Call when a customer leaves mid-negotiation.
export function abandonNegotiation(state) {
  if (!state.negotiation) return null;
  const negotiation = state.negotiation;
  negotiation.status = 'abandoned';
  state.negotiation = null;
  return negotiation;
}
