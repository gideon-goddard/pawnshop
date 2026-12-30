import { TUNING } from './tuning.js';
import { allAttributeRefs, isColor, isShape } from './attributes.js';
import { createRNG, randomSeed } from './rng.js';

export const SCHEMA_VERSION = 1;
// Safe model configuration defaults (no secrets). The API key is server-side
// only and is never stored in save files.
const DEFAULT_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const DEFAULT_ENDPOINT = 'https://integrate.api.nvidia.com/v1';

// Default persistent customer roster with appearance weights.
// Exact roster and weights are tuning decisions (README §13).
export const CUSTOMER_ROSTER = [
  { id: 'marlo', name: 'Marlo', weight: 25, personality: 'desperate regular' },
  { id: 'jen', name: 'Jen', weight: 20, personality: 'collector' },
  { id: 'devon', name: 'Devon', weight: 15, personality: 'businessman' },
  { id: 'tessa', name: 'Tessa', weight: 12, personality: 'strange local' },
  { id: 'ramon', name: 'Ramon', weight: 10, personality: 'desperate regular' },
  { id: 'sasha', name: 'Sasha', weight: 8, personality: 'collector' },
  { id: 'miles', name: 'Miles', weight: 5, personality: 'businessman' },
  { id: 'lorna', name: 'Lorna', weight: 3, personality: 'strange local' },
  { id: 'olaf', name: 'Olaf', weight: 2, personality: 'collector' },
];

function defaultDemand(rng) {
  const demand = {};
  for (const ref of allAttributeRefs()) {
    demand[`${ref.kind}:${ref.id}`] =
      TUNING.INITIAL_DEMAND_MIN +
      rng.nextInt(TUNING.INITIAL_DEMAND_MAX - TUNING.INITIAL_DEMAND_MIN);
  }
  return demand;
}

function defaultBaseValues(rng) {
  const baseValues = {};
  for (const id of ['GREEN', 'BLUE', 'RED']) {
    const { min, max } = TUNING.COLOR_BASE_VALUE[id];
    baseValues[`color:${id}`] = min + rng.nextInt(max - min);
  }
  for (const id of ['CUBE', 'SPHERE', 'PYRAMID']) {
    const { min, max } = TUNING.SHAPE_BASE_VALUE[id];
    baseValues[`shape:${id}`] = min + rng.nextInt(max - min);
  }
  return baseValues;
}

export function nextItemId(state) {
  state.nextItemSequence = (state.nextItemSequence || 0) + 1;
  return `item-${state.nextItemSequence}`;
}

export function logEvent(state, type, payload = {}) {
  state.eventLog.push({
    tick: state.ticks,
    day: state.day,
    type,
    ...payload,
  });
}

export function newGame(seed) {
  const rng = createRNG(seed !== undefined ? seed : randomSeed());

  const market = {
    baseValues: defaultBaseValues(rng),
    demand: defaultDemand(rng),
  };

  const state = {
    schemaVersion: SCHEMA_VERSION,
    createdAt: Date.now(),
    seed: rng.getState(),
    rngState: rng.getState(),
    cash: TUNING.STARTING_CASH,
    day: 1,
    ticks: 0,
    allowanceUsed: 0,
    rent: TUNING.DAILY_RENT,
    dailyAllowance: TUNING.DAILY_INTERACTION_ALLOWANCE,
    closed: false,
    bankrupt: false,
    market,
    economyParameters: { ...TUNING },
    inventory: [],
    customers: CUSTOMER_ROSTER.map((c) => ({
      ...c,
      visits: 0,
      lastVisitDay: 0,
      history: [],
      memories: [],
      beliefs: [],
      privateInventory: [],
      financialSituation: 'average',
    })),
    currentCustomer: null,
    negotiation: null,
    // Pending confirmations for destructive actions (kick out, accept offer).
    pendingConfirm: null,
    modelConfig: {
      model: process.env.NIM_MODEL || DEFAULT_MODEL,
      endpoint: process.env.NIM_ENDPOINT || DEFAULT_ENDPOINT,
    },
    eventLog: [],
    nextItemSequence: 0,
  };

  logEvent(state, 'game_start', { cash: state.cash, seed: state.seed });
  return state;
}

