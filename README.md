README.md

Pawnshop: A Negotiation Game

A single-player, browser-based pawnshop simulation where you negotiate with AI customers, manage a tiny shop economy, and try to make enough money to survive.

The central mechanic is conversation. Customers arrive with items, personalities, financial situations, and their own agendas. You negotiate with them in natural language. They can bluff, conceal information, change their minds, walk away, or return later.

The game should be funny and unpredictable, but the negotiation itself should be ruthless. Customers are trying to get the better deal. The player is trying to do the same.

Primary goal: Accumulate as much money as possible.

Loss condition: You cannot pay rent when the shop closes.

There is no formal victory screen or fixed campaign ending. The game continues until the player goes bankrupt.

⸻

1. Core Design Principles

1. Conversation is the game. Get the player into a negotiation as quickly as possible.
2. The customer is an adversary. Customers should have their own interests and actively negotiate.
3. The economy is deterministic where it matters. Prices, inventory, demand, ownership, and transactions are controlled by the game engine, never by the LLM.
4. Customers are persistent. Returning customers remember things, develop opinions, and may have changing circumstances.
5. The world persists. Saving and loading must restore the same economy, customers, inventory, and ongoing negotiation.
6. Keep the first version small. No shop upgrades, elaborate menus, portraits, animations, multiplayer, or unnecessary mechanics.

⸻

2. Gameplay

The Shop

The player operates a pawnshop with:

* Cash on hand.
* A finite daily interaction allowance.
* Fixed daily rent.
* An inventory of individual items.
* A market with six attributes and fluctuating demand.
* A persistent roster of AI customers.

The player begins each new game with the same fixed amount of cash. Rent is also fixed and does not escalate.

There are no loans in the first version.

Items

Every item has exactly two attributes:

Attribute type	Possible values
Color	🟩 GREEN, 🟦 BLUE, 🟥 RED
Shape	🧊 CUBE, 🔵 SPHERE, 🔺 PYRAMID

Each attribute has:

* A randomized starting/base value.
* A current market value derived from demand.
* A current demand level.

The economy is initialized randomly when a new game begins. Those generated values must be saved and restored exactly when the game is loaded.

Items are individual inventory records, not just aggregate counts. Each item should have a unique ID and retain its acquisition history and purchase price.

The interface should also display aggregate counts for each color and shape. These counts must be derived from the individual inventory records rather than maintained as independent values.

Negotiation

Customers arrive with an item and an asking price.

The player negotiates through natural language. Customers can:

* Accept an offer.
* Reject an offer.
* Counteroffer.
* Bluff or lie.
* Claim to have competing offers.
* Conceal their urgency or financial situation.
* Pretend to know more or less about the market than they do.
* Become impatient.
* Walk away.

Customers decide after each interaction whether they want to continue negotiating.

There is no fixed number of negotiation turns. A customer may be patient, or they may decide that the conversation is no longer worth their time.

The player can also kick a customer out, ending the negotiation immediately.

Transaction Rules

The game engine owns all transaction state.

The LLM may propose an action and communicate it through dialogue, but it cannot directly change:

* Player cash.
* Inventory.
* Item ownership.
* Market demand.
* Item values.
* Rent.
* Time or daily allowances.

When a customer accepts an offer, the engine validates the offer and transaction before committing anything.

The engine must enforce valid ownership, available cash, and transaction rules.

⸻

3. The Economy

The economy should create a feedback loop between negotiation, inventory, demand, and automatic sales.

Attribute Values

Each of the six attributes has its own base value and demand.

An item’s resale value is calculated by the game engine using:

* The base value of its color.
* The base value of its shape.
* Current demand for both attributes.
* Inventory saturation for both attributes.

The purchase price must not influence the item’s resale value.

The exact formula and coefficients are tuning decisions. Keep them centralized and configurable.

Demand

Demand changes through:

1. Random market fluctuations.
2. Player-driven market activity.
3. Automatic liquidation.

Buying an item adds it to inventory but does not increase demand.

Selling or liquidating an item reduces demand for both of its attributes.

Demand should gradually recover or evolve over time.

Inventory Saturation

Holding too many items with the same attribute should reduce their resale value and/or their likelihood of selling.

For example, owning many GREEN items should make additional GREEN inventory less valuable.

Saturation should affect all unsold inventory sharing that attribute, not just the newest item.

The exact saturation curve remains a tuning decision.

Automatic Liquidation

The primary source of income is automatic liquidation. The player does not manually initiate sales.

Each player message sent advances one tick and triggers one independent liquidation opportunity.

Each customer response received also advances one tick and triggers one independent liquidation opportunity.

Therefore, a completed back-and-forth exchange normally creates two liquidation opportunities.

