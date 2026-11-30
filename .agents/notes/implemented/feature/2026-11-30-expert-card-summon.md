# Agent Note: summon an expert from its market card

Status: implemented

English | [中文](2026-11-30-expert-card-summon.zh.md)

## Problem

The Experts tab's card grid could only "use" an expert: the action enabled the slug in the built-in expert package and then sent a bare `@<name>` as a new conversation's first message. That mention names the expert but carries no task, so the package's summon contract had nothing to delegate and the lead model had to ask the reader what the expert should do. The capability the product actually sells — 召唤, the word the composer button and the team card's 召唤专家团 already use — was not reachable from the card that presents the expert, and a 召唤 that vanishes the moment it starts (because it is a sent message) gives the reader nothing to look at, remove, or scope.

The catalog also had two maintenance gaps behind it. `sdkwork-specs`' catalog generator still read the built-in team copy from `src/team-contract.ts`, which this repository moved to `src/locales/team-descriptions.ts`, so the drift check could not run at all: the data plane's alignment with the package was unverifiable. The package's settings panel narrowed the host locale to the agency subset before passing it to the summary label, which dropped the ru/ja/fr/de plural forms that label selects with `Intl.PluralRules`.

## Decision

An expert card's primary action is **召唤专家**. It enables the expert, opens a fresh conversation, and pins the expert to that conversation. The pin — not a sent message — is the summon:

- **The Host keeps the pin.** `src/summon-binding.ts` owns a bounded, validated map from session id to at most eight `{ slug, name }` experts. The browser writes it over the `agencyAgents` Remote (`setSummoned`, `getSummoned`), so the pin lives where prompt assembly can read it.
- **A new prompt section delegates.** `agency:summon` (order 119) contributes nothing while the conversation has no pin, and otherwise names the pinned expert and states that every task-bearing message in that conversation is delegated to it with `summon_expert` (`summon_experts` when several are pinned). It also says which messages stay with the lead — greetings, questions about the expert itself, anything that is not a task — that a user-added pin is not the model's to add, and that an explicit expert name in the message wins.
- **The composer mounts no standing expert entry.** The plugin no longer registers the picker in the composer tool row: the composer stays clean until an expert is summoned, the Experts tab is the summon surface, and the `@` picker remains the in-conversation way to name one. `AgentsButton` is still exported for a composition that wants the picker inline, but this product does not mount it.\n- **The chip is the visible state.** `src/client/summon-store.ts` keeps the Host's answer, and `src/client/summon-chip.tsx` renders it in the composer tool row (`conversation.input.left`), beside the permission control. The chip carries the expert's name with a leading cross; the cross removes the expert from the conversation, which drops the pin and the delegation with it. The chip hydrates from the Host on mount, so a reloaded composer describes the conversation rather than this tab's memory, and a refused write leaves the chip exactly as it was.
- **The market only asks.** `ui-sdkwork-markets` enables the expert, opens the conversation and calls the package's `agencyExpertSummon` client service; it draws no chip and owns no pin. A composition without the package (its rows switched off) falls back to the older hand-off — the conversation opens with the expert's mention — rather than claiming a pin nothing owns.
- **The task is typed in the composer.** The brief dialog is gone: with the expert pinned and shown beside the composer controls, the reader writes the task where they always write and sends. Sending no longer happens on the card's behalf.

The data bridge now reads the package's current layout. `sdkwork-specs`' generator loads `TEAM_DESCRIPTIONS` and `TEAM_CONSTRAINTS` from `src/locales/team-descriptions.ts` when that module exists and falls back to `team-contract.ts`, so restructuring the package's dictionaries cannot silently disable the drift check again. `sdkwork-agents`' seed generator normalizes line endings on every read, because a Windows checkout materializes the committed LF seeds as CRLF and the byte comparison reported drift that did not exist. The settings panel now receives the raw host locale (`getRawLocaleActive()`, falling back to `document.documentElement.lang` then `en`), restoring the plural forms the summary label needs.

## Alternatives considered

**Collect a task brief in a dialog and send it immediately.** That was the first shape of this action, and it makes the summon a single irreversible message before the reader has written anything: the expert arrives with "review this" even when the reader wanted to ask a follow-up question first. It also leaves no state to show or remove, which is exactly what the chip is for.

**Insert the expert reference into the draft and let the host's inline chip be the display.** The inline chip lives inside the text surface, above the tool row, and removing it means editing the message. The product asks for the expert beside the permission control, as a control over the conversation rather than a word inside the next message.

**Keep the pin in client state only.** A reloaded or reopened composer would then lose the chip while the conversation's prompts still delegated — the display and the instruction would disagree. The Host has to own the pin because the Host assembles the prompt, so the browser reads it back.

**Prepend the mention at send time from the client.** A browser plugin cannot intercept the composer's submit, and injecting the mention into the draft up front is the inline chip again. The model has to be told by a prompt section, and its authority is the Host.

**Store the pin in the `agency-agents` settings document.** Settings are durable deployment data; a pin is live composer state that ends with the conversation. Writing it there would survive restarts as stale delegation.

## Consequences

- A summon now has a durable-until-removed state the reader can see and undo, and the delegation paragraph exists only while that state does. Which expert handles the conversation is answerable at a glance and per conversation.
- Pinning or removing an expert rewrites only the `agency:summon` paragraph, so the cached prefix is invalidated from that section onward. A conversation without a pin pays nothing for the section.
- The pin is process-local: a restart drops the pin and the chip with it, and the conversation returns to the lead. Making it durable would put transient composer state into a deployment document, which this decision rejects.
- A summon degrades without the expert package: the conversation still opens with the expert's mention, but no chip appears and nothing delegates. The page never fabricates a pin it cannot own.
- Every expert card advertises a visible primary action; the hover-revealed 立即体验 moved into the detail dialog, so the card footer no longer hides its only action until a pointer arrives.
- The catalog's data plane is verifiable again: `sdkwork-specs` `expert-catalog:check` reports 331 experts across 22 divisions and 5 teams with no drift, and `sdkwork-agents` `check:expert-catalog` verifies 331 experts, 22 divisions, 5 teams, 15 members, 6 collections, 331 market profiles, and both locale seed sets against the manifest. A Windows checkout no longer fails the seed check on line endings alone.
- Verification: `summon-binding.spec.ts` covers the Host pin (replace, dedupe, cap, invalid input, defensive copies) and the section text for zero, one and several experts; `summon-chip.client.spec.tsx` covers the chip, its restore from the Host, the cross that removes the expert, a refused write that leaves the chip, the store's merge semantics, and a slow read that must not undo a newer pin; `summon-expert-action.client.spec.ts` covers enable → open → pin and every fallback; `experts-catalog-page.client.spec.tsx` covers both card and dialog summon actions; `markets-page.client.spec.tsx` covers the page handing the summon through. `packages/bundle/web-app/tests/built-in-expert-market.spec.ts` still pins the package, its panel key and the two composed rows.
- Not owned here: subject tags for the 331 experts. The upstream roster and the regenerated catalog carry none, so the card keeps falling back to the division as its subject chip rather than inventing tags.

## Related

- [One cloud expert catalog for the Experts tab](2026-11-28-expert-market-one-cloud-catalog.md) — owns the catalog and the card action this note extends.
- [Ship the expert market as a first-party package](../architecture/2026-11-25-expert-market-first-party.md) — owns the package the card summons through.
