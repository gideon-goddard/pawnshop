# Implementation Roadmap

## Milestone 1: Scaffold + browser interface — DONE
* Express server serving SPA + /api/health
* public/index.html, css/style.css, js/app.js
* GitHub repo: gideon-goddard/pawnshop (pushed to main)

## Milestone 2: Core game state and data structures — DONE
* lib/attributes.js — six attributes (color/shape)
* lib/rng.js — deterministic xorshift32 PRNG
* lib/tuning.js — centralized tuning parameters
* lib/game.js — GameState: newGame/serialize/load/validate
* Server routes: new-game/game/save/load
* 12 unit tests pass

## Milestone 3: Economy and deterministic pricing — DONE
* lib/economy.js — resale value, saturation, demand updates
* 9 unit tests pass

## Milestone 4: Inventory and transactions — DONE
* lib/inventory.js — add/remove items, unique IDs, acquisition records
* lib/transactions.js — buy/sell validation and execution
* Server routes: buy/sell
* 13 unit tests pass

## Milestone 5: Tick system, liquidation, closing, rent — DONE
* lib/ticks.js — advanceTick, liquidation, closeShop, newDay
* Server routes: tick/close-day/new-day
* 10 unit tests pass

## Milestone 6: Customer profiles and negotiation state machine — DONE
* lib/customers.js — weighted selection, visit circumstances, offering item
* lib/negotiation.js — counteroffer/accept/reject/walk_away FSM
* Server routes: arrive/start/action/kick
* 19 unit tests pass

## Milestone 7: NVIDIA NIM integration — DONE
* lib/llm-adapter.js — config, API call, structured parsing, validation
* lib/dummy-customer.js — deterministic test fixture (not production-facing)
* Server route: /api/llm-customer
* 13 unit tests pass

## Milestone 8: Customer memory and persistence — DONE
* lib/memory.js — event log, memories, beliefs, bounded context
* Wired into /api/llm-customer
* 8 unit tests pass

## Milestone 9: Save/load and schema validation — DONE
* Enhanced save format (economyParameters, modelConfig without secrets)
* Strengthened validate() with full schema checks
* 10 unit tests pass

## Milestone 10: Complete UI integration — DONE
* Frontend wired to all API routes
* Arrive/negotiate/kick/save/load/new-game controls
* Demand indicators, inventory list, error banners
* Verified end-to-end in headless browser

## Milestone 11: Whole-game deterministic playthrough — DONE
* test/wholegame.test.js — scripted seeded playthrough
  (new game → arrival → negotiation → buying → liquidation → demand changes → departure → kick → closing → rent → save/load → zero-cash recovery → bankruptcy)
* 7 new tests pass

## Milestone 12: LLM-versus-LLM behavioral playtest — HARNESS READY (live run needs NIM_API_KEY)
* scripts/llm_vs_llm_playtest.js — throwaway playtest harness
  (bounded turns, cost cap, records model IDs/prompt versions/seeds/logs/outcomes)
* Run attempted but NIM_API_KEY is not set in this environment; LLM call fails gracefully.
* Harness verified end-to-end through negotiation start.

Total unit tests: 101 pass, 0 failures (npm test).