export function serialize(state) {
  const { _rng, ...rest } = state;
  return rest;
}

export function load(save) {
  if (!save || typeof save !== 'object') {
    throw new Error('Save must be a JSON object');
  }
  if (save.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(
      `Unsupported schema version: ${save.schemaVersion ?? 'missing'}`
    );
  }
  const required = [
    'cash', 'day', 'ticks', 'rent', 'dailyAllowance', 'closed', 'bankrupt',
    'market', 'inventory', 'customers', 'eventLog', 'seed',
  ];
  for (const key of required) {
    if (!(key in save)) {
      throw new Error(`Save missing required field: ${key}`);
    }
  }
  if (!save.market || typeof save.market !== 'object' || !save.market.baseValues || !save.market.demand) {
    throw new Error('Save market missing baseValues or demand');
  }
  if (!Array.isArray(save.inventory)) {
    throw new Error('Save inventory must be an array');
  }
  if (!Array.isArray(save.customers)) {
    throw new Error('Save customers must be an array');
  }
  if (!Array.isArray(save.eventLog)) {
    throw new Error('Save eventLog must be an array');
  }

  const state = {
    ...save,
    allowanceUsed: save.allowanceUsed ?? 0,
    pendingConfirm: save.pendingConfirm ?? null,
    nextItemSequence: save.nextItemSequence ??
      save.inventory.reduce((max, item) => {
        const match = /^item-(\d+)$/.exec(item.id);
        return match ? Math.max(max, Number(match[1])) : max;
      }, 0),
  };
  // Rebuild a deterministic RNG from saved state so the economy continues
  // exactly where it left off.
  state._rng = createRNG(save.rngState ?? save.seed);
  return state;
}
export function getRNG(state) {
  if (!state._rng) {
    state._rng = createRNG(state.rngState ?? state.seed);
  }
  return state._rng;
}

// Demand key helper: 'color:GREEN' / 'shape:CUBE'.
export function demandKey(kind, id) {
  return `${kind}:${id}`;
}

export function itemKey(kind, id) {
  return demandKey(kind, id);
}

function validateItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (!item.id || typeof item.id !== 'string') return false;
  if (!isColor(item.color)) return false;
  if (!isShape(item.shape)) return false;
  if (typeof item.acquisitionPrice !== 'number' || !Number.isFinite(item.acquisitionPrice)) return false;
  return true;
}

function validateCustomer(c) {
  if (!c || typeof c !== 'object') return false;
  if (!c.id || typeof c.id !== 'string') return false;
  if (!c.name || typeof c.name !== 'string') return false;
  return true;
}

