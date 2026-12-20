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

## Two interface modes and administration
Fantasy Beta is retired. A saved `fantasy-beta` preference is migrated in place to `fantasy`, leaving the character snapshot untouched. Only Modern and Fantasy are selectable. The beta-only entry, layout, hunt dashboard and stylesheet are removed from the deployment; shared historic bundles and translation strings are kept for compatibility with old clients, but cannot activate the retired mode. Old clients must reopen the Mini App to load the current entry.

For the existing administrator account using its main character: Герой → Панель адміністратора. The button opens the original native administration console; no new permission or server-side access is granted. Other accounts do not see the button.

## Server command lane and the Nine Towers campaign
All players in the current Mini App use the same server command endpoint for the 42 alchemy and 730 workshop recipes. The catalog reproduces the live frontend catalog. An operation is computed against the accepted hero snapshot, restricted to the current hero and reset generation, and committed with revision CAS and a bounded receipt history. Pending commands retry with the same UUID; an already-committed result is restored rather than applied twice. Existing local snapshots remain compatible; no database schema or character reset is required. The legacy snapshot write path is still client-authoritative, and combat, gathering and other local gameplay have not been converted to server commands yet. Old clients must reopen the app.
The Nine Towers journal reveals four passages in each of nine sequential chapters based on existing regional hunt counters, with the same 6 normal / 2 elite / 1 boss milestones and rank/level access. Existing progress counts; rewards stay on the original claim path. No extra reward can be obtained by rereading the story.

## Server commands — mining, equipment and smithing
The same per-hero CAS command lane is now used for all eleven mining veins, all three native mining expedition durations (start, claim, early exit), purchase of pickaxes and retorts, local equipment/unequipment, locks, individual local sale/disassembly, and the original +0…+25 smithing formula. A failed smithing roll is a committed command with a negative gameplay outcome (not a rejected transaction), so the price and downgrade are saved once and cannot be rerolled on retry. Local item ids are resolved against the accepted snapshot; locked, clan-bound and server-owned items cannot be consumed by the local disposal or forge commands. The existing server-owned item API remains separate. Mining quest and achievement counters are committed with the resource reward. All new actions synchronize the full accepted snapshot before the command, including regenerating energy omitted from the normal autosave progress signature. Catalogs and rates are retained from the current native client.
Verification: pure transition and SQLite CAS tests, all eleven veins, expedition lifecycle, tool purchase, local equipment/disposal, protected stack and failed upgrade; browser checks in both Modern and Fantasy for manual mining, equip, +1 smithing; existing alchemy and planner flow. Legacy save compatibility remains; this is not yet a fully server-authoritative engine. Fishing, premium mass disposal, combat, and other local mechanics still need separate migration.
