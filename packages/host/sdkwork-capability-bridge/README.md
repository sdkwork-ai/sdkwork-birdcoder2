---
description: "The loopback capability bridge that lets SDKWork Skills call generated app APIs with the signed-in BirdCoder client session."
kind: "package-reference"
---

# @deepseek-ai/dsh-sdkwork-capability-bridge

English | [中文](README.zh.md)

## Summary

This host plugin exposes a loopback `POST /v1/invoke` endpoint for Skill scripts. Each Shell
execution receives a short-lived, execution-scoped URL and token through `shellEnv`; the host
validates the request and relays it over the scoped `sdkwork-capability/request` waterfall to a
connected BirdCoder client. The client owns the user session and generated SDK call, so user
tokens never enter a Skill package, shell environment, or this Host process.

## Use this package

Mount the plugin in the web-app Host composition. It needs no configuration. A Skill script sets
nothing itself: the Host injects `DSH_SDKWORK_CAPABILITY_URL` and
`DSH_SDKWORK_CAPABILITY_TOKEN` for the command it is running.

## Verification

Run `vitest run packages/host/sdkwork-capability-bridge/tests/capability-bridge.spec.ts` and the
client bridge tests from the repository root.

## Model Experience

None, as the bridge only transports an explicit skill script's request to the client and registers no tool, prompt section, or session event; the invoking Skill owns any model-visible explanation.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- **Transport only, no authentication implementation** — the bridge accepts only the registered
  operation set enforced by the client handler and does not implement login, token refresh, or
  capability-specific mapping. The local endpoint binds loopback only and all execution grants
  disappear when the Host plugin disposes.
