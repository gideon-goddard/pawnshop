import { CUSTOMER_ROSTER, logEvent } from './game.js';
import { resaleValue } from './economy.js';

const COLORS = ['GREEN', 'BLUE', 'RED'];
const SHAPES = ['CUBE', 'SPHERE', 'PYRAMID'];

// Weighted random customer selection. Returns a customer profile or null.
export function selectCustomer(rng, day, roster = CUSTOMER_ROSTER) {
  const list = Array.isArray(roster) && roster.length ? roster : CUSTOMER_ROSTER;
  const totalWeight = list.reduce((sum, c) => sum + (c.weight ?? 1), 0);
  let roll = rng.nextInt(totalWeight);
  for (const c of list) {
    const w = c.weight ?? 1;
    if (roll < w) return c;
    roll -= w;
  }
  return list[list.length - 1];
}

// Visit-specific circumstances. Generated per visit, coherent during the
// visit, but can change between visits. These inform the customer's behavior
// but are never authoritative game state themselves.
export function generateVisitCircumstances(customer, rng, day, tick = 0) {
  const urgency = rng.nextInt(101);        // 0-100, higher = more urgent to sell
  const patience = rng.nextInt(101);       // 0-100, higher = more patient
  const motivation = rng.nextInt(101);     // 0-100, higher = more motivated
  const reservationPriceFactor = 0.7 + rng.nextFloat() * 0.6; // 0.7-1.3
  const financialPressure = rng.nextInt(101);
  const concealsMotivation = rng.nextFloat() < 0.5;

  return {
    urgency,
    patience,
    motivation,
    reservationPriceFactor,
    financialPressure,
    concealsMotivation,
    generatedAt: { tick, day },
  };
}

// Assign a customer to the current negotiation. Picks a customer if none
// given, using weighted selection and the state's RNG.
// The customer arrives with an item to sell at an asking price.
export function assignCustomer(state, customerId, rng) {
  if (state.currentCustomer) {
    throw new Error('A customer is already present');
  }

  let customer;
  if (customerId) {
    customer = state.customers.find((c) => c.id === customerId);
    if (!customer) throw new Error(`Unknown customer: ${customerId}`);
  } else {
    customer = selectCustomer(rng, state.day, state.customers);
  }

  const circumstances = generateVisitCircumstances(customer, rng, state.day, state.ticks);
  const visits = (customer.visits || 0) + 1;

  // The customer arrives with an item to sell. Its market value is engine
  // computed; the customer's asking price is their own business.
  const offeringItem = {
    id: `offer-${state.ticks}-${customer.id}`,
    color: COLORS[rng.nextInt(3)],
    shape: SHAPES[rng.nextInt(3)],
  };
  const marketValue = resaleValue(offeringItem, state);
  const askingPrice = Math.max(
    1,
    Math.round(marketValue * (0.8 + rng.nextFloat() * 0.6))
  );

  state.currentCustomer = {
    ...customer,
    visits,
    lastVisitDay: state.day,
    circumstances,
    offeringItem,
    askingPrice,
    arrivedAt: { tick: state.ticks, day: state.day },
  };

  // Persist updated visit count on the roster entry and record the visit.
  const rosterEntry = state.customers.find((c) => c.id === customer.id);
  if (rosterEntry) {
    rosterEntry.visits = visits;
    rosterEntry.lastVisitDay = state.day;
    rosterEntry.history = rosterEntry.history || [];
    rosterEntry.history.push({
      type: 'visit',
      day: state.day,
      tick: state.ticks,
      item: { ...offeringItem },
      askingPrice,
    });
  }

  logEvent(state, 'customer_visit', {
    customerId: customer.id,
    item: { ...offeringItem },
    askingPrice,
  });

  return state.currentCustomer;
}

// End the current customer's visit without a transaction.
export function endVisit(state) {
  if (!state.currentCustomer) return null;
  const customer = state.currentCustomer;
  const rosterEntry = state.customers.find((c) => c.id === customer.id);
  if (rosterEntry) {
    rosterEntry.history = rosterEntry.history || [];
    rosterEntry.history.push({
      type: 'departure',
      day: state.day,
      tick: state.ticks,
      negotiation: state.negotiation ? state.negotiation.status : null,
    });
  }
  state.currentCustomer = null;
  state.negotiation = null;
  return customer;
}

// Kick the current customer out immediately.
export function kickOut(state) {
  const customer = endVisit(state);
  if (customer) {
    logEvent(state, 'customer_kicked', { customerId: customer.id });
  }
  return customer;
}