Each opportunity can result in zero or one item being sold.

The probability of a sale depends on demand and inventory saturation. The sale price is calculated using current market conditions.

When an item sells:

* Cash increases.
* The item is removed from inventory.
* Demand for its color and shape decreases.
* The sale is recorded in the factual event log.

A customer may occasionally return and attempt to buy back an item they previously sold. This is an ordinary negotiation using the same transaction system, with the customer now offering to buy an item the shop owns.

A customer cannot buy back an item that has already been liquidated.

The buyback price may differ from the original sale price.

⸻

4. Days, Closing, and Rent

Each day has a finite interaction allowance.

Both player messages and customer responses consume one tick.

Every tick also triggers a liquidation opportunity.

When the daily allowance is exhausted:

* No new customers arrive.
* The current negotiation may continue.
* The player may finish negotiating or kick the customer out.
* Rent is not charged until the current customer leaves or is kicked out.
* Messages and responses during an ongoing negotiation still consume ticks and trigger liquidation opportunities.

Once the current negotiation ends, the shop closes and rent is deducted.

If the player cannot pay rent, the game ends.

Cash and Bankruptcy

Reaching zero cash does not immediately end the game.

The player may still recover through automatic liquidation or a customer buyback.

However, the player cannot purchase an item they cannot afford.

If the player cannot pay rent when the shop closes, the game ends.

There are no loans in the first version.

⸻

5. Customers

Customers are a finite, persistent roster of named characters.

A weighted appearance system determines which customers are more likely to visit. Some characters should be familiar regulars, while others appear less frequently.

A roster of approximately twelve characters is a reasonable initial target, but the exact roster and weights are tuning decisions.

Customers should be recognizable across visits. Their personalities, financial situations, inventories, and memories persist.

Persistent Customer Traits

Each customer can have:

* Name and identity.
* Baseline personality.
* Negotiation skill.
* Honesty.
* Risk tolerance.
* Financial situation.
* Private inventory.
* Market knowledge.
* Knowledge probabilities.
* History with the player.
* Memories and beliefs about the player.

Visit-Specific Circumstances

A customer’s circumstances can change between visits.

These may include:

* Urgency.
* Patience.
* Financial pressure.
* Available time.
* Motivation to sell.
* Emotional state.
* Reservation price.
* Willingness to negotiate.
* Whether they intend to conceal their motivations.

A normally desperate customer might be relaxed on one visit and extremely impatient on another.

The LLM should distinguish between a customer’s actual internal state and what they communicate. A customer can be genuinely patient, or they can be desperate while pretending to have all day.

Knowledge and Deception

Different customers have different probabilities of knowing:

* What the shop currently owns.
* Current market demand.
* Approximate market values.
* The player’s negotiation history.
* The player’s previous behavior.

Knowledge should be generated for the customer and visit, then remain coherent throughout that visit.

Customers can learn things during a conversation by observing the player’s behavior.

They can bluff, lie, invent competing offers, misrepresent their knowledge, and make incorrect assumptions.

However, the LLM’s dialogue must never change authoritative game state.

Customer archetypes should inform behavior without becoming rigid scripts. Example archetypes include:

* A desperate regular.
* A collector.
* A businessman.
* A strange or unpredictable local.

Not every desperate customer should be easy to exploit. Desperation can also cause impatience, anger, refusal to return, or walking away.

⸻

6. Customer Memory

Customers should learn about the player over repeated visits without requiring the entire game history to be sent to the LLM.

Use three distinct layers of information.

Factual Event Log

An append-only record of what actually happened.

Examples:

* Customer visits.
* Offers made.
* Offers accepted or rejected.
* Items purchased.
* Items liquidated.
* Customers kicked out.
* Customer observations.
* Rent payments.

This record is authoritative and should not be deleted when a customer forgets something.

Customer Memories

What a customer remembers or could plausibly know.

Memories may be incomplete, inaccurate, or become less accessible over time.

Customer Beliefs

What a customer thinks the player’s behavior means.

For example:

* “The owner seems desperate for cash.”
* “The owner always overvalues BLUE items.”
* “The owner dislikes negotiating with me.”

Beliefs may be wrong and should include confidence and supporting evidence references where practical.

Context Construction

Do not send the entire save file or unbounded event log with every model request.

Construct a bounded context containing only relevant information:

* Customer identity and persistent traits.
* Current visit circumstances.
* Private financial and inventory state.
* Current negotiation transcript.
* Relevant memories and beliefs.
* Relevant shop facts filtered by what the customer knows.

Memory retrieval and updates may use the LLM, but should be bounded, validated, and independent of the model provider.

The exact memory retrieval and decay algorithm can be refined during implementation.

