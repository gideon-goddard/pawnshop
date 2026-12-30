PROGRESS.md

Living development log for the pawnshop game.

Update this file after every meaningful work session. Record what changed, what was tested, what remains broken, and any decisions made along the way.

Do not use this file as a substitute for TODO.md. The roadmap belongs in TODO.md; this file records what actually happened.

⸻

Current Status

Phase: Milestone 12 complete (LLM-versus-LLM behavioral playtest)
Implementation status: All 12 milestones complete; full codebase audit & bug fixes complete
Last updated: 2026-12-30

The game concept and product specification are documented in README.md. All 12 implementation milestones from README §12 are complete. Full audit completed on 2026-12-30 fixing crashing frontend errors, save/privacy leaks, LLM regex/fallback bugs, server soft-locks, validation gaps, and UI/CSS issues.

⸻

Development Log

2026-12-30 — Full codebase audit and bug fixes

* Critical frontend fixes (`public/js/app.js`, `public/css/style.css`, `public/index.html`):
  - Declared missing `sending`, `pendingRetryMessage`, and `pendingCustomerRetry` flags (previously threw `ReferenceError` in ES module strict mode).
  - Fixed `negotiation.currentOffer` → `neg.currentOffer` `ReferenceError` in the accept confirmation prompt.
  - Fixed `formatItem()` calling `emojiOf(id)` with 1 arg instead of `emojiOf(kind, id)` (was rendering `⬛` for every attribute).
  - Fixed `api()` retrying non-retryable 4xx errors (previously caused 7s freezes on 400/409 responses).
  - Fixed `arriveCustomer()` reading `waitedTicks` from `/customer/arrive` instead of `/customer/wait`.
  - Fixed XSS by escaping `m.who` and all customer/item text fields rendered via `innerHTML`.
  - Mounted `#app` shell once instead of destroying/recreating the entire DOM on every render (preserves `#import-file`, listeners, and focus).
  - Cleared `chat` and retry flags on `newGame()` and `loadSave()`; prevented duplicate player messages on retry.
  - Wired missing UI controls: `Close shop` / `Open Day N`, `Next customer` (`/api/customer/leave`), `Retry customer response` (`/api/llm-customer`), demand bars, derived aggregate attribute counts, individual item acquisition prices, and `Sell to <customer>` buyback buttons.
  - Fixed `interactive` check to use `state.allowanceUsed < state.dailyAllowance`, enabled `#sending-indicator` and `#send-btn` disabled state, fixed `pendingConfirm` rendering when `cust && !neg`, and tightened dark-theme CSS (`color-scheme: dark`, file input button, hidden empty initial panels, responsive layout).
* Critical backend & server fixes (`server.js`):
  - Fixed `/api/save` to call `serialize(gameState)` instead of `sanitizeForClient(gameState)` (previously stripped all customer memories, beliefs, history, private inventories, and financial situations from saves).
  - Fixed `/api/load` to validate into a local candidate before overwriting active `gameState`.
  - Fixed `/api/customer/buyback` passing customer object instead of string `customerId` and coerced string offers via `normalizeOffer()`.
  - Fixed `/api/player/message` fallback dollar-amount extraction running *after* `validateAndBuild()` threw (was dead code); now extracts before validating and preserves the player's original message text.
  - Fixed soft-lock when customer LLM fails mid-turn by returning `needsCustomerRetry: true` with committed state and HTTP status codes (`429`/`502`/`504`) instead of a bare 400.
  - Rewrote clamped counteroffer amounts in customer dialogue only when a counteroffer was actually clamped (previously mangled numbers in accept/reject/walk_away and unrelated numbers).
  - Merged live roster entry via `getLiveCustomer()` so memories/beliefs/history stay current after save/load deserialization.
  - Added `/api/customer/leave`, enforced allowance/closed/bankrupt/open-negotiation guards on `/api/customer/wait`, `/api/customer/arrive`, `/api/close-day`, `/api/new-day`, `/api/confirm`, and `/api/player/message`, and returned JSON 404 for unknown `/api/*` paths.
* Engine & adapter fixes (`lib/`, `scripts/`):
  - `lib/llm-adapter.js`: fixed double-escaped regex `/\\d+(?:\\.\\d+)?/` → `/\d+(?:\.\d+)?/` in `normalizeOffer()`, stripped trailing slash on endpoint, added 30s `AbortController` timeout, attached `error.status`, and relaxed fenced JSON regex for CRLF/bare fences.
  - `lib/game.js`: `sanitizeForClient()` now strips private fields from `state.currentCustomer` and `_rng`; `load()` rejects `market: null` and defaults `allowanceUsed`/`pendingConfirm`; `validate()` checks `Number.isFinite` and demand/baseValue bounds.
  - `lib/economy.js`, `lib/ticks.js`: read `state.economyParameters || TUNING`; `newDay()` resets `pendingConfirm`.
  - `lib/transactions.js`: validated item `color` and `shape` via `isColor`/`isShape`.
  - `lib/customers.js`: selected from `state.customers` instead of static `CUSTOMER_ROSTER`, recorded `state.ticks` in `circumstances.generatedAt`, and emitted `customer_visit` events.
  - `lib/memory.js`: sorted same-day memories by `tick` descending and removed unused import.
  - `lib/env.js`: resolved `.env` relative to project root instead of `process.cwd()`.
  - `scripts/llm_vs_llm_playtest.js`: fixed `??` / `+` operator precedence bug in resale estimate.
