---
name: birdcoder2-app-sdk-integration
description: Use when integrating, calling, or reviewing the sdkwork-birdcoder2-app-sdk SDK for the app-api surface so that an agent installs the right language package, wires authentication, and calls generated resource operations correctly.
license: MIT
allowed-tools: Read, Grep, Glob, Bash
owner: sdkwork-birdcoder2
module: sdkwork-birdcoder2-app-sdk
standards: SDK_DOCUMENTATION_SPEC.md, SDK_SPEC.md, AGENT_SKILLS_SPEC.md
---

# sdkwork-birdcoder2-app-sdk Integration

## When to use

Use this skill when a task installs, configures, calls, reviews, or troubleshoots the `sdkwork-birdcoder2-app-sdk` SDK (`sdkwork-birdcoder2-app-api`, `/app/v3/api`) from application, service, or tooling code.

Do not use this skill for dependency-owned capabilities, for regenerating OpenAPI contracts, or for replacing missing methods with raw HTTP.

## Inputs

- `sdks/sdkwork-birdcoder2-app-sdk/sdk-capabilities.json` — machine-readable operations, languages, dependencies, constraints
- `sdks/sdkwork-birdcoder2-app-sdk/AGENTS.md` — integration rules and call pattern
- `sdks/sdkwork-birdcoder2-app-sdk/README.md` — contract table and generated operation index
- Target repository bootstrap and credential wiring code

## Workflow

1. Read `sdks/sdkwork-birdcoder2-app-sdk/sdk-capabilities.json` to confirm the authority, surface, auth modes, and target language package.
2. Pick the consumer package for the target language from the list below. Never import the `-generated-` transport package from application code.
   - TypeScript: `@sdkwork/birdcoder2-app-sdk` — `npm install @sdkwork/birdcoder2-app-sdk` (materialized)
3. Construct the client once during application bootstrap using the constructor in the generated package README, and bind the shared `TokenManager` or declared credential provider.
4. Call resource-style operation ids from the capability index (for example `client.<resource>.<action>(...)`); use `.raw` only when status, headers, or the full envelope are needed.
5. Map failures through `ProblemDetail` (`code`, `traceId`); never parse legacy string result codes or synthesize `traceId`/`X-Request-Id`.
6. If a capability is missing, extend the owning OpenAPI contract and regenerate; never patch `generated/`.

## Rules

- Follow `SDK_DOCUMENTATION_SPEC.md`, `SDK_SPEC.md`, and `AGENT_SKILLS_SPEC.md`.
- Do not edit generated transport output under `generated/` by hand.
- Do not send tenant selectors, manual auth headers, `X-Request-Id`, or client-generated trace ids.
- Do not copy dependency-owned operations into this SDK; use packages from `sdkDependencies`.
- Do not expose backend SDK clients outside `backend-admin` package boundaries.
- Do not hard-code credentials, tokens, or environment-specific base URLs.

## Verification

Run from the repository root:

```bash
node ../sdkwork-specs/tools/check-sdk-docs-standard.mjs --repo .
```

## Output

Report the chosen language package, the wired credential mechanism, the resource operations used, and the verification result for `sdkwork-birdcoder2-app-sdk`. Leave generated code untouched and no new artifacts beyond the requested integration change.