Customer-to-customer relationships and rumor sharing are deferred.

⸻

7. AI Model Integration

The initial model provider is NVIDIA NIM.

The first model to test is:

nvidia/nemotron-3.5-super-vl-120b-a12b

The model identifier and provider endpoint must be configurable rather than hardcoded throughout the application.

The API key must remain server-side. It must never be exposed to the browser or included in a save file.

LLM Responsibilities

The model handles:

* Customer dialogue.
* Customer personality and negotiation behavior.
* Offers and counteroffers.
* Acceptance, rejection, and walking away.
* Strategic deception and concealment.
* Customer knowledge and beliefs.
* Memory interpretation and updates.

Game Engine Responsibilities

The engine handles:

* Item properties and ownership.
* Player cash and inventory.
* Market demand and base values.
* Resale pricing.
* Inventory saturation.
* Liquidation.
* Time and daily allowances.
* Rent and bankruptcy.
* Transaction validation.
* Event logging.
* Save and load.

Structured Model Responses

The model should return structured actions alongside natural-language dialogue.

A response should contain at least:

* message: customer dialogue.
* action: the proposed negotiation action.
* offer: the relevant offer amount, when applicable.

Initial supported actions should include:

* counteroffer
* accept
* reject
* walk_away

The application validates every response before applying it.

The model cannot directly mutate protected game state. For example, an acceptance must correspond to a valid current offer and must pass transaction validation.

Testing Fixture

A deterministic dummy customer implementation may exist for tests.

It is strictly a testing fixture. Real gameplay must always use an LLM. The dummy customer must not be available as a player-facing production option.

⸻

8. Interface

Build a browser-based, single-page game.

The interface should be text-first and focused on the conversation.

Main Screen

Display:

* Customer name.
* Conversation history.
* Text input and send button.
* Kick-out button.
* Player cash.
* Current day.
* Ticks remaining.
* Daily rent.
* Compact demand indicators for all six attributes.
* Aggregate inventory counts for all colors and shapes.
* Individual inventory list, including acquisition price.

Use colors and emojis to make the attributes immediately recognizable.

Save and Load

Provide:

* New game.
* Export save as JSON.
* Import/load save from JSON.

There are no accounts or cloud saves in the first version.

A player should be able to download a save, return later, and restore the same game world.

Explicitly Out of Scope for Version One

* Multiplayer.
* Player accounts.
* Cloud saves.
* Shop upgrades.
* Elaborate menus.
* Customer portraits.
* Animations.
* Sound effects.
* Complex visual effects.
* Customer-to-customer relationships.
* Separate selling or buyback minigames.

Prioritize the chat experience. Visual polish can come later.

⸻

9. Save Format

Use a versioned JSON save format.

The save must contain enough information to resume the same world without rerolling random values.

Include:

* Schema version.
* Player cash.
* Current day.
* Shop inventory and individual item records.
* Item IDs, ownership, origin, acquisition price, and event references.
* Market base values.
* Current demand.
* Economy parameters.
* Random number generator seed and state.
* Daily interaction allowance.
* Current closing state.
* Rent and starting configuration.
* Customer roster and appearance weights.
* Customer private inventories and financial state.
* Persistent customer traits and history.
* Customer memories and beliefs.
* Factual event log.
* Current customer and negotiation state, if saving mid-conversation.
* Safe model/provider configuration, excluding secrets.

Save Integrity

Importing a save must:

1. Validate its schema and data.
2. Reject malformed or inconsistent state.
3. Support schema versioning and migration.
4. Restore the same economy and customer state.
5. Restore random number generator state.
6. Resume an ongoing negotiation when possible.

Never save API keys or other secrets.

⸻

10. Technical Architecture

Use a lightweight, conventional browser application with a server-side API boundary for NVIDIA NIM.

Choose the simplest reasonable stack that supports the requirements.

Keep these concerns separate:

Game Engine

Pure, deterministic game logic:

* Economy calculations.
* Demand updates.
* Inventory management.
* Transactions.
* Liquidation.
* Time and rent.
* Bankruptcy.
* State validation.

Customer System

* Persistent customer profiles.
* Visit-specific circumstances.
* Memory retrieval.
* Belief updates.
* Context construction.

LLM Adapter

* Provider configuration.
* Server-side API calls.
* Prompt construction.
* Structured response parsing.
* Validation and error handling.

Persistence

* Versioned JSON serialization.
* Save export/import.
* Schema validation and migrations.

User Interface

* Chat.
* Shop state.
* Inventory.
* Demand indicators.
* Save/load controls.

Keep economy and gameplay tuning parameters centralized. Avoid scattering magic numbers throughout the codebase.

⸻

11. Testing Strategy