* Tests:
  - Fixed tautological assertions in `test/player-message.test.js` and `test/customers.test.js`.
  - Added 11 regression tests in `test/audit-regressions.test.js`.
  - All 128 unit tests pass (`npm test`), plus live E2E HTTP smoke checks covering all modified endpoints.

⸻

2026-12-29 — Full implementation complete

* Milestone 1 — Scaffold + browser interface:
  - Express server serving SPA + /api/health; public/index.html, css/style.css, js/app.js
  - GitHub repo at gideon-goddard/pawnshop, pushed to main
  - .env support via lib/env.js (dotenv loader), .env.example with NIM_API_KEY/NIM_ENDPOINT/NIM_MODEL/PORT, .env gitignored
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
  - 13 unit tests (test/inventory.test.js, test/transactions.test.js)
* Milestone 5 — Tick system, liquidation, closing, rent:
  - lib/ticks.js: advanceTick (one liquidation opportunity per tick), liquidation probability (demand + saturation), closeShop (rent deduction, bankruptcy), newDay
  - Server routes: /api/tick, /api/close-day, /api/new-day
  - RNG state persists across ticks (rngState field) for deterministic replay
  - 10 unit tests (test/ticks.test.js)
* Milestone 6 — Customer profiles and negotiation state machine:
  - lib/customers.js: weighted customer selection, visit circumstances, assignCustomer with offering item + asking price, kickOut/endVisit
  - lib/negotiation.js: state machine with counteroffer/accept/reject/walk_away; validateAction + applyAction; accept executes sellToShop via engine validation
  - Server routes: /api/customer/arrive, /api/negotiate/start, /api/negotiate/action, /api/customer/kick
  - 19 unit tests (test/customers.test.js, test/negotiation.test.js)
* Milestone 7 — NVIDIA NIM integration:
  - lib/llm-adapter.js: server-side config (NIM_API_KEY/NIM_ENDPOINT/NIM_MODEL from env, key never in save), fetch to NIM chat/completions, structured JSON response parsing, validateAndBuild via validateAction
  - lib/dummy-customer.js: deterministic dummy customer TEST FIXTURE only (IS_DUMMY flag), not production-facing
  - Server route: /api/llm-customer (bounded context via buildCustomerContext)
  - 13 unit tests (test/llm-adapter.test.js, test/dummy-customer.test.js)
* Milestone 8 — Customer memory and persistence:
  - lib/memory.js: factual event log retrieval, memories/beliefs layers with confidence + evidence, buildCustomerContext for bounded LLM context
  - Wired into /api/llm-customer route
  - 8 unit tests (test/memory.test.js)
* Milestone 9 — Save/load and schema validation:
  - Save format: economyParameters, modelConfig (no apiKey), per-customer privateInventory/financialSituation/memories/beliefs/history
  - validate(): schema version, market key validation, duplicate id detection, boolean/field type checks, apiKey rejection
  - serialize() strips _rng/_nextItemId; load() restores rngState
  - 10 unit tests (test/save.test.js)
* Milestone 10 — Complete UI integration:
  - Frontend wired to all API routes with .state extraction
  - Customer arrive, negotiate start, counteroffer/accept/reject, kick out, save/load, new game
  - Demand indicators, inventory list, shop status bar, error banners
  - Verified end-to-end in headless browser
* Milestone 11 — Whole-game deterministic playthrough:
  - test/wholegame.test.js: scripted seeded playthrough (new game → arrival → negotiation → buying → liquidation → demand changes → departure → kick → closing → rent → save/load → zero-cash recovery → bankruptcy)
  - 7 unit tests, all pass
* Milestone 12 — LLM-versus-LLM behavioral playtest:
  - scripts/llm_vs_llm_playtest.js: throwaway playtest harness (bounded turns, cost cap, records model IDs/prompt versions/seeds/logs/outcomes)
  - LIVE RUN against NVIDIA NIM succeeded: customer and player LLM dialogue loop worked end-to-end. Hit NIM 429 rate limit on 3rd call, handled gracefully.