export function validate(state) {
  const errors = [];
  if (!state || typeof state !== 'object') {
    errors.push('Save must be an object');
    return errors;
  }
  if (state.schemaVersion !== SCHEMA_VERSION) {
    errors.push(
      `Unsupported schema version: ${state.schemaVersion ?? 'missing'}`
    );
  }
  if (typeof state.cash !== 'number' || !Number.isFinite(state.cash)) {
    errors.push('cash must be a finite number');
  }
  if (typeof state.day !== 'number' || !Number.isFinite(state.day) || state.day < 1) {
    errors.push('day must be >= 1');
  }
  if (typeof state.ticks !== 'number' || !Number.isFinite(state.ticks) || state.ticks < 0) {
    errors.push('ticks must be >= 0');
  }
  if (typeof state.allowanceUsed !== 'number' || !Number.isFinite(state.allowanceUsed) || state.allowanceUsed < 0) {
    errors.push('allowanceUsed must be >= 0');
  }
  if (typeof state.dailyAllowance !== 'number' || !Number.isFinite(state.dailyAllowance) || state.dailyAllowance < 1) {
    errors.push('dailyAllowance must be >= 1');
  }
  if (typeof state.rent !== 'number' || !Number.isFinite(state.rent)) {
    errors.push('rent must be a finite number');
  }
  if (state.closed !== undefined && typeof state.closed !== 'boolean') {
    errors.push('closed must be a boolean');
  }
  if (state.bankrupt !== undefined && typeof state.bankrupt !== 'boolean') {
    errors.push('bankrupt must be a boolean');
  }

  // Market structure.
  if (!state.market || typeof state.market !== 'object') {
    errors.push('market is required');
  } else {
    if (!state.market.baseValues || typeof state.market.baseValues !== 'object') {
      errors.push('market.baseValues is required');
    }
    if (!state.market.demand || typeof state.market.demand !== 'object') {
      errors.push('market.demand is required');
    }
    const expectedKeys = new Set();
    for (const ref of allAttributeRefs()) {
      expectedKeys.add(`${ref.kind}:${ref.id}`);
    }
    if (state.market.baseValues && typeof state.market.baseValues === 'object') {
      for (const [key, val] of Object.entries(state.market.baseValues)) {
        if (!expectedKeys.has(key)) {
          errors.push(`Unknown baseValue key: ${key}`);
        } else if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
          errors.push(`Invalid baseValue for ${key}`);
        }
      }
    }
    if (state.market.demand && typeof state.market.demand === 'object') {
      for (const [key, val] of Object.entries(state.market.demand)) {
        if (!expectedKeys.has(key)) {
          errors.push(`Unknown demand key: ${key}`);
        } else if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > 100) {
          errors.push(`Invalid demand for ${key}`);
        }
      }
    }
  }

  // Economy parameters are stored but not strictly required (older saves).
  if (state.economyParameters !== undefined && (typeof state.economyParameters !== 'object' || state.economyParameters === null)) {
    errors.push('economyParameters must be an object');
  }

  // modelConfig may not contain secrets.
  if (state.modelConfig && state.modelConfig.apiKey) {
    errors.push('modelConfig must not contain apiKey');
  }

  // Inventory.
  if (!Array.isArray(state.inventory)) {
    errors.push('inventory must be an array');
  } else {
    const seenIds = new Set();
    for (const item of state.inventory) {
      if (!validateItem(item)) {
        errors.push(`Invalid inventory item: ${JSON.stringify(item)}`);
      } else if (seenIds.has(item.id)) {
        errors.push(`Duplicate inventory item id: ${item.id}`);
      } else {
        seenIds.add(item.id);
      }
    }
  }

  // Customers.
  if (!Array.isArray(state.customers)) {
    errors.push('customers must be an array');
  } else {
    const seenIds = new Set();
    for (const c of state.customers) {
      if (!validateCustomer(c)) {
        errors.push(`Invalid customer: ${JSON.stringify(c)}`);
      } else if (seenIds.has(c.id)) {
        errors.push(`Duplicate customer id: ${c.id}`);
      } else {
        seenIds.add(c.id);
      }
    }
  }

  // Event log.
  if (!Array.isArray(state.eventLog)) {
    errors.push('eventLog must be an array');
  }

  return errors;
}

export function isBankrupt(state) {
  return state.bankrupt || state.cash < 0;
}

export function ticksRemaining(state) {
  return Math.max(0, state.dailyAllowance - state.allowanceUsed);
}

export function canInteract(state) {
  return !state.closed && !state.bankrupt && ticksRemaining(state) > 0;
}
// Strip private customer information from state sent to the browser.
// The browser-facing /api/game response (and any per-turn state) must never
// expose privateInventory, financialSituation, memories, beliefs, or visit
// history. serialize() (used by /api/save) deliberately keeps these so a
// saved game restores them exactly; this is the client-safe variant only.
function stripPrivateCustomerFields(c) {
  if (!c || typeof c !== 'object') return c;
  const { privateInventory, financialSituation, memories, beliefs, history, ...rest } = c;
  return rest;
}

export function sanitizeForClient(state) {
  const { _rng, ...safe } = state;
  if (Array.isArray(safe.customers)) {
    safe.customers = safe.customers.map(stripPrivateCustomerFields);
  }
  if (safe.currentCustomer) {
    safe.currentCustomer = stripPrivateCustomerFields(safe.currentCustomer);
  }
  return safe;
}
