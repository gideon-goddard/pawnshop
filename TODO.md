# Implementation Roadmap

## All 12 milestones complete

1. Scaffold + browser interface — DONE
2. Core game state and data structures — DONE
3. Economy and deterministic pricing — DONE
4. Inventory and transactions — DONE
5. Tick system, liquidation, closing, rent — DONE
6. Customer profiles and negotiation state machine — DONE
7. NVIDIA NIM integration — DONE
8. Customer memory and persistence — DONE
9. Save/load and schema validation — DONE
10. Complete UI integration — DONE
11. Whole-game deterministic playthrough — DONE
12. LLM-versus-LLM behavioral playtest — COMPLETE (live run vs NIM succeeded)

Total unit tests: 128 pass, 0 failures (npm test).

## Features added this session (2026-12-29)

1. Free-text player messaging → /api/player/message (chat input now sends typed messages; player action + tick + LLM customer response + tick + liquidation). DONE.
2. Save/load of in-flight negotiations (currentCustomer + negotiation survive save/load). Already worked in code; locked in with a round-trip unit test. DONE.
3. Customer buyback flow → /api/customer/buyback (customer offers to buy shop-owned item; engine validates). DONE.
4. Memory/belief updates during conversation (customers learn player behavior across visits). DONE.
5. Returning customer recognition (visit history in LLM context + "(returning)" UI badge). DONE.
6. UI polish (chat bubbles, sell-to-customer buttons on inventory items). DONE.
7. Network + mobile (server binds to 0.0.0.0 for Tailscale/LAN; mobile-first responsive CSS with touch-friendly controls). DONE.
8. UI render + focus fixes (render() keeps shell mounted; input re-focused only when typing is enabled; "New game" resets chat state cleanly). DONE.
9. Natural language offer parsing (LLM extracts dollar amounts from free text; normalizeOffer regex fixed and fallback runs before validation). DONE.
10. Visual feedback on send (sending indicator + disabled Send button while waiting, plus retry buttons on transient errors). DONE.

## Full audit completed (2026-12-30)

Fixed all audited issues across `lib/`, `server.js`, `public/`, `scripts/`, and `test/` (see `PROGRESS.md` for full breakdown). Verified with 128/128 unit tests and end-to-end API smoke checks.

## To resume work

```
cp .env.example .env
# fill in NIM_API_KEY in .env
npm start          # server on http://0.0.0.0:3000 (or PORT from .env)
npm test           # run 128 unit tests
open http://localhost:3000 (or your Tailscale IP:PORT from another device)
```

Repo: `gideon-goddard/pawnshop` on `main` (private).

Next: live test full LLM negotiation with a valid `NIM_API_KEY`, then optional README enhancements (buyback-through-negotiation flow, extended memory decay).