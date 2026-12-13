# Agent Note: the summoned expert speaks for the conversation

Status: implemented

English | [中文](2026-12-13-summoned-expert-speaks-for-conversation.zh.md)

## Problem

A market card's 召唤专家 presents the conversation as that expert: the composer shows the expert's chip beside the permission control, and the prompt section delegates every task-bearing message to it. Identity did not follow. Asking 你是谁 in a freshly summoned conversation produced the lead's own introduction — an AI coding agent on DeepSeek Harness, the root agent named `lead` — which contradicts the expert the reader just chose and the chip the composer is showing.

Two model-facing facts caused it. The `sdkwork-experts:summon` paragraph listed greetings, questions about the expert, and other non-task messages as messages that "stay with the lead" and are answered "yourself", so the section told the model to speak as the lead. And the root-agent identity line arrives as a runtime-context snapshot — a user-role reminder placed beside the reader's message — while the summon paragraph is a system-prompt section placed thousands of tokens earlier, so the harness identity was both repeated and closer to the question.

## Decision

The summon pin owns the conversation's speaking identity, and two model-facing channels state it. Both contribute the empty string while the conversation has no pin.

- **The section states the identity.** `sdkwork-experts:summon` (order 119) says the model is speaking as the pinned expert: who-you-are questions, "what can you do", and greetings are answered in the first person with that expert's name and professional focus, and never as the DeepSeek Harness coding agent, the root agent `lead`, or a general assistant. Mentioning the platform is reserved for a question about the platform itself. Delegation is unchanged — task-bearing messages still run through `sdkwork_summon_expert` (`sdkwork_summon_experts` when several are pinned) — and non-task messages are answered in the expert's voice without starting a child run.
- **The runtime context repeats it beside the conflicting line.** The package registers the `sdkwork:summoned-expert` runtime-context entry at `SUBAGENT_DELEGATION + 1`, one position after the `subagent:identity` entry that names the root agent. Both statements about who is speaking then arrive in the same snapshot, and the pinned one is the later statement. The entry carries identity only; the delegation contract stays in the section.
- **An unpinned conversation is untouched.** Empty section text and empty context text both render to nothing, so the prompt and the runtime-context snapshot of a conversation without a pin are byte-identical to what they were.
- **Names are literal.** Expert display names are user and catalog data, so both contributions set `interpolate: false`; a brace group in a name can no longer be read as a prompt-variable reference and fail assembly.
- **The pin flow is unchanged.** The market still enables, opens the conversation and writes the pin through the `agencyExpertSummon` client service, and the Host still owns the pin. The pin's model-facing text is the whole of this note's subject.

## Alternatives considered

**Rewrite only the section.** The section is the model's authority for delegation but not the closest statement of identity: the root-agent line in the runtime-context snapshot sits beside the reader's message on every turn. Fixing the wording alone would have left the harness identity as the most recently restated fact.

**Put everything in the runtime context and drop the section.** The delegation contract is system-prompt guidance — it must hold for every turn and for every task, and it already sits in the cached prefix. Moving it into per-turn context would restate delegation in history and change the snapshot's meaning for a task it does not describe.

**Delegate the identity question to the expert.** The child's persona would answer in the right voice, but a greeting would start a subagent run, wait for it, and spend a session on a question the conversation can answer itself. The pin's contract keeps non-task messages in the parent precisely so this does not happen.

**Rewrite the root-agent identity line while pinned.** That line belongs to `subagent:identity` in the subagent package and describes the collaboration tree the pinned conversation still uses for delegation. A prompt contribution from this plugin overrides it by adding a later statement rather than editing another subsystem's fact.

**Carry the roster description into the pin.** The answer would be richer, but the pin is a wire contract between the market and the Host; widening it for an identity paragraph trades a stable contract for prose the name and role already supply.

## Consequences

- A reader who summoned an expert gets identity questions, greetings and capability questions answered as that expert; a conversation without a pin still answers as the lead. Both directions are pinned by tests.
- Pinning or removing an expert also changes the runtime-context snapshot at that point, so one superseding context message is appended there. Every other snapshot stays identical, and an unpinned conversation never sees the entry.
- Token cost stays zero without a pin; with a pin it is the section's paragraph plus one context sentence. The cache boundary is the pin change either way.
- The expert's professional focus comes from its display name and the model's knowledge of that role. The pin carries no roster description, so a question asking what the expert knows beyond its role is answered from general knowledge rather than from the persona body.
- Verification: `summon-binding.host.spec.ts` pins both texts for zero, one and several pinned experts; `summon-expert.host.spec.ts` pins the registered section and context, the empty text without a pin or without a session, the identity text while pinned, and another session staying empty.

## Related

- [Summon an expert from its market card](../feature/2026-11-30-expert-card-summon.md) — owns the pin, the chip and the delegation contract this note refines; its statement that non-task messages stay in the lead's voice is superseded here.
