# Agent Note: sync the expert capability surface with agency-agents 1.4.5

Status: implemented

English | [中文](2026-12-09-expert-capability-1-4-5-sync.zh.md)

## Problem

The built-in expert package was ported from `@michengai/dsh-agency-agents` on 2026-11-25 and then extended in this repository with the summon pin, the SDKWork catalog overlay and per-expert model selection. Upstream has since published v1.4.5 (main `80e3689`, 2026-12-08): it added a Chinese/English description pair to three roster entries, completed its eight-locale UI pass, and re-verified the host against DeepSeek Harness `0.2.3-alpha.4`.

The SDKWork product keeps its own market page and composer, so "sync the latest upstream" cannot mean copying the upstream panel. The open question is which parts of the upstream release belong in this integration: the expert capability and its data, or also the upstream presentation.

## Decision

The expert capability and its data track upstream `v1.4.5`; the SDKWork interface stays exactly as it is. This is a functional alignment, not a UI port.

- **Roster data is upstream's.** The three entries upstream changed in 1.4.5 carry a Chinese description and an English `descriptionEn` in the bundled English assets and in the generated `src/client/roster.ts` (`engineering-knowledge-graph-engineer`, `research-synthesist`, `specialized-master-plan-architect`). The English and Chinese asset trees are now byte-identical to upstream v1.4.5, so every reader — the Host persona loader, the settings gallery and the market's bundled fallback — describes the same expert the same way.
- **The Host capability set is current through 1.4.5.** 1.4.0/1.4.1 added per-task model and reasoning selection, PTC/step-scoped tool discovery and deduplicated tool-lookup diagnostics; 1.3.0 added the native Agent Team path; 1.3.1 localized the creation workflow; 1.2.32 raised the brief budget and made `summonTaskMaxChars` authoritative for both the tool description and the validator. All of those are present in this package, and 1.4.2 through 1.4.5 contain no further Host code change (1.4.4 only re-verifies the host version; the rest are panel UI).
- **The upstream UI passes are deliberately not carried.** The compact picker (1.4.2), the mobile popover geometry (1.4.3) and the eight-locale panel dictionaries (1.4.5) belong to the upstream panel, which this product does not mount. The market page, the composer chip and the `@` picker keep their current interface; only behavior that changes what an expert can do is in scope.
- **The DSH seams stay explicit.** `sdkwork_list_experts`, the single/batch summon tools, the three team tools and the four create-with-AI tools register through `ctx.tools.register`; the summon and team prompt sections register through `ctx.systemPrompt.section`; children start through `ctx.subagents.startActivation`, the per-session settings live in the `sdkwork-experts` namespace, and native teams resolve through the `agentTeams`/`subagents` service pair. A capability regression boots the real `apply` with a fake Cordis context and exercises those seams rather than testing the panel.

## Alternatives considered

**Copy the whole upstream release, UI included.** The upstream panel, its popover geometry and its copy are not the product this repository ships; replacing the market page and composer with them would discard the SDKWork navigation, catalog overlay and summon chip for no capability gain.

**Freeze at 1.4.1 and treat 1.4.5 as UI-only.** That misses the three roster descriptions: the bundled fallback and the settings gallery would keep showing an English-only description for a Chinese host, which is expert content, not chrome.

**Replace the Host half with the upstream source verbatim.** The upstream source names its tools without the `sdkwork_` prefix and carries no SDKWork catalog overlay, summon pin or settings compatibility layer; a verbatim copy would break every market, IM and OpenMausBot consumer that calls the current tools.

## Consequences

- Every bundled expert now has an English description in the English asset tree and a Chinese description in the Chinese tree; the three previously English-only entries no longer fall back to the wrong language.
- The functional surface is pinned by one capability suite: team list/get, three-member team summon, batch summon with a partial failure, custom-expert and team proposal storage, native Agent Team resolution, plus the existing single-summon, model-selection and pin suites.
- The interface does not move: no market, composer, picker or settings layout is touched by this sync.
- Future upstream UI releases remain out of scope unless they change what an expert can do; future roster, prompt or tool releases are expected to update the assets and `roster.ts` together, as this note does.
- Verification: `expert-capabilities.host.spec.ts` covers the capability matrix; the existing `summon-expert.host.spec.ts`, `model-selection.host.spec.ts`, `summon-binding.host.spec.ts`, `summon-chip.client.spec.tsx` and `apply.client.spec.ts` cover the summon, model, pin and market hand-off; the asset trees compare byte-for-byte with upstream v1.4.5.

## Related

- [Ship the expert market as a first-party package](../architecture/2026-11-25-expert-market-first-party.md) — owns the package this note syncs and the submodule removal it replaced.
- [Summon an expert from its market card](2026-11-30-expert-card-summon.md) — owns the summon pin and chip whose Host gate this sync keeps.
