# AGENTS.md — Documentation website adapter

Follow the [root instructions](../AGENTS.md), the [documentation standard](../docs/AGENTS.md), and the [documentation workflow](../.agents/skills/dsh-doc-writing/SKILL.md).

## Keep documentation content out of this tree

`website/` owns only VitePress configuration, presentation assets, and the publication manifest. This file is the only maintained Markdown file in this subtree.

Keep canonical prose and generated catalogs in their owning `docs/` tier, then expose selected pages through [docs.ts](docs.ts). Never add locale, route, API, or copied documentation trees such as `website/zh-CN/`, `website/en/`, or `website/api/`.

The projector writes disposable Markdown to the ignored `website/.generated/` directory. Never edit or commit `.generated/`, `.cache/`, or `.dist/`.

Production builds remove the configured output directory after VitePress resolves the site configuration and before it writes files. They reject output whose lexical path or nearest existing parent escapes the real site root, and unlink a link-shaped output instead of traversing its target. Raw-Markdown emission then treats files produced by that build as occupied and never overwrites them.

The build also emits each route's raw-Markdown twin (with a parent-level alias per index route) and a root `llms.txt` index into `.dist/`, so a page's URL, minus any trailing slash, plus `.md` serves it as plain Markdown. Both derive from the publication manifest at build time; neither is ever a file in this tree.

Run `pnpm docs:check` after changing this subtree; the gate rejects additional non-ignored Markdown under `website/`.

Content-page Markdown actions use the projector's `rawMarkdownPath` and the site base, including full `index.md` routes. Copy fetches carry `?dsh-raw=1`; development script imports still belong to Vite. Keep clipboard work within its initiating gesture and page lifetime; the [Markdown actions reference](.vitepress/theme/page-markdown-actions.ts) owns browser limitations and verification.

The default-theme extension shares one fullscreen modal and pan/zoom controller between Mermaid diagrams and standalone content images. Keep enhancements separate from Markdown projection and preserve source elements. Images must be loaded, have nonempty alt text, and occupy their own paragraph; linked, inline, decorative, and `data-no-zoom` images keep their existing interaction. Image views expose intrinsic size through the 100% control. Route, language, theme, and source replacement changes close the active view; theme disposal releases every observer, listener, and scroll lock. The [viewer reference](.vitepress/theme/mermaid-viewer.ts) explains SVG isolation and verification.

Native code groups keep their radio controls in separate forms so copied search excerpts cannot clear the page's selected platform. Search excerpts and MPA builds display every command block because tab switching is unavailable; the [code-group adapter](.vitepress/code-groups.ts) and its [focused tests](tests/code-groups.spec.ts) own this behavior.

Long tables with at least ten data rows receive independent text filters and page-scroll headers. Filtering matches visible cell text, ignores case and surrounding query whitespace, and preserves original rows and links; clearing restores their order and visibility. Smaller tables stay unchanged. Keep filtering in the [theme adapter](.vitepress/theme/table-filter.ts), preserve native horizontal scrolling, and leave raw Markdown complete. Initial hash navigation accounts for controls inserted during hydration. The [focused tests](tests/table-filter.spec.ts) cover controls and lifecycle; verify header alignment and cold-open anchor links in a production browser build.

<!-- SDKWORK-TENANT-IDENTITY-STANDARD: v1 -->
## Tenant Identity Is Server-Resolved (API_SPEC §10, FRONTEND_SPEC §6)

The caller's tenant and organization are resolved by the server from the verified credential.
A client does not choose them.

- A client MUST NOT supply `tenantId`, `organizationId`, `tenant_id`, `organization_id`,
  `X-Tenant-Id`, or an equivalent value to identify **the caller's own** tenant or organization.
  Ordinary business traffic is authenticated by `Authorization` and `Access-Token` alone; the
  server resolves ambient scope from those credentials. Passing the caller's own tenant id is a
  defect even when the server would verify it, because it creates a second tenant authority that
  disagrees across surfaces — a desktop WebView and a browser tab hold separate token stores — and
  then fails closed for reasons unrelated to the request.
- A client MUST NOT decode a JWT to obtain `tenant_id`, `organization_id`, `user_id`, or any
  authorization-bearing claim and send it as request context. A tenant value the server
  *projected* into a session response MAY be read for display, but it is not a credential.
- The only permitted client-supplied tenant and organization ids are **target** ids of an
  administration operation: tenant or organization CRUD, cross-tenant membership, installation or
  application provisioning, or an organization-scoped business resource the caller is explicitly
  authorized to act in. Those operations are `backend-admin` or platform scoped, declare a
  platform/cross-tenant permission, and are verified server-side; a caller lacking the permission
  is rejected with `40301`/`40303`, never silently defaulted to a scope.
- When a client cannot resolve a tenant projection, it MUST still send the request with its
  credential and let the server resolve scope or reject it. A client-side throw before dispatch is
  a defect: it makes routing, account-group selection, and mock accounts unreachable and surfaces
  as "the request was never sent".

Authority: `../../sdkwork-specs/API_SPEC.md` section 10, `../../sdkwork-specs/FRONTEND_SPEC.md` section 6.

Verification (from the repository root):

```bash
node ../../sdkwork-specs/tools/check-api-operation-patterns.mjs --workspace .
node ../../sdkwork-specs/tools/sync-agent-tenant-identity-standard.mjs --root . --check
```

The first fails when a protected contract declares a current-tenant selector; the second fails
when this block is out of date.
<!-- /SDKWORK-TENANT-IDENTITY-STANDARD: v1 -->
