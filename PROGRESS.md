PROGRESS.md

Living development log for the pawnshop game.

Update this file after every meaningful work session. Record what changed, what was tested, what remains broken, and any decisions made along the way.

Do not use this file as a substitute for TODO.md. The roadmap belongs in TODO.md; this file records what actually happened.

⸻

Current Status

Phase: Pre-development
Implementation status: Not started
Last updated: 2026-12-29

The game concept and initial product specification are documented in README.md.

No implementation work has been completed yet.

⸻

Development Log

2026-12-29 — Project specification

* Established the core pawnshop negotiation game concept.
* Defined the basic economy, customer behavior, automatic liquidation, daily rent, and bankruptcy rules.
* Established NVIDIA NIM as the initial LLM provider.
* Defined the separation between authoritative game logic and LLM-controlled customer behavior.
* Specified persistent customer memories, beliefs, and factual event history.
* Defined the browser-based, chat-first interface.
* Established JSON save/load requirements.
* Defined the testing sequence: unit, feature, integration, deterministic whole-game, and nondeterministic LLM-versus-LLM testing.
* Created the initial README.md.

Tests: None. Implementation has not started.

⸻

Decisions and Changes

Record significant changes to the original specification here, including:

* What changed.
* Why it changed.
* Which parts of the architecture or gameplay are affected.

⸻

Known Issues

None yet.

⸻

Test Results

No tests have been run.

⸻

Next Session

Begin project scaffolding and implement the smallest playable negotiation loop. Update TODO.md with the implementation roadmap before or during that work.
