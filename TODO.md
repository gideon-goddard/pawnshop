# Implementation Roadmap

## Milestone 1: Scaffold + browser interface — DONE
## Milestone 2: Core game state and data structures — DONE
## Milestone 3: Economy and deterministic pricing — DONE
## Milestone 4: Inventory and transactions — DONE
## Milestone 5: Tick system, liquidation, closing, rent — DONE
## Milestone 6: Customer profiles and negotiation state machine — DONE
## Milestone 7: NVIDIA NIM integration — DONE
## Milestone 8: Customer memory and persistence — DONE
## Milestone 9: Save/load and schema validation — DONE
## Milestone 10: Complete UI integration — DONE
## Milestone 11: Whole-game deterministic playthrough — DONE
## Milestone 12: LLM-versus-LLM behavioral playtest — COMPLETE
* scripts/llm_vs_llm_playtest.js — throwaway playtest harness (bounded turns, cost cap, records model IDs/prompt versions/seeds/logs/outcomes)
* LIVE RUN against NVIDIA NIM succeeded — customer/player dialogue loop worked end-to-end; hit NIM 429 rate limit on 3rd call, handled gracefully.

Total unit tests: 101 pass, 0 failures (npm test).

Next: resolve Known Issues in PROGRESS.md (free-text player messaging → /api/llm-customer, save/load of in-flight negotiations).