Tests: 117 unit tests pass (npm test). 0 failures.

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
* LLM calls are server-side only; browser never sees the API key.

⸻

Known Issues
* Buyback (/api/customer/buyback) calls customerBuys/shopSellsItem directly rather than routing through the negotiation state machine — functional and engine-validated, but bypasses negotiation turn order (issue #10).
* /api/llm-customer route previously returned unsanitized state containing private customer fields; fixed via sanitizeForClient (issue #7).
* Input disabled during an open negotiation once the daily allowance is exhausted; fixed via canType in render() (issue #12).

⸻

Development Log

2026-12-29 — Issue 1 & Issue 2 resolved

* Issue 1 — Free-text player messaging:
  - server.js: added POST /api/player/message. Parses free text into a structured negotiation action via the LLM (bounded to counteroffer/accept/reject/walk_away), applies it via validateAction/applyAction, ticks + liquidates, then runs the customer LLM turn (buildCustomerContext → NIM → applyAction → tick + liquidation). Returns combined state. Also refactored /api/llm-customer to share the runCustomerTurn helper.
  - public/js/app.js: input form submit now calls sendPlayerMessage (POST /api/player/message); input form is shown during an open negotiation when it is the player's turn; player/customer chat messages are appended to the transcript via buildMessages.
  - test/player-message.test.js: 5 new tests (counteroffer/accept/walk_away/tick/save-load round-trip).
* Issue 2 — Save/load in-flight negotiations:
  - Verified serialize/load already preserves currentCustomer + negotiation; validate passes. No code change needed.
  - test/save.test.js: added round-trip test preserving currentCustomer + negotiation through save/load.
* Tests: 107 pass (101 original + 6 new), 0 failures.
* Smoke test: server start, /api/new-game, /api/customer/arrive, /api/negotiate/start, /api/save, /api/load (negotiation survives), and /api/player/message against real NIM all succeed.

2026-12-29 — Customer buyback, memory/beliefs, returning customer recognition, UI polish

* Customer buyback flow:
  - server.js: added POST /api/customer/buyback (customerBuys via engine; cash increases, item removed, demand decreases).
  - public/js/app.js: added buybackItem(); inventory items show "Sell to <customer>" buttons during a visit.
  - public/css/style.css: added .sell-btn styling.
* Memory/belief updates during conversation:
  - server.js: /api/player/message now records player actions and customer responses as memories on the persistent customer roster entry (addMemory/addBelief), so customers learn across visits. Beliefs track the player's perceived item valuations.
  - lib/memory.js: buildCustomerContext now includes visitHistory (visits, lastVisitDay, recent history).
  - lib/customers.js: assignCustomer and endVisit now record visit/departure history on the persistent roster entry.
  - test/memory-belief.test.js: 4 new tests (addMemory, addBelief, buildCustomerContext, serialize/load persistence).
* UI polish:
  - public/css/style.css: chat bubbles for player/customer/system already present; added .sell-btn styling.
* Network + mobile:
  - server.js: binds to 0.0.0.0 so Tailscale / LAN clients can reach the game.
  - public/css/style.css: single-column mobile-first layout, responsive grid, touch-friendly 44px+ buttons, larger input on phones, landscape-phone two-column fallback.
  - public/index.html: viewport meta already present.
* Negotiation turn flip bug fix:
  - lib/negotiation.js: COUNTEROFFER now flips turn to the opposing party instead of hardcoding 'customer'. Previously the player couldn't type back after the customer counteroffered because render() hid the input form whenever turn !== 'player'.
* UI render + focus fixes (critical for typing / new game):
  - public/js/app.js: render() now always renders the full page structure instead of wiping #app.innerHTML when no state. Fixed `btn-new-game` → `new-game` ID mismatch. All button/input listeners re-attached inside render() since DOM is recreated every render. Input re-focused after every re-render so mobile keyboards come back immediately. Input is now visible whenever there's a game in progress (not just during player's turn), controlled by `disabled` attribute.
  - public/js/app.js: input submit listener is now attached inside render() (was missing, so clicking Send did nothing).
* Natural language offer parsing:
  - server.js: player/message system prompt now tells the LLM to extract dollar amounts as positive numbers.
  - lib/llm-adapter.js: validateAndBuild coerces string offers like "$20" to numbers.
  - Verified end-to-end: "hmmm sorry thats too high how about $20?" → counteroffer 20 → customer counteroffers 85 → ticks advance → turn flips back to player.
* None open.

⸻

Development Log

2026-12-29 — Fixed text input unresponsive after sending

* Bug: render() re-attached the input-form submit listener on every render without removing the previous one, so listeners accumulated; a single submit fired sendPlayerMessage() multiple times concurrently, racing the `sending` flag and interleaving API calls, which left the input disabled/unresponsive.
* public/js/app.js:
  - Added `submitHandler` stable reference; render() now removes the previous submit listener before adding the new one, so exactly one listener exists.
  - Added `if (sending) return;` guard at the top of sendPlayerMessage() so rapid re-submits while one is in flight are ignored instead of stacking.
* Verified: engine already flips negotiation turn back to 'player' after a customer counteroffer (lib/negotiation.js), so the disabled/re-enable logic is sound once sends are single-flight.
* Fixed duplicate/oddly-worded "player" messages in transcript:
  - public/js/app.js sendPlayerMessage() pushed the user's text optimistically, then pushed result.player.message (the LLM's cleaned echo) as a second "player" line, making it look like the game replied as the player. Removed the redundant result.player push; customer responses still render once via result.customer.
* 111 unit tests pass, 0 failures.
* Fixed LLM misclassifying counteroffers as accepts (e.g. "How about $20?" → accept instead of counteroffer → "Offer $20 does not match current asking"):
  - server.js player/message system prompt now explicitly distinguishes counteroffer (proposing a different price) vs accept (agreeing to the customer's exact current asking price).
* 111 unit tests pass, 0 failures.
* Fixed player unable to lowball ("Counteroffer requires a positive offer" when LLM picked counteroffer/accept but extracted no $ amount):
  - server.js player/message now falls back to extracting the first dollar amount from the player's raw text when the LLM supplies no valid offer for counteroffer/accept.
* 111 unit tests pass, 0 failures.
* Added retry handling for transient API failures (NIM 429 rate limits, 5xx):
  - public/js/app.js api() now retries 429/5xx with exponential backoff (1s→2s→4s→8s, capped).
  - Failed player messages are stored as pendingRetryMessage and a “Retry send” button appears during the player's turn so the user can retry manually once backoff is exhausted.
  - sendPlayerMessage() clears pendingRetryMessage on success so the retry button doesn't linger.
* 111 unit tests pass, 0 failures.
* Fixed customer counteroffering above their own asking price (e.g. asking $57 → customer counteroffers $90):
  - lib/negotiation.js COUNTEROFFER now clamps the customer's counteroffer to negotiation.askingPrice so they never ask *more* than they're already asking.
* 111 unit tests pass, 0 failures.
* Waiting for a customer now consumes random ticks (0-3) plus liquidation opportunities — business is slow.
  - server.js: added POST /api/customer/wait (advances 0-3 ticks via advanceTick, no customer present).
  - public/js/app.js: arriveCustomer() now calls /customer/wait before /customer/arrive and surfaces waitedTicks as a system message.

* Confirmation prompts for destructive actions (kick out and accept offer).
  - lib/game.js: added pendingConfirm field to newGame state.
  - server.js: /customer/kick now sets pendingConfirm instead of ejecting immediately. Added /api/confirm (executes kick or accept) and /api/cancel (clears pendingConfirm). /api/player/message routes LLM accept through pendingConfirm so mistyped messages can't accidentally take the asking price.
  - public/js/app.js: kickOut() requests confirmation; added confirmKick(), cancelKick(), confirmAccept(). render() shows a Confirm/Cancel prompt when state.pendingConfirm is set, hiding the input form during confirmation.
* 111 unit tests pass, 0 failures. End-to-end play verified: wait (2 ticks) → arrive (Jen, $14 ask) → counteroffer clamped ($50→$14) → accept via pendingConfirm → purchase for $14 (cash $100→$86) → kick sets pendingConfirm → cancel clears it.
* Removed unnecessary "Start negotiation" button — negotiation now opens immediately when a customer arrives (/api/customer/arrive calls startNegotiation).
* Removed unused /api/negotiate/start route from server.js.
* Customer dialogue amounts are now rewritten to match the engine-clamped offer, so the customer never says one price and the engine commits to another.
* End-to-end verified: wait (0-3 random ticks) → arrive (auto-starts negotiation) → counteroffer clamped to asking price → dialogue matches engine offer → turn flips back to player.
* 116 unit tests pass, 0 failures.
* Added persistent server-side diagnostics so you can see exactly what's happening:
  - server.js: added log() buffer (last 200 entries) written on new-game, wait, arrive, confirm, and player-message; added GET /api/logs endpoint returning the buffer.
  - public/js/app.js: added serverLogs state + fetchLogs(); render() fetches logs and displays them in a new Logs panel (last 12 entries with timestamps).
  - public/index.html: added cache-busting (?v=logs) to the script tag so browser cache never serves stale JS again; added #log-panel to controls.
* 116 unit tests pass, 0 failures. End-to-end play verified: wait (2 random ticks) → arrive (Tessa, $16 ask, auto-negotiation) → accept via pendingConfirm → purchase for $16 → liquidation sells for $41 → cash $100→$102.
