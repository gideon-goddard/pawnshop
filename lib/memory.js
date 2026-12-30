// Customer memory system (README §6).
//
// Three layers:
//  1. Factual event log — append-only, authoritative (stored on game state).
//  2. Customer memories — what a customer remembers/plausibly knows; may be
//     incomplete or inaccurate.
//  3. Customer beliefs — what a customer infers about the player, with
//     confidence and supporting evidence references.
//
// Context construction returns a bounded slice for the LLM — never the whole
// save file or unbounded event log.

// Retrieve event log entries relevant to a specific customer, bounded by a
// max count, newest first.
export function getCustomerEvents(state, customerId, maxEvents = 20) {
  if (!state.eventLog) return [];
  return state.eventLog
    .filter(
      (e) =>
        e.type === 'game_start' ||
        (e.customerId && e.customerId === customerId) ||
        e.type === 'player_action'
    )
    .slice(-maxEvents)
    .reverse();
}

// Add a memory to a customer's memory layer. Memories may be incomplete,
// inaccurate, or decay over time.
export function addMemory(customer, memory) {
  if (!customer.memories) customer.memories = [];
  customer.memories.push({
    ...memory,
    createdAt: memory.createdAt || { tick: 0, day: 0 },
    confidence: memory.confidence ?? 1.0,
    accessible: memory.accessible !== false,
  });
  return customer.memories;
}

// Retrieve a customer's accessible memories, newest first, bounded.
export function getMemories(customer, maxMemories = 15) {
  if (!customer.memories) return [];
  return customer.memories
    .filter((m) => m.accessible !== false)
    .sort((a, b) => {
      const dayDiff = (b.createdAt?.day || 0) - (a.createdAt?.day || 0);
      if (dayDiff !== 0) return dayDiff;
      return (b.createdAt?.tick || 0) - (a.createdAt?.tick || 0);
    })
    .slice(0, maxMemories);
}

// Add a belief about the player. Beliefs may be wrong; they carry confidence
// and supporting evidence references.
export function addBelief(customer, belief) {
  if (!customer.beliefs) customer.beliefs = [];
  customer.beliefs.push({
    ...belief,
    confidence: belief.confidence ?? 0.5,
    evidence: belief.evidence ?? [],
  });
  return customer.beliefs;
}

// Retrieve a customer's beliefs, bounded.
export function getBeliefs(customer, maxBeliefs = 10) {
  if (!customer.beliefs) return [];
  return customer.beliefs.slice(0, maxBeliefs);
}

// Build a bounded context for the LLM containing only what this customer
// should know for the current visit.
export function buildCustomerContext(state, customer) {
  const relevantEvents = getCustomerEvents(state, customer.id, 10);
  const memories = getMemories(customer, 10);
  const beliefs = getBeliefs(customer, 8);

  // Shop facts filtered by what this customer knows — placeholder: customers
  // know aggregate inventory counts and demand, not hidden parameters.
  const shopFacts = {
    cash: state.cash,
    day: state.day,
    ticksRemaining: Math.max(0, state.dailyAllowance - state.allowanceUsed),
    closed: state.closed,
  };

  // Summarize past visits so the customer can recognize returning players.
  const visitHistory = {
    visits: customer.visits || 0,
    lastVisitDay: customer.lastVisitDay || 0,
    history: (customer.history || []).slice(-5),
  };

  return {
    customer: {
      id: customer.id,
      name: customer.name,
      personality: customer.personality,
      visits: customer.visits,
      circumstances: customer.circumstances,
      visitHistory,
    },
    negotiation: state.negotiation ? {
      item: state.negotiation.item,
      askingPrice: state.negotiation.askingPrice,
      currentOffer: state.negotiation.currentOffer,
      playerOffer: state.negotiation.playerOffer,
      turn: state.negotiation.turn,
      status: state.negotiation.status,
    } : null,
    shop: shopFacts,
    recentEvents: relevantEvents,
    memories,
    beliefs,
  };
}