Testing is part of implementation, not a final cleanup task.

Every feature must receive tests as it is built.

Follow this exact testing sequence:

1. Unit tests.
2. Feature tests.
3. Integration tests.
4. Final whole-game integration test.
5. Final nondeterministic LLM-versus-LLM playtest.

Unit Tests

Test isolated deterministic logic:

* Item valuation.
* Demand calculations.
* Inventory saturation.
* Liquidation probability.
* Liquidation price.
* Cash accounting.
* Rent deduction.
* Tick advancement.
* Bankruptcy.
* Save validation.
* Random state restoration.

Use controlled inputs and seeded randomness.

Feature Tests

Test complete individual features:

* Buying an item.
* Rejecting an offer.
* Accepting an offer.
* Customer walking away.
* Kicking out a customer.
* Automatic liquidation.
* Demand changes.
* Customer memory updates.
* Customer buyback.
* Closing and rent.
* Save export and import.

Integration Tests

Test interactions between systems:

* LLM adapter and structured response validation.
* Negotiation and transaction engine.
* Transactions and demand.
* Liquidation and inventory.
* Customer memory and context construction.
* Save/load and ongoing negotiation.
* Daily closing and rent.

Use the deterministic dummy customer where appropriate.

Whole-Game Integration Test

Build a deterministic, scripted playthrough using seeded randomness and the dummy customer.

It must exercise:

* New game initialization.
* Customer arrival.
* Negotiation.
* Buying.
* Automatic liquidation.
* Demand changes.
* Customer departure.
* Kicking out a customer.
* Daily closing.
* Rent deduction.
* Save and load.
* Recovery from zero cash.
* Bankruptcy.

Assert expected game state after every action.

This is the main correctness gate for the complete game.

Nondeterministic LLM-versus-LLM Playtest

The final behavioral test must use actual LLM-driven gameplay.

One model acts as the customer and another acts as the player, or equivalent independent agents negotiate against each other through the real game interface.

Use bounded run lengths and cost limits.

Record:

* Model IDs.
* Prompt versions.
* Random seeds.
* Conversation logs.
* Game outcomes.
* Errors and invalid actions.

Evaluate:

* Whether negotiations feel coherent.
* Whether customers behave strategically.
* Whether deception and concealed urgency are plausible.
* Whether the economy is balanced.
* Whether automatic liquidation works as intended.
* Whether customers become repetitive.
* Whether the player can recover from zero cash.
* Whether bankruptcy is clear and fair.
* Whether the game remains playable over extended sessions.

This is a behavioral evaluation, not a replacement for deterministic correctness tests.

⸻

12. Initial Implementation Priorities

Build in this order:

1. Project scaffold and browser interface.
2. Core game state and data structures.
3. Economy and deterministic pricing.
4. Inventory and transactions.
5. Tick system, liquidation, closing, and rent.
6. Customer profiles and negotiation state machine.
7. NVIDIA NIM integration.
8. Customer memory and persistence.
9. Save/load and schema validation.
10. Complete UI integration.
11. Whole-game deterministic playthrough.
12. LLM-versus-LLM behavioral playtest.

Do not start with elaborate customer lore or visual polish. Get a working negotiation loop running first.

⸻

13. Open Tuning Decisions

The following values and algorithms are intentionally not finalized. Keep them configurable and document the chosen initial defaults.

* Starting cash.
* Daily rent.
* Daily interaction allowance.
* Attribute base-value ranges.
* Initial demand ranges.
* Resale formula and coefficients.
* Liquidation probability formula.
* Demand recovery and random fluctuation rates.
* Demand reduction after sales.
* Inventory saturation curve.
* Exact customer roster and appearance weights.
* Whether a customer can visit multiple times per day.
* Maximum items offered per customer visit.
* Exact negotiation action schema and state machine.
* Memory retrieval and decay algorithm.
* Behavior when saving during an in-flight LLM request.
* NVIDIA NIM endpoint and model compatibility.
* Whether each liquidation opportunity is strictly limited to one item sale.

Do not silently hardcode provisional values as permanent design decisions.

⸻

Instructions for the Coding Agent

Treat this README as the current product specification.

* Implement the smallest complete version of the game.
* Preserve the distinction between LLM behavior and authoritative game state.
* Do not let the model control money, prices, inventory, demand, or time.
* Keep tuning parameters centralized.
* Write tests alongside every feature.
* Keep the interface focused on chat.
* Update TODO.md as milestones are completed.
* Update PROGRESS.md after every meaningful work session.
* Record unresolved decisions instead of inventing elaborate mechanics.
* Do not claim a feature is complete until its tests pass.

The first milestone is a playable browser-based negotiation loop backed by a deterministic game engine.
