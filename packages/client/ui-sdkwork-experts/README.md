---
description: "SDKWork expert market: the built-in 410-expert roster and five expert teams. Host half: bundled persona library, sdkwork_list_experts/sdkwork_summon_expert/sdkwork_summon_experts and the expert-team tools, the create-with-AI proposal tools, the subagent provider and the sdkwork-experts settings namespace. Browser half: the keyed market panel (expert gallery, expert teams, enable/disable management), the 设置 → 专家 page, the composer @ picker and the task-recommendation bar."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-experts

English | [中文](README.zh.md)

## Summary

This package is the SDKWork implementation of the expert capability. It ships the 410 domain experts and the five built-in expert teams of The Agency roster, exposes them to the model as summonable specialists, and draws the library surface a person enables and manages them in (the market tab's cloud catalog is drawn by `ui-sdkwork-markets` over the same `sdkwork-agents` catalog):

- **Host half** — reads the bundled persona assets (`assets/agency-agents`, `assets/agency-agents-zh`), publishes the expert and team libraries, registers the `sdkwork_list_experts`, `sdkwork_summon_expert`, `sdkwork_summon_experts`, `sdkwork_list_expert_teams`, `sdkwork_get_expert_team` and `sdkwork_summon_expert_team` tools, the `sdkwork_propose_custom_expert` / `sdkwork_propose_expert_team` drafting tools and their editor-opening tools, the `## SDKWork expert mode` prompt section, the per-session expert pin with its `sdkwork-experts:summon` section, and the `sdkwork-experts` settings namespace that stores the enabled roster, custom experts and custom teams.
- **Browser half** — registers the keyed `sdkwork-experts` `main` panel (the expert gallery with its divisions, the expert teams, the create-with-AI entries and the enable/disable management), the sidebar row, the 设置 → 专家 page, the composer `@` picker, the task-recommendation bar, and the summoned expert-or-team chip in the composer tool row beside the permission control with the expert's card avatar (or team glyph) and name. The composer mounts no standing expert entry: a selection becomes visible there only after it is summoned, and `AgentsButton` stays exported for a composition that wants the picker inline.
- **Remote half** — `src/remote.ts` publishes the `sdkworkExperts` Typert namespace the browser half reads the catalog, enabled list, personas and teams through, plus the `setSummoned` / `getSummoned` pin the market writes and the chip restores.

The package is first-party. It was previously pinned as the `plugins/sdkwork-dsh-agents` submodule (the `@michengai/dsh-agency-agents` mirror); this package is that implementation built by this repository, so its `lib/` is this build's output instead of a committed upstream artifact.

The Host capability set and the upstream-derived roster track upstream `@michengai/dsh-agency-agents` `v1.4.5` (2026-12-08): the expert tools, prompt sections, per-task model selection, native Agent Team path and creation workflow follow that release. SDKWork-authored education experts are maintained in `sdkwork-specs` and mirrored into both English and Chinese persona trees here, so they use the same frontmatter, division registration and local catalog loader as every upstream expert. The market page, composer chip and `@` picker are this product's own interface and are not a port of the upstream panel.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>

## Use this package

Mount the package as the two web-app rows in `packages/bundle/web-app/cordis.patch.yml`: `sdkwork-experts-remote` (`@deepseek-ai/dsh-client-ui-sdkwork-experts/remote`) registers the Typert namespace, and `sdkwork-experts` (`@deepseek-ai/dsh-client-ui-sdkwork-experts`) mounts both halves with `config.entryLocation: both`. The bundle declares the dependency, and `ui-sdkwork-markets` embeds the registered `sdkwork-experts` `main` panel as the Experts tab's market chip.

Every identity the package publishes carries the `sdkwork` marker: the row ids, the settings namespace, the `sdkworkExperts` Typert namespace, the `sdkwork_*` tool names, the `sdkwork-experts:*` prompt sections and the panel key. This package and the third-party `@michengai/dsh-agency-agents` plugin are the same feature from different owners, and the loader mounts every row a composition declares, so a shared id would let one implementation's tools, settings section or panel displace the other's. A profile that installs that plugin keeps its own `agency-agents` rows exactly as published and runs both side by side.

Disabling the `sdkwork-experts` row removes the tools, the prompt section, the settings page, the composer `@` picker, the recommendation bar and the panel in one step; the market tab then shows its unavailable notice. The enabled roster, custom experts and custom teams stored under `$DSH_HOME` survive the row's return.

`config.root` points the persona library at an external checkout of The Agency roster instead of the bundled assets; `config.divisions` narrows the divisions that load, `config.provider` selects the subagent provider (`spawn` by default), and `config.maxDepth` bounds team nesting.

<a id="understand-the-implementation"></a>

## Understand the implementation

- `src/index.ts` — the Host half: resolves the catalog root, walks the persona markdown under `assets/agency-agents{,-zh}`, builds the expert library over the `sdkwork-experts` settings namespace, creates the team library, the summon-pin registry and the proposal registry, registers the six summon/team tools plus the four create-with-AI tools, and contributes the `## SDKWork expert mode` and `sdkwork-experts:summon` prompt sections plus the `sdkwork:summoned-expert` runtime-context entry. Summoning starts a subagent through `ctx.subagents`; the child receives the expert persona as a scoped `deployment:persona-prefix` section and a tool denylist on `agent/created`, so the parent session's persona is untouched.
- `src/summon-binding.ts` — the per-session expert/team pin: bounded, validated, and the source of the `sdkwork-experts:summon` paragraph that tells the model to delegate a pinned conversation's task-bearing messages to the pinned expert or expert team, and of the `sdkwork:summoned-expert` identity line that makes the pinned selection the conversation's speaking identity for greetings and identity questions. A pinned team bypasses the team enabled-roster gate for that conversation, mirroring a pinned expert.
- `src/expert-library.ts` — the roster merge: the read-only bundled experts plus the settings-stored custom experts, the enabled list, name-conflict detection, and revision-checked writes.
- `src/team-library.ts`, `src/team-contract.ts`, `src/team-engine.ts`, `src/team-runtime.ts` — the expert-team aggregate, the coordinator prompt assembly, and the two execution engines (`subagent` and `native`), including the native-teammate registration path.
- `src/creation-tools.ts`, `src/creation-contract.ts` — the staged create-with-AI proposals (`sdkwork_propose_custom_expert`, `sdkwork_propose_expert_team`) and their validation-before-persist flow; the package contributes no confirmation card of its own, so the editor tools open the host card and the market panel's editors.
- `src/remote.ts`, `src/remote-contract.ts` — the `sdkworkExperts` Typert host service and its strict invocation descriptors: catalog, custom-expert CRUD, enabled list, persona prompt, team CRUD, and the `setSummoned` / `getSummoned` pin. `src/client/remote.ts` is the browser-side contribution the panel mounts.
- `src/settings-compat.ts`, `src/settings-memory.ts` — the settings namespace compatibility layer, the legacy-settings import, and the local entry-location state.
- `src/subagent-registry.ts` — the child-agent registry that re-applies persona scoping and the tool denylist after a restart, with a bounded on-disk record flushed on teardown.
- `src/client/index.ts` — the browser half: the keyed `main` panel, the gallery and division filters, the teams surface, the editors, the settings page, the sidebar row, the composer `@` picker, the recommendation bar and the summoned expert/team chip registration in `conversation.input.left`.
- `src/client/summon-store.ts`, `src/client/summon-chip.tsx` — the pin the market writes and the composer chip that shows it: the store keeps the Host's answer, serializes writes so quick consecutive summons merge instead of overwriting each other (experts accumulate; a new team replaces the previous team), the chip draws the expert's card avatar or the team glyph and name, and its hover/focus cross removes the selection from the conversation. A refused bind rejects with the Host's reason so the market can toast it.
- `src/client/roster.ts` — the generated roster index (slug, English name, emoji, division, both descriptions) the gallery filters without loading every persona body.

<a id="model-experience"></a>

## Model Experience

### Expert tools and prompt section

#### What the model sees

The package registers `sdkwork_list_experts`, `sdkwork_summon_expert`, `sdkwork_summon_experts`, `sdkwork_list_expert_teams`, `sdkwork_get_expert_team` and `sdkwork_summon_expert_team`, plus the create-with-AI drafting tools `sdkwork_propose_custom_expert`, `sdkwork_propose_expert_team`, `sdkwork_open_custom_expert_editor` and `sdkwork_open_expert_team_editor`. It also contributes the `## SDKWork expert mode` prompt section, which names the expert roster concept, the enablement rule, the summoning contract and the two-step create flow. When the reader summons an expert or an expert team from the market card, a second section, `sdkwork-experts:summon`, names that selection and states that every task-bearing message in the conversation is delegated to it with `sdkwork_summon_expert` (`sdkwork_summon_experts` when several experts are pinned) or, for a pinned team, with `sdkwork_get_expert_team` followed by `sdkwork_summon_expert_team`. The same paragraph makes the pinned expert the conversation's speaking identity: greetings, "who are you" and other non-task messages are answered in the expert's voice with its name and professional focus, never as the DeepSeek Harness coding agent or the root agent `lead`, and those messages are not summoned. The identity rule is repeated as the `sdkwork:summoned-expert` runtime-context entry beside the root-agent identity line, so the two statements about who is speaking arrive in the same snapshot. A pinned expert bypasses the enabled-roster gate for that conversation, so a summon keeps working while the market's enable write is still in flight or was refused. `sdkwork_list_experts` returns division-grouped names and descriptions, never persona bodies; a persona body (up to 20,000 characters) is read only when an expert is actually summoned.

The three summoning tools also accept per-task model options: `sdkwork_summon_expert` takes `provider`, `model` and `reasoning_effort`, `sdkwork_summon_experts` takes them as batch defaults plus per-entry overrides, and `sdkwork_summon_expert_team` takes team defaults plus a `member_models` list. Omitting them keeps the child on the conversation's model, which is the default the prompt section states. An explicit route is only accepted when the host authorizes it: the provider must support `agentOptions`, `provider`/`model` must arrive as a pair, `reasoning_effort` needs both, and the route must appear in the host's subagent model-selection policy (or equal the parent route when no policy is active). Failures name the reason instead of silently falling back. When the host exposes `list_subagent_models`, the prompt section tells the model to look up authorized routes first; otherwise that guidance is not emitted, so a host without model selection is never asked to use a tool it does not have.

#### Token effect

The `## SDKWork expert mode` section is deterministic per locale and is assembled once per session, so it adds a fixed block on every turn of a session whose preset keeps the row. `sdkwork-experts:summon` contributes nothing (an empty section) while the conversation has no pin, and one short paragraph naming the pinned expert or team while it has one; `sdkwork:summoned-expert` likewise contributes no runtime-context text without a pin, and one sentence with a pin. The ten tool declarations add their JSON schemas on every turn, including the optional model fields. A summon starts a child session whose first request carries the expert persona as a scoped prompt section, so the persona cost lands on the child's context rather than the parent's.

#### KV Cache effect

The prompt sections and tool schemas are stable for a given locale, enabled roster and pin set, so they sit in the cached prefix. A settings write that changes the enabled list or adds a custom expert changes the section text and the `sdkwork_list_experts` result vocabulary, which invalidates the prefix from that point; pinning or removing a summoned expert or team rewrites only the `sdkwork-experts:summon` paragraph, so the prefix is invalidated from that section onward. A pin change also changes the runtime-context snapshot once, which appends one superseding context message and leaves the snapshot untouched for every unpinned conversation. The model-options guidance is appended only when `list_subagent_models` is visible to the agent, so a host that gains or loses that tool moves the section once. The package does not otherwise rewrite provider requests mid-session.

## Known Limitations and Deferred Work

- **The data plane belongs to `sdkwork-agents`.** The roster, categories, teams, curated collections and the per-expert display statistics are initialized from `sdkwork-specs` and owned by `sdkwork-agents` (one managed agent per expert, plus the expert-team, persona, display-profile and collection tables). The Host half accepts an ingested overlay over the `sdkworkExperts` Remote (`syncSdkworkCatalog`, `syncSdkworkPersonas`): once the market page pushes the Agents catalog, the ingested experts, teams and personas replace the bundled roster and the bundled assets remain the offline fallback; a composition that mounts this package without that page keeps the bundled roster. The `syncSdkworkCatalog` wire bounds the batch and requires object rows; whether a row satisfies the DSH expert and team contracts is the overlay's decision, because the catalog is authored upstream and drifts from those bounds on its own schedule — one row outside them is skipped and reported as not accepted, instead of failing the sync that also carries the experts and personas.
- **The market tab's gallery is not in this package.** The Experts tab's cloud catalog — the curated shelf, 专家 / 专家团, the division chips, the 综合 / 最热 / 最新 sort and the card grid — is drawn by `ui-sdkwork-markets`' `ExpertsCatalogPage` over the same catalog. This package keeps the `@` picker, the six summon tools, the team engine, the settings page and its `main` panel. The reference design's curated collections and usage statistics are now served by the `sdkwork-agents` catalog, so nothing here has to fabricate them.
- **The upstream operator links are neutralized.** The settings page's project/feedback buttons point at the SDKWork site rather than the third-party repository, because this package is the SDKWork implementation of the market.
- **Video/media cover art is not generated.** Expert cards use the bundled portrait pool rather than generated per-expert artwork.
- **Per-task model selection is host-gated.** The summon tools accept model options, but a deployment must enable subagent model selection and allow routes under Settings → Plugins → Subagent; until then only the parent route is accepted and the prompt section omits the route-discovery guidance.
