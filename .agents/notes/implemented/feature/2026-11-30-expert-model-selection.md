# Agent Note: port the upstream per-task model selection for experts and teams

Status: implemented

English | [中文](2026-11-30-expert-model-selection.zh.md)

## Problem

This fork was ported from the upstream `@michengai/dsh-agency-agents` `1.3.x` line. Upstream then published `1.4.0` and `1.4.1`: `1.4.0` added per-task model and reasoning selection for single experts, expert batches and expert teams, and `1.4.1` adapted the plugin to DeepSeek Harness `0.2.3-alpha.3` (step-scoped tool visibility, PTC mode, prompt step forwarding). Our checkout of the upstream source now sits at `v1.4.1`, so the two genuinely differ: a reader asking "does the SDKWork expert plugin match the upstream package?" had to be answered "it matches 1.3.2, not the current release". The features that differ are model-facing — `summon_expert`, `summon_experts` and `summon_expert_team` accept no model route, and the prompt never mentions `list_subagent_models` — so staying behind is visible to the model and to anyone who asks for a cheaper model in chat.

## Decision

The fork takes the upstream `1.4.1` host delta as its source of truth, adapted only where this repository's conventions and the SDKWork identity require it:

- **`src/model-selection.ts` is ported as one module.** It normalizes a raw `{ provider, model, reasoning_effort }` request, merges batch defaults with per-entry overrides and team defaults with `member_models`, reads the parent route through the host's `parentAgentOptionsForDelegation` (falling back to the agent's own options), and resolves a child route only when the host authorizes it: the provider must advertise `agentOptions`, `provider`/`model` must pair, `reasoning_effort` needs both, and the route must appear in the host's subagent model-selection policy — or equal the parent route when no policy is active. A route is preflighted through `llm.resolveCallConfig` with a hot-swap check, and an omitted request short-circuits to `undefined` so a plain summon keeps inheriting the conversation model.
- **The three summon tools carry the options.** `summon_expert` gains `provider`/`model`/`reasoning_effort`; `summon_experts` gains batch defaults plus the same three per entry; `summon_expert_team` gains team defaults plus `member_models`. Team member routes flow into both engines: the subagent engine passes `agentOptions` to each member run, and the native engine passes it to `startActivation` and reports, instead of silently ignoring it, that a reused native teammate keeps its creation-time model.
- **The prompt guidance is conditional on the host tool.** `agency:experts` and `agency:teams` append the "look up authorized routes with `list_subagent_models` before passing model options" sentence only when that tool is visible to the calling agent, resolved through the new `isHostToolVisible` helper (which understands both the three-argument `tools.get` of older hosts and the two-argument `get`/`registered` of `0.2.3-alpha.3`, and warns once per unexpected lookup failure). A host without model selection is never told to call a tool it does not have.
- **Tool visibility is one helper.** `resolveTeamEngine`'s native-readiness probe now asks `isHostToolVisible` instead of reaching into `agent.ctx.tools.get`, so team mode and the prompt guidance agree on what the agent can see.
- **The eight supported locales carry the new copy.** Ten host error keys (zh/en plus the existing pt/es host sets) and fourteen team keys per team locale explain each refusal — a missing pair, a disallowed route, an invalid host policy — instead of surfacing a raw error.
- **`@deepseek-ai/dsh-subagent` becomes a real dependency.** `parentAgentOptionsForDelegation` is a pure host helper, so the package declares the peer as a dependencies-only safe export (`parentAgentOptionsForDelegation` in the repository's dependency policy) rather than duplicating the host's route rules or claiming singleton identity it does not need.

## Alternatives considered

**Stay on the 1.3.x line.** That leaves the fork unable to answer "aligned with the current upstream", and it ships a summon contract that cannot honor a user's explicit model request — the one capability 1.4.0 added.

**Reimplement the route rules locally.** The authorization rules (allowed routes, parent fallback, preflight, provider capability) are the host's. A local copy would drift with every host release and would let this package accept a route the host then refuses. The host helper plus its policy is the only reading that stays correct across host versions.

**Declare the subagent peer in `peerDependencies`.** Peer edges exist for shared identity and module state. `parentAgentOptionsForDelegation` is a stateless helper, so the dependency policy classifies it as a safe host export; a peer edge would additionally duplicate the package in every profile for no benefit.

**Emit the model-options guidance unconditionally.** A host without subagent model selection has no `list_subagent_models`; instructing the model to call it produces a failed tool call on every model-discussion turn. Visibility, not locale, decides.

**Silently fall back to the conversation model when a requested route is refused.** That is the failure mode 1.4.0 explicitly rejected: the user asked for a model and would silently get another.

## Consequences

- An expert or team summon can now run on a chosen provider/model/reasoning effort, and an omitted request keeps the current behavior of inheriting the conversation model.
- A refused route names its reason in the caller's language (pair required, route not allowed, host policy invalid, provider changed during preflight, provider lacks `agentOptions`), and only proceeds when the host authorized it.
- Native teammates that were already running keep their creation-time model; the dispatch result now says so instead of implying the override applied.
- The model-options sentence joins the cached prompt prefix only when `list_subagent_models` is visible, so gaining or losing that tool moves the section once; the rest of the prompt is unchanged.
- The repository dependency policy gains one classification (`@deepseek-ai/dsh-subagent#parentAgentOptionsForDelegation`), and this package declares the peer as a dependencies-only edge.
- Verification: `tests/model-selection.spec.ts` ports the upstream 13-case suite (request normalization, batch and team merging, parent option reading, policy authorization, preflight and hot-swap). `tests/summon-expert.host.spec.ts` boots the real Host `apply` over the bundled roster and proves the loop the product calls 召唤: the ten tools and three prompt sections register, `summon_expert` starts one child activation for the named expert (`delivery: 'caller'`, the expert's label and task prompt, no `agentOptions` when the caller asked for none), its answer comes back as the tool result, a failed child surfaces as a failure instead of an answer, an unknown or disabled expert and a half-specified model pair start no child, and an authorized route reaches the child while an unauthorized one does not. The full `markets + experts` run is green; `tsc -b` passes for the package's host and client projects; `pnpm --filter @deepseek-ai/dsh-client-ui-sdkwork-experts run bundle` emits both entries; `verify-package-dependencies` reports 176 packages matching the policy.
- Still upstream-owned: the release cadence. A future upstream release needs the same delta review; nothing here pins the fork to a version automatically.

## Related

- [Ship the expert market as a first-party package](../architecture/2026-11-25-expert-market-first-party.md) — the port this note brings current.
- [Summon an expert from its market card](2026-11-30-expert-card-summon.md) — the summon surface whose tools now accept routes.
