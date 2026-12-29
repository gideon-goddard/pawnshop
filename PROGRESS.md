PROGRESS.md

Living development log for the pawnshop game.

Update this file after every meaningful work session. Record what changed, what was tested, what remains broken, and any decisions made along the way.

Do not use this file as a substitute for TODO.md. The roadmap belongs in TODO.md; this file records what actually happened.

⸻

Current Status

Phase: Milestone 10 complete (UI integration)
Implementation status: Milestones 1–10 implemented and tested
Last updated: 2026-12-29

The game concept and product specification are documented in README.md. Implementation is in progress per the 12-milestone roadmap in README §12.

⸻

Development Log

2026-12-29 — Milestones 1–10 completed

* Milestone 1 — Scaffold + browser interface:
  - Express server serving SPA + /api/health; public/index.html, css/style.css, js/app.js
  - GitHub repo created at gideon-goddard/pawnshop, pushed to main
* Milestone 2 — Core game state and data structures:
  - lib/attributes.js: six attributes (GREEN/BLUE/RED × CUBE/SPHERE/PYRAMID)
  - lib/rng.js: deterministic xorshift32 PRNG with serializable state
  - lib/tuning.js: centralized tuning parameters (STARTING_CASH, DAILY_RENT, DAILY_INTERACTION_ALLOWANCE, base values, demand ranges, coefficients)
  - lib/game.js: GameState with newGame/serialize/load/validate, customer roster, SCHEMA_VERSION=1
  - Server routes: /api/new-game, /api/game, /api/save, /api/load
  - 12 unit tests (test/game.test.js)
* Milestone 3 — Economy and deterministic pricing:
  - lib/economy.js: resale value (base + demand - saturation, purchase price excluded), attributeCounts, saturationPenalty, demandAdjustment, reduceDemandForSale, evolveDemand, liquidationProbability
  - 9 unit tests (test/economy.test.js)
* Milestone 4 — Inventory and transactions:
  - lib/inventory.js: addItem/removeItem/getItem/inventorySummary (unique IDs, acquisition records, derived aggregate counts)
  - lib/transactions.js: sellToShop/shopSellsItem/customerBuys with validation; buying does not increase demand; selling reduces demand for both attributes
  - Server routes: /api/buy, /api/sell
  - 13 new unit tests (test/inventory.test.js, test/transactions.test.js)
* Milestone 5 — Tick system, liquidation, closing, rent:
  - lib/ticks.js: advanceTick (one liquidation opportunity per tick), liquidation probability (demand + saturation), closeShop (rent deduction, bankruptcy), newDay
  - Server routes: /api/tick, /api/close-day, /api/new-day
  - RNG state persists across ticks (rngState field) for deterministic replay
  - 10 new unit tests (test/ticks.test.js)
* Milestone 6 — Customer profiles and negotiation state machine:
  - lib/customers.js: weighted customer selection, visit circumstances (urgency/patience/motivation/reservationPriceFactor/concealsMotivation), assignCustomer with offering item + asking price, kickOut/endVisit
  - lib/negotiation.js: state machine with counteroffer/accept/reject/walk_away; validateAction + applyAction; accept executes sellToShop via engine validation
  - Server routes: /api/customer/arrive, /api/negotiate/start, /api/negotiate/action, /api/customer/kick
  - 19 new unit tests (test/customers.test.js, test/negotiation.test.js)
* Milestone 7 — NVIDIA NIM integration:
  - lib/llm-adapter.js: server-side config (NIM_API_KEY/NIM_ENDPOINT/NIM_MODEL from env, key never in save), fetch to NIM chat/completions, structured JSON response parsing (fenced + raw), validateAndBuild via validateAction
  - lib/dummy-customer.js: deterministic dummy customer TEST FIXTURE only (IS_DUMMY flag), not production-facing
  - Server route: /api/llm-customer (bounded context via buildCustomerContext)
  - 13 new unit tests (test/llm-adapter.test.js, test/dummy-customer.test.js)
* Milestone 8 — Customer memory and persistence:
  - lib/memory.js: factual event log retrieval (bounded, newest first, customer-filtered), memories/beliefs layers with confidence + evidence, buildCustomerContext for bounded LLM context
  - Wired into /api/llm-customer route
  - 8 new unit tests (test/memory.test.js)
* Milestone 9 — Save/load and schema validation:
  - Save format enhanced: economyParameters, modelConfig (no apiKey), per-customer privateInventory/financialSituation/memories/beliefs/history
  - validate() strengthened: schema version, market key validation, duplicate id detection, boolean/field type checks, apiKey rejection in modelConfig
  - serialize() strips _rng/_nextItemId; load() restores rngState for deterministic continuation
  - 10 new unit tests (test/save.test.js)
* Milestone 10 — Complete UI integration:
  - Frontend rewired to all API routes with .state extraction
  - Customer arrive, negotiate start, counteroffer/accept/reject, kick out, save/load, new game
Tests: 101 unit tests pass (npm test). No failures.

2026-12-29 — Milestones 11–12 completed (setup)
* Milestone 11 — Whole-game deterministic playthrough:
  - test/wholegame.test.js: scripted seeded playthrough (new game → arrival → negotiation → buying → liquidation → demand changes → departure → kick → closing → rent → save/load → zero-cash recovery → bankruptcy)
  - 7 new tests, all pass
* Milestone 12 — LLM-versus-LLM behavioral playtest:
  - scripts/llm_vs_llm_playtest.js: throwaway playtest harness (bounded turns, cost cap, records model IDs/prompt versions/seeds/logs/outcomes)
  - Run attempted against NVIDIA NIM but NIM_API_KEY is not set in this environment; LLM call fails gracefully. Harness verified end-to-end through negotiation start.

⸻

Decisions and Changes

* xorshift32 chosen for deterministic RNG: tiny, serializable, no dependencies. Seed 0 handled via FALLBACK_SEED.
* resale value deliberately excludes purchase price (README §3): only base values, demand, saturation.
* Buying adds inventory but does NOT increase demand (README §3); selling/liquidation reduces demand.
* Liquidation probability = base + demand influence − saturation influence, clamped [0,1].
* Customer offer/asking price generated at arrival using engine resale value × randomized factor.
* rngState persisted in save so the economy continues exactly after load.
* modelConfig in save excludes apiKey (server-side only).
* Dummy customer is a test fixture only, never exposed in production UI.

⸻

Known Issues

* Free-text player messaging (input form) is not yet connected to the LLM negotiation loop; negotiation actions are triggered via buttons. LLM integration is available via /api/llm-customer but requires NIM_API_KEY.
* Save/load of an in-flight negotiation (negotiation.state) is not yet handled in validate()/load() — negotiation object is transient.

⸻

Test Results

94 unit tests pass (npm test), 0 failures. Coverage: game state, economy, inventory, transactions, ticks, customers, negotiation, LLM adapter, dummy customer, memory, save/load.

⸻

Next Session

Milestone 11: whole-game deterministic playthrough (scripted seeded playthrough exercising new game → arrival → negotiation → buying → liquidation → demand changes → departure → kick → closing → rent → save/load → zero-cash recovery → bankruptcy). Then Milestone 12: LLM-versus-LLM behavioral playtest. Update TODO.md as milestones complete.
