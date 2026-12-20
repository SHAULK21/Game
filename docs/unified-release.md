# Aethelgard — unified journey follow-up

The five navigation hubs now lead to the real recipe, gear and trade workflows. The preparation view reads the 42 alchemy and 730 workshop recipes from the shipped game rather than duplicating recipe data. Only recipes appropriate for the current hero class are offered. Pinning a recipe persists in the hero's normal save; market suggestions account for the materials allocated to that plan. The pin is advisory, not a new inventory lock. Existing inventory locks no longer clear automatically. Gear comparison uses the game's item-stat function; it is a per-slot comparison, not a complete combat simulator.

The price endpoint separates the immediate resident price (Kyiv daily demand) from estimated player-market price (recent comparable completed sales first, active offers second, estimate last). The quote is informational, not a guaranteed sale. No player balance or progression has been reset.

Reward receipts now cover clan goals/chests/raid/hunt/wild claims, special quests, seasons and mentorship in addition to coop, duel and horde. Acknowledgement is verified against the saved snapshot. Old clients retain compatibility. The client-side save remains an architectural limitation: this does not replace the entire combat and inventory engine with a server-authoritative implementation.

Defense and potion values were aligned across the applicable battle modes; individual modes retain their existing balancing rules. Protected or server-held stacks are excluded from native recipe consumption, rod upgrades and automatic potion selection.

## Verification
- `node tests/journey.mjs` — progression, shared rules, concurrent saves, reset generations, reward receipts, recipe stock/reservation and price estimates.
- Browser mock: recipe selection, actual alchemy crafting, protected stack, pinned recipe, actual equip, market estimate, 340px width.
- Existing duel/horde, reward and trade regression tests.
- The repository contains prebuilt frontend assets, so changed bundles have new immutable URLs; the original assets remain available for existing clients.
