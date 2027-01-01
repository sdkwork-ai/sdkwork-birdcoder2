# AGENTS.md — Web client stack

Rules for `packages/client/*` (the browser side of the dsh web GUI) plus its build entry `apps/web`. They supplement repo-wide [conventions](../../AGENTS.md#conventions) and [package rules](../AGENTS.md). Read [Web Client architecture](../../docs/subsystems/web-client.md), [Slots](../../docs/subsystems/slots.md), [Conversation](../../docs/subsystems/conversation.md), [Client component rules](../../docs/defensive-patterns/client-components.md), and [Conversation and Session rules](../../docs/defensive-patterns/conversation-and-session.md) before changing the corresponding layer.

Packages here use the directory prefix `@deepseek-ai/dsh-client-<name>`.

## Slot, reactive, and component discipline

[Client component rules](../../docs/defensive-patterns/client-components.md) and [Slots](../../docs/subsystems/slots.md) own the review rules for narrow injection, components never seeing `ctx`/React contexts/manual subscriptions, no ReactNode props, stable function components, store boundaries, `useResource`, `useLayoutEffect`/effect bans, key identity, and shared-layer isolation. Standing client-specific constraints:

1. **Registration and slot naming:** use `ctx.slots.register({ name, children?, store?, inject? }, Component)` for extension positions (`<domain>.<entry>.<hole>`) and `ctx.slots.registerFactory()` for reusable assemblies ([applicability](ui-slots/README.md#reusable-component-factories)). The shell alone renders `'root'`. `children` is both declaration and authorization: rendering an undeclared slot or declaring a duplicate fails at load.
2. **Derived props and data-access ladder:** type component props exclusively from the five derived shares (`PropsRuntime<K>`, `PropsRenderSlots<S>`, `PropsRenderFactories`, `PropsStore<H>`, inject face; `Factory*PropsOf` for factories) — never hand-type derived members. Resolve reactive data in order: framework hooks (standing seats + provide/inject-bound `use<Name>`) → declared store (`useStore`/`actions`) → inject callbacks → escalate for a new framework extension point.
3. **Store testing path:** export `createXXXStore()` and instantiate handles inside `apply` (never module-level handles). Production code never calls the factory or `.create()` outside registration; unit tests call `.create()` directly as the zero-machinery path.
4. **Cross-domain value exceptions:** UI domains share JSON-compatible data and callbacks. Documented exceptions: tool `args` may carry the lazy argument reader (republishing when an observed answer changes), and transient file-read/document-preview payloads may carry a `Blob` (never persisted in layout or Session JSON).
5. **Observable identity and republication:** keep both source object identity (hook binding is cached per source) and unchanged snapshot reference identity stable. Whoever rebuilds a published value republishes it through the same source in the same step, and late registrations notify live consumers as part of registering.

## Export discipline (client plugin packages)

The `/client` entrypoint of a UI plugin package is its public browser API, not a convenience barrel (do not restate these rules as per-file comments):

1. **Export no values beyond Cordis loading needs** — `apply` / `inject` (and `Config` where present), abstract Service Definitions for their providers, store factories consumed type-only by components (`ReturnType<typeof createXXXStore>`), and shared types. Keep components, pure helpers, constants, and store handles internal; adding any new value export requires user sign-off. Value exports on `ui-slots`, `ui-primitives`, and `ui-dockkit` are a shrinking historical exception.
2. **Same-package tests import internals directly** (`../src/client/...` or `./src/*`). Never widen the public API to make a test compile.
3. **Use `import type` for declarations, injected services for behavior, and slots for UI.** A provider may import a named abstract Cordis Service Definition solely to extend it directly. No other runtime imports or re-exports between feature plugins. Shared helpers belong in a narrow static owner (`client/store` or a browser-safe `util/` package), never in `ui-slots`, `ui-primitives`, or `ui-dockkit` value exports.

## Layering red lines

[Web Client architecture](../../docs/subsystems/web-client.md#layers-and-ownership) and [shared-layer isolation](../../docs/defensive-patterns/client-components.md#each-shared-layer-keeps-its-own-isolation-level) define the data-object, render-machinery, and presentation layers. Non-negotiables across them:

- **`rpcId` is strictly bidirectional:** the initiator mints, the responder echoes, and minting stays in `client/connection` ([Typert RPC note](../../.agents/notes/implemented/architecture/2026-08-02-typert-remote-method-calls.md)).
- **Notifier publication discipline:** `notifyNow` is only for direct echoes of a user gesture; structural updates use microtask-batched `markDirty`. Live Assistant chunks publish through the Session event feed only and never mark the Session snapshot dirty (`../api/session-controller/src/client/sessions/notifier.ts`).
- **The web layer is pure presentation:** nothing purely visual enters the session log. Tool cards derive from raw call/result events and persisted result metadata, falling back to the generic form on unknown or malformed data.
- **SDKWork clients share one credential transport.** A plugin that drives a generated app SDK injects `sdkworkTokenManager` and passes `ctx.sdkworkTokenManager` to every client or service that requires it; it never creates a private manager for authenticated app-api traffic. The generated transport throws before dispatch without it, and `noCheck` hides the missing wiring from `tsc -b`. See [SDKWork client credential wiring](../../.agents/notes/implemented/bug-fix/2026-12-07-sdkwork-token-manager-wiring.md) and run `node --import tsx/esm scripts/verify-sdkwork-token-manager-wiring.ts`.

## Dependency declaration

Npm sections describe installation and development relationships; each build face decides its artifact contents independently. [`verify-package-dependencies`](../../scripts/verify-package-dependencies.ts) enforces package sections and [`verify-client-packages`](../../scripts/verify-client-packages.ts) enforces Client loading and module requests.

1. **Matching Cordis peers:** every client package keeps `@deepseek-ai/cordis` in matching `peerDependencies` and `devDependencies` (including static packages).
2. **Coverage scope:** every `packages/client/` package and any package elsewhere declaring `dsh.client` (including `packages/experimental/`) is covered. All Host entries are scanned, including non-browser entries built outside `src/client/` (Workers, child processes); a `./client` export alone does not select this policy.
3. **Browser and type edges are `devDependencies` only:** workspace/third-party Client imports, type-only imports, module augmentations, TypeScript project references, `dsh.client.inject`, and metadata-only peers stay in `devDependencies`.
4. **Host value imports require classified exports:** a Host-entry workspace value import belongs in `dependencies` only when listed in `safeHostDependencyExports`; shared-identity/stateful exports appear in `peerRequiredHostExports` and stay in matching `peerDependencies` and `devDependencies`.
5. **Only Host runtime libraries belong in `dependencies`:** browser-only third-party code stays in `devDependencies` (whether inlined into `lib/client.js` or merged by Vite for static libraries, whose stylesheets travel in `__$dsh_client_module_manifest`). Distributed browser code remains subject to license disclosure ([reference](../../.agents/notes/implemented/process/2026-08-26-published-dependency-faces.md)).
6. **Independent externality per face:** dynamic browser halves use the baseline plus `dsh.client.external`; statically linked faces externalize every bare specifier; Node faces externalize production `dependencies` ([`tsdown.client.ts`](tsdown.client.ts)).
7. **Closed published payload:** `files` covers every relative runtime import and emitted asset (checked by `publint`).
8. **Root-only React types:** `@types/react` and `@types/react-dom` belong only in root `package.json` `devDependencies` (package-local pnpm links slow JSX checking); packages still declare `react` and `react-dom` when imported.
9. **Package assets:** place assets under `src/client/assets/` (relative `import` or CSS `url()`, extensions `.svg`/`.png`/`.webp`/`.jpg`/`.jpeg`/`.woff2`/`.woff`/`.ttf`/`.otf`) or inside an imported dependency stylesheet (emitted under `lib/assets/vendor/<dep>/`; `@font-face` keeps only its first `url()`). Declare `"./assets/*": "./lib/assets/*"` in `exports` and `lib/assets` in `files` ([asset route](modules/README.md)).

## Build-time browser environment

Client code may statically read `process.env.DSH_CLIENT_*` (public artifact content, no dynamic lookup or enumeration; unset names resolve to `undefined`). Vite, dynamic tsdown bundles, and client Node halves share the same build values (`dev:web` supplies them to source Host launches). Complete builds write a digest record validated by release packing and built Web tests; use runtime configuration for values that change after build.

## Shared modules and the module graph

[`web/src/platform.ts`](web/src/platform.ts) centralizes `PLATFORM_MODULES` (Cordis, Zod, and `client/store` seeded by the shell; React, React DOM, and TanStack Virtual provided by `ui-react`; and `ui-slots`, `ui-primitives`, `ui-dockkit` resolved by package name) and `PRELOADED_CLIENT_EXTERNALS` (empty unless a dynamic row's factory must arrive before shell boot).

1. **Implicit baseline externals:** omit `PLATFORM_MODULES` entries from `dsh.client.external`.
2. **Scoped `dsh.client.external`:** for infrastructure, transport, or generated assemblies. Feature plugins may request `packages/api/` rows or the exact `/client` entry of a Service Definition they extend. The latter must use `/client` even though ordinary requests also cover that suffix.
3. **Silence means private copy:** non-baseline third-party libraries may be bundled privately; `import type` creates no module request.
4. **Supplier forms:** a request resolves to a dynamic row id, a shell static key, or an id listed in `provides` of an `immediately` bundle's entry registration. `provides` is restricted to `ui-react` — feature plugins never provide module ids, and there is no `dsh.client.provide` manifest field.
5. **Dual-side validation:** the build preset rejects undeclared workspace value imports; [`verify-client-packages`](../../scripts/verify-client-packages.ts) rejects malformed/redundant requests, missing suppliers, sync cycles, and misconfigured platform modules; the shell rejects `react`/`react-dom` imports ([`reject-react.ts`](../../apps/web/reject-react.ts)).
6. **Package-local chunks:** source `import()` splits chunks whose synchronous inter-chunk requires appear in registration `deps` (prefetched together; entry-required chunks merge into the entry). Chunks must not import the package entry, and `deps` never crosses packages.
7. **`provides` preset option:** `clientBundle(dir, libEntry, { provides: { '<id>': 'src/client/<file>.ts' } })` emits per-id chunks for `immediately: true` packages only (`ui-react` is the sole user).

<a id="hand-written-package-roots"></a>
### Hand-written package roots

`ui-slots`, `ui-primitives`, and `ui-dockkit` are `immediately: true` dynamic plugin packages with a hand-written Host entry `src/index.js` (empty `apply`, no `src/index.ts`) and root `types` reusing `lib/types/client/index.d.ts` for external-consumer compatibility.

- **Always import them via `/client` in repository code:** [`verify-client-packages`](../../scripts/verify-client-packages.ts) rejects bare package-root imports and augmentations because in-repo root resolution hits the Host `src/index.js`.

### The module graph sits below cordis DI

Cordis service `inject` (runtime fiber waiting, replaceable providers, cycles allowed) and module-graph `external` (synchronous materialization `require`, throws immediately if unsatisfied, single module identity, cycles rejected) are distinct layers, separate from informational `dsh.client.inject`. `loader.internal = modules` sequences module factories topologically before Cordis activates fibers above them. `packages/client/web` is the non-Loader shell that seeds Cordis, Zod, and `client/store` without importing React.

## Conversation Node discipline

Follow [Conversation](../../docs/subsystems/conversation.md) and [Conversation and Session rules](../../docs/defensive-patterns/conversation-and-session.md). Register one `ConversationNodeDefinition` and its keyed `conversation.chat.node` renderer per Chat business feature (never add feature switches to `Session`, `SessionManager`, or shared list/seat components). `match(event)` reads only the current `SessionEventLike`, multi-input Contexts share one stable business id with deterministic `seq` replay, packed rows are update-only (implement both scalar and `chunkrow/*` branches without expanding members), and append hot paths never scan the full event window (accumulate in State and publish same-Turn/Step facts via `buildLocationData()`).

## Directory regime (plugin packages)

One UI feature = one plugin package (`src/client/` browser half). Multi-domain packages isolate domains (`contract/` shared API, non-cross-importing domain folders, single cross-domain `apply.ts`; enforced by `scripts/verify-client-domain-graph.ts`). Register through `slots.register` / `slots.registerFactory` in `apply`, never module-level side effects.

<a id="one-market-surface"></a>
## The SDKWork market is one surface

Plugins, Experts, Skills and Connectors are **one page, one registration, one component**. `ui-sdkwork-markets` registers exactly one `mode.page` entry (`key: 'markets'`) whose component is `MarketsPage`, and that one component draws the category row and switches the body between the four categories. This is a product decision, not an implementation detail: a reader moves between the four categories in place, the header row stays put, and the mode reads as one surface.

- **Do not split the categories into separate registrations.** No second `mode.page` entry per category, no per-category route, page, panel, sidebar row, mode, window or overlay, and no wrapper component that replaces the page in the entry. A category change is local state inside `MarketsPage`, never a new surface.
- **Do not wrap the entry's component.** The `mode.page` entry registers `MarketsPage` itself. The entry owns both the page and the child-slot declarations (`plugins.item`, `plugins.*`, `connectors.*`); a second component between the entry and the page splits ownership of those seats and has twice produced a category that rendered nothing.
- **Two-level navigation only.** The category row is the first level. A category may own a second level inside itself — the Plugins tab's market/installed sub-tabs, the Skills tab's favourites filter, the Connectors tab's tools chip — and such a level stays *inside* the tab body with the category row still visible and operable. A category's management view — the Experts tab's My-experts page, the Skills tab's installed skills page, the Connectors tab's installed connections page — is the one full-column level: it opens from a header chip, the page hides its header row while it is open, and its own back control restores the row. That is a view inside the same registration and component, never a second registration, route, mode or overlay that hides the market behind it.
- **The header row is shared.** Search, installed/favourite counts and the category tools are drawn by the page's own header for whichever category is active; a category must not mount a second, independent toolbar tree that competes with it. A full-column management view is not a second toolbar: the page's header steps aside while it is open, so exactly one toolbar is ever drawn.
- **The Connectors category rail belongs to the header.** One rail, drawn by `MarketsPage`: the framed connector page reports its catalog codes through `mcp-connector:host-state`, and this page inserts its local 官方连接器 category (`MCP_CONNECTOR_OFFICIAL_CATEGORY`) right after the leading `全部` chip. Selecting it renders `@deepseek-ai/dsh-client-ui-connectors` into `connectors.builtin`; the header sends any selection back with `mcp-connector:host-category`, and the framed page hides its own header — tabs, tools and rail — under `hostToolbar`. The installed connections view is a full-column page of its own: its back control returns to the market, so the header offers only Installed and Tools, never a Market chip. Do not move that chrome back into the panel, and do not add a second chip row for the official connectors: `built-in-mcp-connector.spec.ts` pins the panel half and `markets-page.client.spec.tsx` pins this page's half.

`packages/client/ui-sdkwork-markets/tests/markets-surface.client.spec.ts` pins this: it fails if the registration count, the entry's key, the registered component, the category list, or the single-row header arrangement changes. Extend that spec when a category legitimately gains a sub-view; never relax it to accommodate a split.

## Styling and localization

Follow [docs/web-styling.md](../../docs/web-styling.md) (shared `--dsw-*` tokens in `ui-theme/src/styles/`, CSS Modules + `clsx`, no literal colors/component libraries/Tailwind, English code comments), [dsh-client-ui-ux](../../.agents/skills/dsh-client-ui-ux/SKILL.md), and [dsh-responsive-ui](../../.agents/skills/dsh-responsive-ui/SKILL.md). Menus (including custom listboxes, except the listed schedule containers) use `Menu` or `MenuSurface` preserving shared transparency and blur ([component rules](../../docs/web-styling.md#component-rules)).

UI copy follows the root [locale-owned copy rule](../../AGENTS.md#conventions) (`verify-client-ui-i18n`): Cordis-free primitives require complete label props and own no fallback copy, user/model/wire data stays verbatim, and internal matching uses discriminants or stable ids rather than localized text.

## Search and filter

User search queries over a list follow one rule, so a query finds the same item in every list. Unlike internal matching above, user query matching reads localized text:

- Rows display the current locale; matching covers every language the value carries. A `LocalizedText` carries all of its languages; text resolved through `t()` carries only the active one.
- Matching covers the text a row shows or the user can copy: names, titles, labels, descriptions, and ids. A menu whose default highlight spans several sources, such as the `/` menu, matches names and labels only, so a description hit in one group cannot take Enter from the name another group matched.
- Names, titles, labels, and readable ids match as substrings or as fuzzy subsequences that start at a word start, so `cpt` finds `compact`. Descriptions, prompts, paths, and opaque ids such as UUIDs match only as contiguous substrings. Matching ignores case, width, and diacritics, and every space-separated term must match.
- Results rank name prefix, then name substring, then fuzzy name, then text substring; equal matches keep the list's own order.
- Facet selections, such as status, category, or label filters, stay exact.

The rule covers lists filtered in memory, including a Host search that supplies a Client list, such as `@` Session candidates; [`TextSearchIndex`](../util/text-search/README.md) implements it for both. Searches backed by their own index keep their matcher: Session content search runs literal SQLite full-text terms over Session text, and the plugin market ranks its paged index on the Host. The sidebar's title, Workspace, and id matching follows this rule; only its content results use the full-text matcher. Its literal metadata rows lead the content results when their terms form a phrase or whole words, and follow them otherwise.

## Testing and local check ladder

Follow [docs/testing.md](../../docs/testing.md). Component specs use a first-line `// @vitest-environment jsdom` pragma, render with realistic props or a driven fixture runtime, and assert user-visible behavior (not class names, hook internals, or render counts); unreachable defensive arms require `/* v8 ignore -- <reason> */`. Run the narrowest rung that covers your change:

1. **Every GUI code change:** `pnpm run test:gui` (fast inner loop; no browser/server).
2. **Changes affecting assembled browser or visible UI/conversation output:** also run `DSH_SNAPSHOT=replay pnpm run test:web` (`refresh` only after confirming intentional output changes; `record` with key to re-record).
3. **Before a PR:** select narrow checks with [dsh-pre-push-checks](../../.agents/skills/dsh-pre-push-checks/SKILL.md).

If `test:gui` is red on untouched code, neither silently fix nor ignore it — report it in your handoff.

## New plugin package checklist

Reference examples: `ui-workspace` (complete), `ui-sidebar` / `ui-user-questions` (minimal). Before writing a reusable control, check the [ui-primitives catalog](ui-primitives/README.md#component-catalog). Local UI changes are exempt from Agent Notes per root [AGENTS.md](../../AGENTS.md#conventions); write an Agent Note only for durable cross-package or architectural decisions.

1. **Package skeleton:** `package.json` (`@deepseek-ai/dsh-client-<name>`, exports `.`/`./client`/`./src/*`/`./package.json`, optional `./assets/*`, `dsh.client`, `files`), `tsconfig.json` (extends `tsconfig.base.client.json`), `tsdown.config.ts` (`clientBundle(import.meta.dirname, ['lib/types/index.js'])`), `src/index.ts` (empty node-half `apply`), `src/css-modules.d.ts` if using CSS Modules, and `README.md`.
2. **Three required registrations:** `tsconfig.client.json` `references` entry; `dsh.client` row in `packages/bundle/web-app/cordis.patch.yml`; dependency in `packages/bundle/web-app/package.json`.
3. **`dsh.client` manifest:** `platform: 'web'` and `./client` export required; `immediately: true` only for stage-one-prefetch infrastructure; `inject` edges are informational only (activation order is Cordis service `inject`); non-baseline `external` sequences dynamic suppliers ([shared modules](#shared-modules-and-the-module-graph)).
4. **Cross-package slots:** use `ctx.slots.inject(name, () => ctx.slots.register(...))` (return a generator yielding each registration for atomic multi-registration rollback); a bare `slots.register` into an undeclared slot throws.
5. **Bundle before probing `dsh web`:** run `pnpm --filter <pkg> bundle` — the registry serves `lib/client.js`, not sources.
6. **Verify declarations:** check every edge against [dependency declaration](#dependency-declaration) and [shared modules](#shared-modules-and-the-module-graph).

## SDKWORK Soul

Read `../../../sdkwork-specs/SOUL.md` before executing tasks in this root. Follow specs before memory, dictionary before context, stop on ambiguity, and evidence before completion.

## SDKWORK Standards

This root follows `../../../sdkwork-specs/README.md`, `../../../sdkwork-specs/SOUL.md`, and `../../../sdkwork-specs/AGENTS_SPEC.md`. Resolve only the task-specific standards selected by the README task matrix or this file; do not copy global standard bodies locally.

Canonical SDKWork specs paths:

- `../../../sdkwork-specs/README.md`
- `../../../sdkwork-specs/SOUL.md`
- `../../../sdkwork-specs/AGENTS_SPEC.md`
- `../../../sdkwork-specs/PNPM_SCRIPT_SPEC.md`
- `../../../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md`
- `../../../sdkwork-specs/CODE_STYLE_SPEC.md`
- `../../../sdkwork-specs/NAMING_SPEC.md`

If these relative paths do not resolve, stop and report the broken workspace layout.

## Application Identity

Read `agent.app.config.json` only when changing application behavior, runtime config, SDK wiring, release metadata, package identity, or app-owned capabilities.

## Local Dictionary Structure

- `AGENTS.md`: agent entrypoint and relative SDKWork spec index.
- `CLAUDE.md`, `GEMINI.md`, `CODEX.md`: compatibility shims pointing to `AGENTS.md`; they must not duplicate rules.
- `agent.app.config.json`: application identity and release metadata.
- `.sdkwork/`, `skills/`: local agent skills, plugins, and workspace metadata; load only for the owning module.
- `specs/`: module-local and repository/application contracts.
- `etc/`: source-controlled deployable-root configuration governed by `../../../sdkwork-specs/SOURCE_CONFIG_SPEC.md` when present.
- `docs/`: Canon documentation.
- `sdks/`, `packages/`, `src/`, `scripts/`, language manifests: authored packages, generated SDK output, and thin bootstrap; generated SDK output is generator-owned.

## Spec Resolution Order

Use dynamic progressive loading: read the nearest `AGENTS.md`, load `agent.app.config.json` and local `specs/` only when the task reaches those contracts, then read only the task-selected sections from `../../../sdkwork-specs/README.md`. Language-specific specs are on-demand and load only for the touched language/framework.

## Required Specs By Task Type

- Agent/workflow changes: `../../../sdkwork-specs/SOUL.md`, `../../../sdkwork-specs/AGENTS_SPEC.md`, `../../../sdkwork-specs/SDKWORK_WORKSPACE_SPEC.md`, `../../../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md`, `../../../sdkwork-specs/TEST_SPEC.md`.
- Package script changes: `../../../sdkwork-specs/PNPM_SCRIPT_SPEC.md`, `../../../sdkwork-specs/CONFIG_SPEC.md`, `../../../sdkwork-specs/TEST_SPEC.md`. Packaging workflow changes: `../../../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md`.
- Any code change: `../../../sdkwork-specs/CODE_STYLE_SPEC.md`, `../../../sdkwork-specs/NAMING_SPEC.md`, plus only the touched language/framework spec (`../../../sdkwork-specs/RUST_CODE_SPEC.md`, `../../../sdkwork-specs/JAVA_CODE_SPEC.md`, `../../../sdkwork-specs/TYPESCRIPT_CODE_SPEC.md`, `../../../sdkwork-specs/DART_CODE_SPEC.md`, `../../../sdkwork-specs/FRONTEND_CODE_SPEC.md`); language-specific specs are on-demand.
- Frontend/UI code: `../../../sdkwork-specs/FRONTEND_CODE_SPEC.md`, `../../../sdkwork-specs/FRONTEND_SPEC.md`, `../../../sdkwork-specs/UI_ARCHITECTURE_SPEC.md`, matching architecture-specific UI spec.
- Page-load performance, code splitting, bundle budgets, assets, SSR/edge, delivery security: `../../../sdkwork-specs/APP_PERFORMANCE_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/PERFORMANCE_SPEC.md` §4, `../../../sdkwork-specs/SECURITY_SPEC.md` §4.
- List/search query, read models, row assembly, pagination: `../../../sdkwork-specs/LIST_QUERY_SPEC.md`, `../../../sdkwork-specs/PAGINATION_SPEC.md`; verify with `../../../sdkwork-specs/tools/check-pagination.mjs` and `../../../sdkwork-specs/tools/sync-agent-list-query-standard.mjs`. N+1 row fan-out is forbidden.
- Source configuration (`etc/`): `../../../sdkwork-specs/SOURCE_CONFIG_SPEC.md`, `../../../sdkwork-specs/CONFIG_SPEC.md`, `../../../sdkwork-specs/ENVIRONMENT_SPEC.md`.
- Runtime/deployment/release: `../../../sdkwork-specs/CONFIG_SPEC.md`, `../../../sdkwork-specs/ENVIRONMENT_SPEC.md`, `../../../sdkwork-specs/DEPLOYMENT_SPEC.md`, `../../../sdkwork-specs/RELEASE_SPEC.md`, `../../../sdkwork-specs/SUPPLY_CHAIN_SECURITY_SPEC.md`, `../../../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md`.
- Security/auth: `../../../sdkwork-specs/IAM_SPEC.md`, `../../../sdkwork-specs/IAM_LOGIN_INTEGRATION_SPEC.md`, `../../../sdkwork-specs/SECURITY_SPEC.md`, `../../../sdkwork-specs/PRIVACY_SPEC.md`.
- User-facing copy/i18n: `../../../sdkwork-specs/I18N_SPEC.md`, `../../../sdkwork-specs/FRONTEND_SPEC.md`, `../../../sdkwork-specs/TEST_SPEC.md`.

## Code Style Rules

Read `../../../sdkwork-specs/CODE_STYLE_SPEC.md` and `../../../sdkwork-specs/NAMING_SPEC.md` before code changes. Language-specific code specs are on-demand: load `../../../sdkwork-specs/RUST_CODE_SPEC.md`, `../../../sdkwork-specs/JAVA_CODE_SPEC.md`, `../../../sdkwork-specs/TYPESCRIPT_CODE_SPEC.md`, `../../../sdkwork-specs/DART_CODE_SPEC.md`, or `../../../sdkwork-specs/FRONTEND_CODE_SPEC.md` only for touched files.

## Build, Test, and Verification

Run commands from the owning root unless a command explicitly targets the repository root; use package manifest scripts per `../../../sdkwork-specs/PNPM_SCRIPT_SPEC.md`. Record exact commands and outputs before reporting completion. Deletion and defect-recovery rules arrive as tool-owned managed blocks; do not restate them. Source config in `etc/` follows `../../../sdkwork-specs/SOURCE_CONFIG_SPEC.md` when present.

## Agent Execution Rules

Use dynamic progressive loading for the current task; treat indexes as discovery, not a startup bundle. Keep `../../../sdkwork-specs/SOUL.md` and task-selected standards authoritative; expand context only when evidence exposes a new contract boundary. Language-specific specs are on-demand. Record evidence before reporting completion and keep changes scoped to the owning package, surface, or app root.

## Human Review Rules

Request human review before breaking SDKWork standards, changing public naming, altering security/auth behavior, changing generated SDK ownership, changing database migrations, or changing production release/deployment governance. Surface unresolved spec paths, identity conflicts, or API authority ambiguity instead of guessing.

<!-- SDKWORK-TENANT-IDENTITY-STANDARD: v4 -->
## Tenant And Organization Login Scope Is Server-Resolved (API_SPEC §10.4, IAM_SPEC §5.1)

The caller's login scope, tenant, and organization are resolved by the server from the verified
credential. Two login scopes exist; every protected page and endpoint reachable under a scope
MUST behave correctly for it. An application MAY be organization-only by IAM login policy
(`requiredLoginScope`), enforced server-side rather than by a hard-coded client assumption:

| Login scope | Verified token claims | Resolved `organization_id` | Data rule |
| --- | --- | --- | --- |
| `TENANT` | `login_scope = "TENANT"`, organization absent or `0` | sentinel `0` (tenant-global bucket shared by every user of the tenant) | tenant-global rows (`organization_id = 0`) only; never every organization — except an explicitly declared cross-scope analytics read model (API_SPEC §10.4.1) |
| `ORGANIZATION` | `login_scope = "ORGANIZATION"`, positive `organization_id` bound to tenant/user membership | that organization id | only that organization's rows inside the verified tenant by default; tenant-global `0` rows only through an explicitly declared, allowlisted fallback (API_SPEC §10.4.2); never another organization |

- The verified `auth_token` decides whether this is a `TENANT` or an `ORGANIZATION` login; the
  matching `access_token` MUST carry the same `login_scope`, `organization_id`, `tenant_id`,
  subject, and session. Missing, unsupported, or contradictory claims fail `40103`. Never infer scope
  from the route, host, application mode, membership list, a request field, or a deployment default.
- Server: project the resolved scope once into
  `WebRequestContext.tenancy.organization_id` — `0` for a `TENANT` login and the positive claim
  id for an `ORGANIZATION` login. Every read, write, uniqueness check, join/CTE/subquery, aggregate,
  cache/idempotency/rate-limit key, queue partition, object-storage prefix, audit record, and
  database seed/initialization MUST bind both `tenant_id` and this organization scope. A
  NULL-optional predicate, a widening to all organizations, or an implicit fallback to a
  default organization or the tenant-global bucket is a defect. A target organization id in a
  path/body is a resource identifier
  authorized against the resolved scope, never an ambient selector; mismatches fail `40304`.
- A `TENANT` login is tenant-level isolation, not an unscoped admin credential. An operation
  contractually bound to one non-zero organization MUST reject a `TENANT` request with `40304`
  instead of degrading to tenant-level data or selecting an organization.
- The only exception to the tenant-level sentinel is a read-only analytics operation that the
  owning API contract explicitly declares as a cross-scope read model and registers in
  `API_SPEC.md` §10.4.1. For such an operation a `TENANT` login aggregates every organization
  row of its verified tenant while an `ORGANIZATION` login still binds only its own organization;
  the tenant predicate is always bound and no other operation inherits the exception. Any read or
  write not registered there follows the sentinel rule above.
- Tenant-global sharing and fallback: `organization_id = 0` is the tenant-global bucket shared by
  all users of the verified tenant, not a private scope for a `TENANT` login. An `ORGANIZATION`
  login MUST NOT include `0` rows (`IN (:organization_id, 0)`, `= :organization_id OR = 0`,
  or any equivalent predicate) unless the owning module/API contract explicitly declares the
  fallback in an allowlisted domain under `API_SPEC.md` §10.4.2: payment, storage, SMS, email,
  model pricing, base data, system role catalog. The system role catalog fallback covers only
  platform-defined system role definitions read through an organization-scoped binding; role
  bindings, grants, and assignments never fall back. Routing resources (account groups, upstream
  accounts, credentials, membership, quotas) are never fallback domains. Absence of a declaration
  means no fallback.
- Frontend: when the application login policy permits both scopes, the same page/service MUST work
  in both without sending its own tenant or organization as request context. A client MUST NOT
  decode a JWT to obtain scope, hard-code an organization id, pick the first membership, or append
  the caller's own id to make a request pass. An organization-only application relies on the
  server-enforced IAM login policy and MUST NOT emulate a tenant-level view.
  A server-projected `loginScope`/`organizationId` MAY drive display, copy, and cache namespacing
  only; it is not a credential. On `40304` under `TENANT`, render an honest organization-login-
  required/unavailable state — never silently fall back to tenant-level data, choose an
  organization, or render an empty list as success.
- A tenant/organization switch or a `40304` scope response MUST invalidate organization-derived
  caches and state and use only the newly issued token pair. The same rules apply to app-api,
  backend-api, and open-api credential records.
- The only permitted client-supplied tenant and organization ids are **target** ids of a
  `backend-admin` or platform-scoped administration operation (tenant/organization CRUD,
  cross-tenant membership, installation or application provisioning) verified server-side; a
  caller lacking the permission is rejected with `40301`/`40303`, never defaulted to a scope.
- When the client cannot resolve a tenant projection it MUST still send the request with its
  credential and let the server resolve or reject it. A client-side throw before dispatch is a
  defect.

Authority (load only the section the current task reaches):
`../../../sdkwork-specs/API_SPEC.md` §10.4-10.6 (including §10.4.1 and §10.4.2), `../../../sdkwork-specs/IAM_SPEC.md` §5.1,
`../../../sdkwork-specs/DATABASE_SPEC.md` §16, `../../../sdkwork-specs/FRONTEND_SPEC.md` §6.

Verification (from the repository root):

```bash
node ../../../sdkwork-specs/tools/check-api-operation-patterns.mjs --workspace .
node ../../../sdkwork-specs/tools/check-tenant-isolation-sql.mjs --root .
node ../../../sdkwork-specs/tools/sync-agent-tenant-identity-standard.mjs --root . --check
```

The first fails when a protected contract declares a current-tenant selector, the second when an
executable SQL predicate makes tenant/organization scope optional or nullable, and the third when
this block is out of date.
<!-- /SDKWORK-TENANT-IDENTITY-STANDARD: v4 -->

<!-- SDKWORK-APP-PERFORMANCE-STANDARD: v1 -->
## Application Architecture, Page-Load Performance, And Delivery Security

Every client/web application in this module is bound by the SDKWork page-load performance architecture and delivery security standard before any route, page, bundle, asset, SSR/edge, or client-renderer change. High-performance structure is the default at creation time: scaffold the route/service/SDK lazy boundaries, performance contract, and gates before implementing features.

- Authorities: `../../../sdkwork-specs/APP_PERFORMANCE_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/PERFORMANCE_SPEC.md` §4, `../../../sdkwork-specs/SECURITY_SPEC.md` §4, `../../../sdkwork-specs/FRONTEND_CODE_SPEC.md` §6, and the matching root architecture spec (`../../../sdkwork-specs/APP_PC_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/APP_H5_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/APP_PAD_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/APP_STATIC_WEB_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/MINI_PROGRAM_APP_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/UNIAPP_APP_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/UNIAPP_X_APP_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/ANDROID_APP_MOBILE_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/IOS_APP_MOBILE_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/HARMONY_APP_MOBILE_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/DESKTOP_APP_ARCHITECTURE_SPEC.md`, `../../../sdkwork-specs/UNITY_APP_ARCHITECTURE_SPEC.md`).
- **First screen must not download the application**: the initial graph is measured from the built HTML entry (entry script + module preloads + CSS + static import closure). Page-class budgets: `web-desktop` <= 400 KiB JS / 48 KiB CSS / 448 KiB total / 160 KiB largest chunk / 96 assets; `web-mobile` <= 260/40/300/150/64; `transactional` <= 120/10/130/32/32; `static-web` content readable without JS, JS <= 50 KiB, CSS <= 60 KiB, total <= 110 KiB. A home/landing/sign-in/payment first route MUST NOT fetch unrelated feature bundles, admin/console bundles, editors, charts, PDF/office engines, 3D/maps/media players, WASM runtimes, or generated SDKs of other routes.
- **Mandatory code splitting**: every PC/pad/H5/web route is a dynamic `import()`/lazy route boundary; entry and shell modules load only bootstrap, providers, shell layout, router, session/auth, i18n, and theme. Sign-in/registration/OAuth/QR pages are their own lazy boundary only for unauthenticated auth routes, separate from the authenticated shell and auth status/fallback component. Heavy libraries (charts, rich editors/Markdown/syntax highlighters, PDF/office, 3D, maps, media players, QR/barcode, WASM, admin SDKs, feature barrels) MUST load on demand at the point of use. Use narrow subpath/named imports; never `import * as` over large UI/icon barrel packages.
- **Route/service/SDK lazy boundary**: a data-backed route loads its page module, feature service module, and owning generated SDK clients together through a route-scoped lazy service registry/boundary with localized loading and accessible error-with-retry state. Generated SDK clients use memoized lazy getters scoped per session/auth composition (return `null` without importing when the app/backend base URL is unconfigured; release rejected promises for retry). Shells MUST NOT statically import all feature services, construct every admin service at boot, or issue a boot-time `Promise.all` over all generated SDK imports. Optional cross-domain aggregate ports (dashboards/overviews) load only when invoked and contain a lazy chunk failure as that section's limitation. Route/subroute or authorization-scope change resets the lazy boundary/registry so a previous route's service value is never reused.
- **Bundler and asset delivery**: explicit shared vendor chunks (react/router/i18n); lazy route chunks MUST NOT be swept into the entry vendor chunk; no broad `manualChunks` grouping of whole sibling repositories or all auth/admin/app feature directories into one catch-all chunk; preload helper isolated; build fails on static chunk cycles. Production output uses content-hashed assets, `.gz`/`.br` sidecars for payloads >= 1 KiB or declared equivalent edge compression, immutable `/assets/*` cache, revalidated HTML and `no-store`/no-cache runtime env, and no public source maps.
- **HTML boot, SSR, and rendering**: module entry with `crossorigin` + `fetchpriority="high"`, deferred non-critical bootstrap scripts, preload of `/runtime-env.json`, and a minimal loading fallback. SSR/SSG is bounded by timeout/concurrency with a static/CSR fallback; hydration is route/island-bounded. Cache P0 session/current-user/runtime/branding with invalidation on logout/tenant or organization switch/permission change. First-screen fetches are bounded, deduplicated/single-flight, cancellable (`AbortController`), with bounded jittered retries and `429`/`Retry-After` respect. Lists MUST follow `../../../sdkwork-specs/LIST_QUERY_SPEC.md`: no per-row query/SDK request fan-out or N+1, constant query/request count per page with batch hydration and owner-module list contracts; server pagination plus virtualisation beyond ~100 rows; no client-side slicing over fully downloaded arrays.
- **Images, media, fonts**: declare intrinsic dimensions/aspect ratio to prevent CLS; lazy-load below the fold; at most one `fetchpriority="high"` LCP image and never lazy-load the LCP image; use responsive modern formats and rendered-size thumbnails; system fonts or self-hosted WOFF2 subsets with `font-display: swap`; no oversized base64 payloads in HTML/entry chunks; icons tree-shaken per icon.
- **High concurrency and scale**: public pages and immutable artifacts are static-first, edge/CDN-cached so browser traffic does not scale origin application replicas. SSR/edge compute is bounded; request-storm amplification is prevented by single-flight refresh/session load, deduplicated mount fetches, bounded backoff/jitter, no unbounded polling. Claiming high-concurrency readiness requires load-test evidence (steady state, >= 3x peak headroom, p95 budgets) and cache-cold client load evidence on the declared device/network baseline.
- **Delivery security**: production edge emits CSP (`default-src 'self'`; `script-src 'self'` without `unsafe-inline`/`eval`; `object-src 'none'`; `base-uri 'self'`; bounded `connect-src`), HSTS, `X-Content-Type-Options: nosniff`, referrer/permissions policy. Only declared HTTPS third-party resources load (non-blocking, SRI + `crossorigin` where supported). Never ship secrets, session/auth/refresh tokens, private endpoints, or public source maps in artifacts; no `eval`/`new Function` in business code. Performance budgets never waive security controls.
- **Cross-architecture defaults** (`../../../sdkwork-specs/APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §9): PC/pad/H5 use route lazy + route service/SDK lazy boundaries + named vendor chunks + static cycle guard (H5 also dynamic feature runtime loaders and dedicated framework-free `transactional` entries). Static web puts primary content in HTML with progressive JS only. Flutter uses deferred components/lazy routes, AOT, `--tree-shake-icons`, split debug info, lazy lists and sized images, and no blocking UI-isolate work. Mini programs/uni-app/uni-app x use platform subpackages (root package target <= 1.5 MiB under 2 MiB platform limit, non-startup capabilities in subpackages), lazy component loading, bounded setData, no full-subpackage preload, and per-target contracts. Native Android/iOS/Harmony enable release shrinking, lazy feature modules, virtualised lists, downsampled images, off-main-thread work, and startup/jank evidence. Desktop renderers follow browser budgets with host/local work off the main thread (cold start <= 3 s). Unity uses a minimal boot scene, Addressables/on-demand asset bundles per feature/scene, stripping, and startup/scene-load evidence. Browser and non-browser roots record first-screen/startup evidence in `specs/performance.spec.json`.
- **Project contract and gates**: every client application root (browser and non-browser) records `specs/performance.spec.json` (schema `../../../sdkwork-specs/schemas/sdkwork.performance.spec.schema.v1.json`) with architecture-matching entry `kind`, `pageClass`, budgets (non-browser: `firstInteractiveMsP75`/`routeTransitionMs`/`jankFrameRatioPercent`/`coldStartMsP75`/`rootPackageBytesMax`/`startupAssetBytesMax` as applicable), non-empty `lazyBoundaries`, `gateCommand`, and `evidence`, and wires the bundle/startup budget gate into build/verification/release. Scaffold these defaults before feature work. Before completion run:
  - `node ../../../sdkwork-specs/tools/check-app-performance-standard.mjs --root .`
  - `node ../../../sdkwork-specs/tools/audit-web-app-bundle-budget.mjs --dist <dist-dir> --html <entry.html> --class <page-class>` (add `--no-sidecars` only when the edge compresses dynamically).
- **AGENTS alignment gate**: this block is tool-owned; refresh with `node ../../../sdkwork-specs/tools/sync-agent-app-performance-standard.mjs --workspace <workspace-root> --recursive --apply` (or `--root <repo-root> --recursive --apply` for one repository) and verify with `--recursive --check`. Repository/app verification/release automation MUST include the `--check` gate so implementation automatically aligns with the current standard.
- Exceptions follow `../../../sdkwork-specs/GOVERNANCE_SPEC.md`; an exception never waives route/service/SDK splitting, forbidden-eager-import rules, delivery security headers, or first-screen limits without a dated removal milestone.
<!-- /SDKWORK-APP-PERFORMANCE-STANDARD: v1 -->

<!-- SDKWORK-LIST-QUERY-STANDARD: v1 -->
## List And Search Pagination

All L2+ list/search APIs and their backing services, repositories, projection/read models, generated SDKs, BFF adapters, and interactive frontend/desktop/mobile lists MUST follow `../../../sdkwork-specs/LIST_QUERY_SPEC.md` and `../../../sdkwork-specs/PAGINATION_SPEC.md`:

- **Row fan-out / N+1 is strictly forbidden:** serving or rendering a list of `N` rows MUST NOT issue `O(N)` queries, repository calls, external requests, or SDK calls. Never query detail, members, counts, status, usage, or any relation per row or per row-discovered id. Forbidden: backend `for row { repo.get_detail(row.id) }`, ORM lazy relation loads, per-row `COUNT(*)`/aggregate/external calls, BFF per-row module calls, frontend `Promise.all(rows.map(r => client.x.members.list(r.id)))`, and per-row `useEffect`/render fetches. Bounded-concurrency wrappers, semaphores, and cancellable legacy fallbacks do NOT make N+1 compliant.
- **Batch hydration is mandatory:** fetch the page once with store-level filtering/sorting/pagination (`PAGINATION_SPEC.md` §2/§5/§6), then hydrate related fields for the whole page with a constant number of set-based operations independent of row count (`JOIN`, batch `WHERE parent_id = ANY($ids)`, `GROUP BY`/CTE aggregate, or fixed batched lookups keyed by page ids). Preserve page order; a missing relation projects as `[]`/default, never as another per-row query. Nested collections in list items MUST be documented and bounded (`maxItems`), and counts MUST be precomputed in the owner projection.
- **High cohesion, low coupling, owner contract:** the owning independent module owns the list query, tenant/organization scope, authorization, batch hydration, aggregation, projection, and generated SDK DTO. List DTOs MUST expose every field the standard list view renders; if a field is missing, repair the owner module's API/backend/tests and regenerate its SDK — never orchestrate other modules' row-level endpoints from the page, use raw HTTP, mocks, or local business persistence. Row components receive hydrated rows and MUST NOT fetch their own detail/count/relation on mount/render.
- **Pagination and zero-debt wire contract:** standard `SdkWorkListQuery` or `page`/`page_size` or `cursor`/`page_size` per `API_SPEC.md` §14.1; default `page_size` 20, max 200 unless a documented exception exists; output `SdkWorkApiResponse.data.items` + `pageInfo` with `PageInfo.mode` per `API_SPEC.md` §16. No `pageSize`/`limit`/`page_no`/`pageNo`/`per_page`/`size` query aliases, no default `listAll*` on P0/P1 interactive paths, and no client `slice` pagination over full downloads.
- **High performance and concurrency:** query/statement/request count per list page MUST be `O(1)` with respect to row count (a documented constant `K`), never proportional to visible/total rows. Push filtering/sorting/aggregation to SQL or maintained indexes; batch all enrichment; bound nested payload by `page_size × documented bound`; use single-flight/dedupe, cancellation (`AbortSignal`), timeouts, and bounded concurrency only for fixed independent work — never an unbounded `Promise.all` or per-row fan-out. Meet `PERFORMANCE_SPEC.md` p95 budgets and index/plan evidence requirements.
- **Exceptions:** only an explicit single-row user action (detail drawer for one clicked row) or an explicit export/background batch job with progress, cancellation, rate limits, and idempotency may load child data row by row. A time-boxed legacy fallback for an old backend response MUST record owner, window, removal milestone, risk, and monitoring, must not be the default new-list path, and must be removed once the hydrated contract is released. Per-row hydration is NEVER an exception for a normal list page.

Before completing list/search API, repository, read-model, SDK list helper, or page work, run:

```bash
node ../../../sdkwork-specs/tools/check-pagination.mjs --workspace <workspace-root>
node ../../../sdkwork-specs/tools/sync-agent-list-query-standard.mjs --root . --check
```

Also add repository/service/UI regression tests proving the query or request count for a 1-row page and a many-row page is the same constant, that batch hydration returns every row's related data, and that opening the list never issues per-row detail/member/count requests.

Authority: `../../../sdkwork-specs/LIST_QUERY_SPEC.md`, `../../../sdkwork-specs/PAGINATION_SPEC.md`, `../../../sdkwork-specs/API_SPEC.md` §14.1/§16, `../../../sdkwork-specs/DATABASE_SPEC.md` §20.5, `../../../sdkwork-specs/WEB_BACKEND_SPEC.md` §12, `../../../sdkwork-specs/SDK_SPEC.md` §4.2/§6, `../../../sdkwork-specs/FRONTEND_SPEC.md`, `../../../sdkwork-specs/APP_SDK_INTEGRATION_SPEC.md` §9, `../../../sdkwork-specs/PERFORMANCE_SPEC.md`.
<!-- /SDKWORK-LIST-QUERY-STANDARD: v1 -->

<!-- SDKWORK-DESTRUCTIVE-OPERATION-STANDARD: v1 -->
## Destructive Operation Safety

Authority: `../../../sdkwork-specs/DESTRUCTIVE_OPERATION_SPEC.md`.

Deletion must be explicit, enumerated, and reviewable. Deleting by pattern instead of by named
path is forbidden. Wildcards are for read-only commands only.

- `git rm -r`, `git rm` over a directory or pattern, and `git clean -f`/`-fd`/`-fdx` are
  FORBIDDEN. A recursive `git rm` stages many deletions in one index transaction; if the process
  is interrupted (SIGTERM, timeout, sandbox kill, crash) entries are already gone from disk while
  the index is only half-written, which is silent non-atomic mass data loss.
- Delete tracked files with `rm <exact/path>` on each named path, let `git status --short`
  record the `D` entries, then stage only the enumerated paths. Commit the deletion separately
  from functional changes.
- Shell and script deletion by wildcard is FORBIDDEN: `rm -rf`/`rm -r`/`rm -f` with
  `*`/`**`/`?`/`[...]`/brace expansion, `find ... -delete`, `find ... -exec rm`,
  `find ... | xargs rm`, `for f in *; do rm ...`, `del /S /Q`, `rd /S /Q`,
  `Remove-Item -Recurse -Force` on a glob, `shutil.rmtree`, `fs.rm(dir, { recursive: true })`,
  and `rimraf` over a glob.
- A deletion MUST NOT be combined in one shell invocation with a build, install, network, or
  publish step, and MUST NOT derive its targets from an unvalidated argument, environment
  variable, or configuration value.
- Permitted narrow deletion: `rm <exact/path>`; a short literal path list owned by the tool that
  declares it; the module's own generated artifacts through its owning tool
  (`pnpm clean`, `cargo clean`) per `CODE_STYLE_SPEC.md` §7; and
  `git restore --worktree --source=HEAD -- <exact paths>`.
- Required sequence before any deletion: enumerate exact paths; confirm every path resolves inside
  the active repository or module root; classify tracked/generated/cached/unknown; prefer `rm`
  plus tracked `git status`; delete in batches of 20 or fewer with a status check between
  batches; report the removed paths and the authorizing decision.
- Request explicit human confirmation before deleting any git-tracked path, any directory tree,
  any path resolving outside the active repository root, or more than 20 paths.
- Recovery after an accidental mass deletion: clear a stale `.git/index.lock`, write the path
  list to a file INSIDE the repository (never `/tmp` on Windows, where the Git Bash path space
  and the native tool path space disagree), and run a single
  `git restore --worktree --pathspec-from-file=<repo-relative-list>`. Never loop one
  version-control call per path; the same termination cause interrupts the loop part-way.

Verification (from the repository root):

```bash
node ../../../sdkwork-specs/tools/sync-agent-destructive-operation-standard.mjs --root . --check
```
<!-- /SDKWORK-DESTRUCTIVE-OPERATION-STANDARD: v1 -->

<!-- SDKWORK-ROLLBACK-RESTRICTION-STANDARD: v1 -->
## Rollback Restriction And Fix-Forward Discipline

Authority: `../../../sdkwork-specs/ROLLBACK_RESTRICTION_SPEC.md`.

Errors are fixed forward. Version-control history is never rewound to make an error disappear.

- A rollback is any operation that moves a ref, resets the index or the working tree to an earlier
  state, discards uncommitted or committed work, or rewrites published history. It is FORBIDDEN as
  the remedy for a defect — a build failure, a type error, a lint failure, a failing test, a merge
  conflict, a runtime regression, a bad refactor, or an unclear diff. Repair forward instead, by
  adding, editing, or restoring content through a new commit.
- FORBIDDEN by an agent or a human-issued command: `git reset --hard` in any form;
  `git reset --merge`/`--keep`; `git reset <ref>` that discards staged or working-tree content;
  `git checkout -f`, `git switch -f`, `git restore --source=<ref> --worktree .`;
  `git revert` as a reflex error remedy; `git stash drop`/`clear` and `git stash pop` over a
  conflict; `git branch -D` on a branch with unmerged work; `git update-ref -d` and direct
  `.git/refs/` edits; `git reflog expire`, `git gc --prune=now`, `git prune`;
  `git commit --amend` over a pushed commit; `git rebase`, `git rebase -i`, `git rebase --onto`;
  `git filter-branch`; `git push --force`, `git push --force-with-lease`, and
  `git push --delete`.
- A rollback is never inferred from context or tone. "Fix it", "it's broken", "this is a mess",
  "start over", "just revert it", and "退回" are not rollback instructions. If the intent is
  ambiguous, STOP and ask — including whether the instruction means to discard work or to restore
  lost work, because that distinction decides the permissible operation.
- Discarding work requires a separate, explicit, human-issued instruction that names the operation,
  the target ref, the discarded span, and the reason, and that acknowledges the loss. The
  authorization must be quoted in the commit message. A standing authorization is not accepted.
- Recovery is ADDITIVE: `git restore --worktree --source=<ref> -- <exact paths>`, or
  `git checkout <good-ref> --pathspec-from-file=<repo-relative-list>` with the list written inside
  the repository. The pathspec must be an explicit enumerated list — never a directory, glob, brace
  expansion, or the repository root — and a restore is never combined with a build, install,
  publish, or commit step in the same shell invocation.
- Before a bulk restore: commit any local modification as a checkpoint; create a backup branch AND a
  tag AND a patch file and verify they point at the pre-restore state; produce a written
  three-snapshot blob comparison (damaged revision vs its parent vs the candidate older snapshot)
  that separates REPLACED files from files the damaged revision legitimately AUTHORED; restore the
  relative complement, not the whole tree; and keep the files the damaged revision added.
- Never treat a local tracking ref as evidence about a remote. Confirm with
  `git ls-remote <remote> <branch>` and record the returned object id.
- After a restore, verify by content hash rather than by reading files, re-run the gates that cover
  the restored surface, and classify each remaining failure as caused-by-the-restore or
  pre-existing. A pre-existing claim must be proven by showing the same failure at the prior
  revision with `git show <ref>:<path>`, not reasoned about. Fix forward. Never un-restore.
- Never bypass a hook, signature, or gate with `--force`, `--no-verify`, or `--no-gpg-sign` to
  land a repair.

Verification (from the repository root):

```bash
node ../../../sdkwork-specs/tools/sync-agent-rollback-restriction-standard.mjs --root . --check
```
<!-- /SDKWORK-ROLLBACK-RESTRICTION-STANDARD: v1 -->

<!-- SDKWORK-MAIN-BRANCH-STANDARD: v1 -->
## Main-Branch Development

Authority: `../../../sdkwork-specs/REPOSITORY_BASELINE_SPEC.md` section 1.

Development happens on `main`. Everything authored in this repository is committed onto `main`.

- A working tree that receives authored content MUST have `main` checked out as its current branch
  for the whole time that work is in progress. Commit onto `main` directly; do not commit onto a
  branch a later merge is expected to bring in.
- A detached HEAD MUST NOT be used as a development venue. A commit created while HEAD is detached
  from every branch is reachable only through the reflog — absent from every branch history, from a
  fresh `git clone` of this repository, and from every other working tree — so the work it carries
  is one `git gc` away from being unrecoverable. Do not check out a bare commit, a tag, or an older
  ref in order to "get a clean starting point" and commit there.
- A side branch MUST NOT be used as a development venue either. There is no long-lived feature,
  release, maintenance, or personal branch, and this repository MUST NOT accumulate local commits
  that `main` cannot reach: making them findable would then depend on a merge that may never happen.
- A checkout off `main` is legitimate only while it stays read-only — a dependency or SDK pinned to
  an explicit commit, a release artifact checkout, or a bisect. No authored change is committed there.
- A working tree found detached, or on a branch other than `main`, with work in it is a STOP, not a
  cleanup. Do not move refs, do not rewrite history, and do not discard the commits. Report the
  branch, the commits, and the state, and let a human decide: moving commits onto `main` and
  discarding work are both governed by `../../../sdkwork-specs/DESTRUCTIVE_OPERATION_SPEC.md` and
  `../../../sdkwork-specs/ROLLBACK_RESTRICTION_SPEC.md`.

Verification (from the repository root):

```bash
node ../../../sdkwork-specs/tools/audit-repository-baseline.mjs --root . --only branch-main
node ../../../sdkwork-specs/tools/sync-agent-main-branch-standard.mjs --root . --check
```

The first fails when the current branch is anything other than `main`, and reports a detached HEAD
as `detached`. The second fails when this block is out of date.
<!-- /SDKWORK-MAIN-BRANCH-STANDARD: v1 -->

<!-- SDKWORK-OEM-DEPLOYMENT-STANDARD: v1 -->
## OEM Deployment And Release (Progressive Loading)

An OEM/white-label build selects exactly one binding from `etc/oem/oem.catalog.json` and
`etc/oem/<key>/oem.json` by its registrable domain. `--oem-domain <domain>` and
`SDKWORK_OEM_DOMAIN` are the only OEM selection inputs on every user-facing entrypoint
(authoring, development, build, registration, gates, and deployment). The binding key and the
recorded `SDKWORK_OEM` value are provenance, never selectors; there is no `--oem <key>` alias.
Load the following authority sections only when the current task touches OEM binding, domain
selection, release/packaging, access-token generation, operator credentials, or deployment.
Do not eagerly load them for unrelated work.

1. `../../../sdkwork-specs/OEM_DEPLOYMENT_SPEC.md` §2-§9 — catalog/binding, selection, lifecycle origins,
   surface anchors and set validation.
2. `../../../sdkwork-specs/OEM_SURFACE_CONFIG_SPEC.md` §2-§7 — explicit `--oem-domain`, domain-named
   surface-config sets, build context and artifact readback.
3. `../../../sdkwork-specs/APP_ACCESS_TOKEN_SPEC.md` §2.1, §8 — OEM token matrix and runtime API refresh.
4. `../../../sdkwork-specs/IAM_APPLICATION_BOOTSTRAP_SPEC.md` §5.2 — domain-isolated local operator profile.
5. `../../../sdkwork-specs/PACKAGING_SPEC.md` §4.0, `../../../sdkwork-specs/RELEASE_SPEC.md` §4, and
   `../../../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md` §4 — access-token env hook, artifact identity, and
   release preflight.
6. `../../../sdkwork-specs/SDKWORK_DEPLOY_SPEC.md` §16 — OEM deployment and remote access.
7. `../../../sdkwork-specs/OEM_BRANDING_SPEC.md` — only when installed/desktop brand identity is touched.

Rules (the linked specs remain authoritative):

- Every OEM-resolving entrypoint MUST accept `--oem-domain <domain>` or
  `SDKWORK_OEM_DOMAIN` and MUST NOT accept a binding key as a selection (no `--oem <key>`
  compatibility alias and no selection from a recorded `SDKWORK_OEM` value). Release, package,
  and public-token generation MUST pass the domain explicitly; the catalog default is never a
  release input.
- For a client architecture build, materialize/verify the selected domain's build context:
  `node ../../../sdkwork-specs/tools/oem-build-context.mjs --root . --oem-domain <domain>`
  (add `--check` in a read-only gate). This writes the canonical carriers and the
  domain-named OEM env set `etc/oem/<key>/config/<domain>/<domain>.<surfaceId>.<profileId>.<env|json>`.
- For a server/container release, do not switch OEMs by rewriting tracked topology carriers. Use
  `oem-release-env.mjs --root . --oem-domain <domain>` to render binding-owned runtime env into
  isolated package inputs and run the binding gate with `--release-context`. The canonical
  container image is OEM-neutral; the domain-isolated install bundle carries and verifies the OEM
  identity.
- OEM-hosting container modules expose one idempotent release command:
  `bin/docker-release.sh --environment <env> --oem-domain <domain> [--version <v>] --yes`.
  The explicit domain selects one binding for preflight, image/package identity, backup, deploy,
  and health verification. Repeated execution for the same healthy identity reuses verified
  artifacts and is a no-op; mismatched source/OEM under an existing tag fails closed.
- OEM container pre-change backups contain Docker installer packages only, with no database dump
  or runtime volume archive, and retain the newest five verified packages.
- The OEM env file is the build input. It carries the selected binding's API base URL, application
  entry base URL, and public application token. Build, package, and deploy MUST use the file for
  the same domain; never build from the canonical default-brand env and rewrite its base URL or
  token after compilation. That pairs another brand's token with the customer IAM and fails with
  `40103 invalid or expired IAM access token`.
- Build and package wrappers MUST accept/forward `--oem-domain <domain>` (or export
  `SDKWORK_OEM_DOMAIN` to every child tool), including `sdkwork-app build`, browser/app builds,
  `bin/apps-build.sh`, `bin/apps-package.sh`, `bin/apps-pkg-installer.sh`, and
  `bin/docker-image.sh build`. A missing domain for an OEM-hosting module fails before output and
  names the OEM env path to use.
- The GitHub packaging entrypoint MUST pass the `oem_domain` input to the reusable
  `sdkwork-package.yml` workflow (falling back to the repository variable
  `SDKWORK_OEM_DOMAIN`). A reusable workflow run for a module with `etc/oem/oem.catalog.json`
  and no domain fails at the release-token preflight.
- Public application tokens are generated locally but require the OEM domain. A signed runtime
  token refresh MUST call the selected binding's `environments.<environment>.iamBaseUrl` at
  `appAccessTokens.create`; a missing local operator fails closed.
- Local operator profiles live only at `~/.sdkwork/iam-bootstrap/<domain>/<profile>.json`;
  issued credential bundles live only at
  `~/.sdkwork/oem/<domain>/<application-code>/credentials/<profile-id>.json`. Never read the
  flat/legacy profile or a sibling domain's credential.
- Packaging of every application architecture/OS runs `../../../sdkwork-specs/tools/release-access-token-hook.mjs`
  (or the reusable workflow's release-token preflight) before build, with anchor enforcement;
  a missing, stale, foreign or placeholder token env file blocks the run.
- Remote deployment for a selected OEM domain uses key-based non-interactive
  `ssh ubuntu@api.<brand.primaryDomain>` (production API role host; tier hosts use
  `api-<tier>.<brand.primaryDomain>`). Never deploy to another OEM's host, prompt for a password,
  or fall back when the key/operator is missing.
- Deployment entrypoints (`bin/apps-deploy.sh`, `bin/docker-deploy.sh`, and the bundle
  `deploy.sh`) MUST require `--oem-domain <domain>` for an OEM-hosting module, verify the built
  artifact/runtime document records that OEM key, binding digest, API origin, and application
  origin (and, for browser artifacts, that the dist embeds the selected OEM env token), and print
  the OEM env configuration paths they verified. A deployment without a domain or with an
  artifact from a sibling/default OEM fails before SSH or mutation.
- The server's default invite-free login (`login_required=false`) never substitutes for the
  domain-local operator credential.

Do not hand-edit this block; edit the owning sync tool or authority spec and rerun:
`node ../../../sdkwork-specs/tools/sync-agent-oem-standard.mjs --root . --apply`.
<!-- /SDKWORK-OEM-DEPLOYMENT-STANDARD: v1 -->

<!-- SDKWORK-SINGLE-WORKSPACE-SCHEMA-STANDARD: v1 -->
## Single Workspace Schema Contract

Authority: `../../../sdkwork-specs/DATABASE_SPEC.md` §3.3 and
`../../../sdkwork-specs/DATABASE_FRAMEWORK_SPEC.md` §4.1.1, §7.4.

One deployed SDKWork workspace has one authoritative PostgreSQL database and exactly one active
business schema, whose name equals the database name. All bundled modules in that workspace share
that one schema.

- Request code, repositories, services, handlers, and workers MUST consume the current schema
  directly. They MUST NOT probe `pg_attribute`, `information_schema`, `to_regclass`, migration
  history, or equivalent metadata to choose between old and new schema generations.
- Cross-schema compatibility branches, legacy/mirror schemas, and per-request schema fallback are
  forbidden. `public` is not an alternate application schema; production keeps
  `SDKWORK_DATABASE_SCHEMA_FALLBACK_PUBLIC=false`.
- Repository SQL that references a new column, table, index, constraint, function, or type MUST
  land with the reviewed forward migration, the matching baseline end state, and the materialized
  database contract in the same change.
- Existing deployments converge only through ordered forward migrations. Fresh installs use the
  committed baseline, which MUST express the same end state as the migration chain.
- A missing or stale schema object is a migration/deployment defect. Startup and readiness MUST
  fail closed before serving traffic; request paths MUST NOT turn it into per-request 500/503
  errors or silently skip the missing SQL.
- Repository and migration tests MUST provision their schema from committed baseline and
  migration assets. Ad hoc production-column patches inside tests are forbidden because they hide
  missing migrations.
- Cross-application data access MUST use the owner's HTTP, SDK, RPC, or event contract rather
  than reading another application's database or schema.

Verification (from the repository root):

```bash
node ../../../sdkwork-specs/tools/sync-agent-single-schema-standard.mjs --root . --check
```
<!-- /SDKWORK-SINGLE-WORKSPACE-SCHEMA-STANDARD: v1 -->

<!-- SDKWORK-OPEN-LIBS-STANDARD: v1 -->
## Open Platform Integration

Third-party open platform work: OAuth/OIDC and social login, mini programs, official accounts/open-platform authorization, payments, cloud, messaging, storage, open APIs, webhooks, and media — MUST follow `../../../sdkwork-specs/OPEN_LIBS_SPEC.md`.

- Provider protocol definitions, endpoints/metadata, signing, cryptography, token exchange, userinfo parsing, and webhook verification live in `sdkwork-open-libs`; this repository MUST NOT reimplement them or call provider endpoints directly.
- Load `OPEN_LIBS_SPEC.md` only when the task reaches a third-party integration boundary, then load only the consumed capability crate/facade rules. Do not add provider endpoints to this block or AGENTS.md.
- Before completing such work, run `node ../../../sdkwork-specs/tools/check-open-libs-standard.mjs --root .`. A migration gap requires an entry in `specs/open-libs-exceptions.json` with owner and expiry.

Authority: `../../../sdkwork-specs/OPEN_LIBS_SPEC.md`.
<!-- /SDKWORK-OPEN-LIBS-STANDARD: v1 -->
