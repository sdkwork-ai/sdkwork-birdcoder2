# AGENTS.md — Web client stack

Rules for `packages/client/*` (the browser side of the dsh web GUI) plus its build entry `apps/web`. They supplement repo-wide [conventions](../../AGENTS.md#conventions) and [package rules](../AGENTS.md). Read [Web Client architecture](../../docs/subsystems/web-client.md), [Slots](../../docs/subsystems/slots.md), [Conversation](../../docs/subsystems/conversation.md), [Client component rules](../../docs/defensive-patterns/client-components.md), and [Conversation and Session rules](../../docs/defensive-patterns/conversation-and-session.md) before changing the corresponding layer.

Packages here use the directory prefix `@deepseek-ai/dsh-client-<name>`.

## Slot, reactive, and component discipline

[Client component rules](../../docs/defensive-patterns/client-components.md) and [Slots](../../docs/subsystems/slots.md) own the review rules for narrow injection, components never seeing `ctx`/React contexts/manual subscriptions, no ReactNode props, stable function components, store boundaries, `useResource`, `useLayoutEffect`/effect bans, key identity, and shared-layer isolation. Standing client-specific constraints:

1. **Registration and slot naming:** use `ctx.slots.register({ name, children?, store?, inject? }, Component)` for extension positions (`<domain>.<entry>.<hole>`) and `ctx.slots.registerFactory()` for reusable assemblies ([applicability](ui-slots/README.md#reusable-component-factories)). The shell alone renders `'root'`. `children` is both declaration and authorization: rendering an undeclared slot or declaring a duplicate fails at load.
2. **Derived props and data-access ladder:** type component props exclusively from the five derived shares (`PropsRuntime<K>`, `PropsRenderSlots<S>`, `PropsRenderFactories`, `PropsStore<H>`, inject face; `Factory*PropsOf` for factories) — never hand-type derived members. Resolve reactive data in order: framework hooks (standing seats + provide/inject-bound `use<Name>`) → declared store (`useStore`/`actions`) → inject callbacks → escalate for a new framework extension point.
3. **Store testing path:** export `createXXXStore()` and instantiate handles inside `apply` (never module-level handles). Production code never calls the factory or `.create()` outside registration; unit tests call `.create()` directly as the zero-machinery path.
4. **Cross-domain value exceptions:** UI domains share JSON-compatible data and callbacks. Documented exceptions: tool `args` may carry the lazy argument reader (republishing when an observed answer changes), and transient file-read/document-preview payloads may carry read-only `Uint8Array` (copied before Worker transfer, never persisted in layout or Session JSON).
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
