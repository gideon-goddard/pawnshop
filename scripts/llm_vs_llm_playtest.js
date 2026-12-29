#!/usr/bin/env node
// LLM-versus-LLM behavioral playtest harness for Pawnshop.
//
// Throwaway script (not a permanent test). Requires NIM_API_KEY to run against
// the real NVIDIA NIM API. Reads game state via /api/game, drives customer
// turns through /api/llm-customer, and drives player turns via a second LLM
// call. Runs a bounded number of turns with a cost cap, then reports outcomes.
//
// Usage:
//   NIM_API_KEY=... node scripts/llm_vs_llm_playtest.js

import { createLLMAdapter } from '../lib/llm-adapter.js';
import { loadEnv } from '../lib/env.js';
loadEnv();

const PORT = process.env.PORT || 3000;
const BASE = `http://localhost:${PORT}/api`;
const MAX_TURNS = 40;          // bounded run length
const MAX_TOTAL_COST_USD = 5.00; // cost ceiling (approx; NIM has no per-call cost exposed)
let turnCost = 0;

const adapter = createLLMAdapter();

async function api(path, { method = 'GET', body } = {}) {
  const opts = { method };
  if (body) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${path}`, opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(`${path} failed: ${res.status} ${err.error}`);
  }
  return res.json();
}

function customerSystemPrompt(state, negotiation) {
  const customer = state.currentCustomer;
  return `You are a customer in a pawnshop negotiation named ${customer.name}.
Personality: ${customer.personality}.
Visit circumstances: urgency ${customer.circumstances?.urgency}, patience ${customer.circumstances?.patience}, motivation ${customer.circumstances?.motivation}.
You are selling: ${customer.offeringItem.color} ${customer.offeringItem.shape}, asking $${customer.askingPrice}.
Shop cash: $${state.cash}. Day: ${state.day}. Ticks remaining: ${Math.max(0, state.dailyAllowance - state.allowanceUsed)}.
Current negotiation: asking $${negotiation.askingPrice}, your offer $${negotiation.currentOffer}, player's last offer $${negotiation.playerOffer ?? 'none'}.
Respond with JSON ONLY: {message, action, offer}.
Actions: counteroffer, accept, reject, walk_away.
Never change game state directly — the engine validates everything.`;
}

function playerSystemPrompt(state, negotiation) {
  const customer = state.currentCustomer;
  const item = negotiation.item;
  const resale = state.market?.baseValues?.[`color:${item.color}`] ?? 0 +
    state.market?.baseValues?.[`shape:${item.shape}`] ?? 0;
  return `You are the pawnshop owner. You are negotiating with ${customer.name} (${customer.personality}).
They are selling: ${item.color} ${item.shape} at asking $${negotiation.currentOffer}.
Engine-estimated resale value (base only): ~$${resale}. Your cash: $${state.cash}. Rent due: $${state.rent}.
Ticks remaining: ${Math.max(0, state.dailyAllowance - state.allowanceUsed)}. Daily allowance: ${state.dailyAllowance}.
Respond with JSON ONLY: {message, action, offer}.
Actions: counteroffer, accept, reject.
Buy only if the price is at or below the item's resale value and you can afford it.
Never change game state directly — the engine validates everything.`;
}

async function callModel(systemPrompt, messages) {
  const text = await adapter.callModel([
    { role: 'system', content: systemPrompt },
    ...messages,
  ]);
  const parsed = adapter.parseStructuredResponse(text);
  return parsed;
}

async function run() {
  // Start a new game.
  let state = await api('/new-game', { method: 'POST' });
  console.log('NEW GAME: cash', state.cash, 'day', state.day, 'rent', state.rent);

  const conversation = [];
  let turn = 0;
  let bankrupt = false;

  while (turn < MAX_TURNS && !bankrupt) {
    turn++;

    // Ensure a customer is present.
    if (!state.currentCustomer) {
      const arrived = await api('/customer/arrive', { method: 'POST' });
      state = arrived.state;
      conversation.push({ turn, who: 'system', text: `${state.currentCustomer.name} arrived.` });
    }

    // Start a negotiation if none open.
    if (!state.negotiation || state.negotiation.status !== 'open') {
      const cust = state.currentCustomer;
      const started = await api('/negotiate/start', {
        method: 'POST',
        body: { item: cust.offeringItem, askingPrice: cust.askingPrice },
      });
      state = started.state;
      conversation.push({
        turn, who: 'system',
        text: `Negotiation started: ${cust.offeringItem.color} ${cust.offeringItem.shape} asking $${cust.askingPrice}`,
      });
    }

    // Customer turn (LLM).
    const custSys = customerSystemPrompt(state, state.negotiation);
    let custResponse;
    try {
      custResponse = await callModel(custSys, []);
      turnCost += 0.002; // rough placeholder
    } catch (err) {
      conversation.push({ turn, who: 'error', text: `Customer LLM error: ${err.message}` });
      break;
    }
    conversation.push({
      turn, who: 'customer', name: state.currentCustomer.name,
      text: custResponse.message, action: custResponse.action, offer: custResponse.offer,
    });

    if (custResponse.action === 'accept') {
      // Player accepts customer's offer.
      const result = await api('/negotiate/action', {
        method: 'POST',
        body: { action: 'accept', offer: custResponse.offer },
      });
      state = result.state;
      conversation.push({ turn, who: 'player', text: `Accepted customer's offer of $${custResponse.offer}`, action: 'accept', offer: custResponse.offer });
    } else if (custResponse.action === 'counteroffer') {
      // Player responds (LLM).
      const playerSys = playerSystemPrompt(state, state.negotiation);
      let playerResponse;
      try {
        playerResponse = await callModel(playerSys, []);
        turnCost += 0.002;
      } catch (err) {
        conversation.push({ turn, who: 'error', text: `Player LLM error: ${err.message}` });
        break;
      }
      conversation.push({
        turn, who: 'player',
        text: playerResponse.message, action: playerResponse.action, offer: playerResponse.offer,
      });
      if (playerResponse.action === 'accept') {
        const result = await api('/negotiate/action', {
          method: 'POST',
          body: { action: 'accept', offer: playerResponse.offer },
        });
        state = result.state;
        conversation.push({ turn, who: 'system', text: `Trade executed: shop bought item for $${playerResponse.offer}` });
      } else if (playerResponse.action === 'counteroffer') {
        const result = await api('/negotiate/action', {
          method: 'POST',
          body: { action: 'counteroffer', offer: playerResponse.offer },
        });
        state = result.state;
      } else if (playerResponse.action === 'reject') {
        await api('/negotiate/action', { method: 'POST', body: { action: 'reject' } });
        state = await api('/game');
        conversation.push({ turn, who: 'system', text: 'Player rejected customer\'s counteroffer.' });
      }
    } else if (custResponse.action === 'reject') {
      await api('/negotiate/action', { method: 'POST', body: { action: 'reject' } });
      state = await api('/game');
      conversation.push({ turn, who: 'system', text: 'Customer rejected.' });
    } else if (custResponse.action === 'walk_away') {
      await api('/negotiate/action', { method: 'POST', body: { action: 'walk_away' } });
      state = await api('/game');
      conversation.push({ turn, who: 'system', text: 'Customer walked away.' });
    }

    // Tick.
    const ticked = await api('/tick', { method: 'POST' });
    state = ticked.state;
    if (ticked.liquidation?.sold) {
      conversation.push({
        turn, who: 'system',
        text: `Liquidation: ${ticked.liquidation.item.color} ${ticked.liquidation.item.shape} sold for $${ticked.liquidation.price}.`,
      });
    }

    if (state.bankrupt) {
      bankrupt = true;
      conversation.push({ turn, who: 'system', text: 'BANKRUPT: cannot pay rent.' });
      break;
    }

    if (turnCost * 1000 > MAX_TOTAL_COST_USD * 1000) {
      conversation.push({ turn, who: 'system', text: 'Cost cap reached — stopping.' });
      break;
    }
  }

  const final = await api('/game');
  console.log('\n=== PLAYTEST RESULT ===');
  console.log('Turns:', turn);
  console.log('Final cash:', final.cash, 'Day:', final.day, 'Bankrupt:', final.bankrupt);
  console.log('Inventory:', final.inventory.length, 'items');
  console.log('Approx turn cost (placeholder): $', turnCost.toFixed(4));
  console.log('\nConversation log:');
  for (const c of conversation) {
    console.log(`  T${c.turn} [${c.who}]${c.name ? ' ' + c.name : ''}: ${c.text}`);
  }

  if (turnCost > MAX_TOTAL_COST_USD) {
    console.error('COST CAP EXCEEDED');
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('PLAYTEST FAILED:', err.message);
  process.exit(1);
});
