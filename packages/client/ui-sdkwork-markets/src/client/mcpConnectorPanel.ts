/**
 * The bridge to the SDKWork MCP connector plugin's panel.
 *
 * The connector is a separate package (`@sdkwork/dsh-mcp-connector`,
 * a first-party plugin under this repository's `plugins/` directory and mounted
 * by the web-app bundle patch), not a page this plugin owns. Its browser half
 * registers no page of its own — the market's Connectors category is its only
 * surface — and its Host half serves the panel's whole interface as a
 * same-origin page at `/mcp-connector/ui/`. The Connectors tab frames that page
 * — the connector market (whose entries are served by the `sdkwork-mcp`
 * application's catalog), the installed connections, the tool workbench, OAuth
 * and API-key authorization, JSON import, scopes, governance and the connection
 * diagnostics all stay the plugin's.
 *
 * Two things cross that frame, and both are the plugin's own protocol, so they
 * are written here as explicit contracts rather than as strings in the render
 * code:
 *
 * - the workspace scope the page reads on load and on request, so a new
 *   connection can default to the current Workspace; and
 * - the example-Prompt hand-off: the page asks the embedding page to open a
 *   conversation pre-filled with a connector's prompt.
 *
 * The bundle acceptance spec reads the shipped `ui/index.html` and
 * `lib/client.js` and fails if either half ever renames one of these message
 * types, which is the only way this page can silently lose the hand-off.
 *
 * Presence is the Host half's own answer, not a client registration ledger:
 * the row registers nothing this page can observe, so the source asks the
 * plugin's JSON route whether the panel is mounted (`ping`, a same-origin POST
 * with no connection data) and answers `undefined` until it is. A deployment
 * that disables the row therefore keeps the unavailable notice instead of
 * framing a route nobody serves, and a browser half that fails to load does not
 * take a working page away with it.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/mcpConnectorPanel
 */

import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'

/**
 * The panel key the SDKWork MCP connector plugin and this page share.
 *
 * The plugin registers no `main` panel under it: the market's Connectors
 * category is the plugin's only surface, and this page suppresses the row an
 * older build may still publish. The key stays pinned so both halves name one
 * thing.
 */
export const MCP_CONNECTOR_PANEL_ID = 'mcp-connector'

/** The same-origin page the plugin serves for its panel. */
export const MCP_CONNECTOR_SURFACE_PATH = '/mcp-connector/ui/'

/**
 * The plugin Host half's JSON dispatch route (`POST { method, params }`).
 *
 * The framed page talks to this route itself; the embedding market uses it only
 * to hand the Host the browser's IAM credential (`setCredentials`), which the
 * Host cannot read on its own and which `/app` catalog reads require.
 */
export const MCP_CONNECTOR_HOST_API_PATH = '/mcp-connector/api'

/**
 * The Host route's dispatch method that answers whether the panel is mounted.
 *
 * `ping` is the plugin's own read-only method: it reports the mount and the
 * surface path, never connection data or credentials. The bundle acceptance
 * spec pins it against the shipped Host half.
 */
export const MCP_CONNECTOR_PING_METHOD = 'ping'

/**
 * The plugin's frame protocol. The names are its constants, not ours; a
 * rename upstream is what the bundle acceptance spec pins.
 *
 * The host owns the connector's chrome when the page is framed: the market
 * header carries the view switch, search, refresh and category rail, while the
 * header's add dropdown opens the connectors package's own dialogs, and the
 * installed list opens under a full-column page header with its own back
 * control and title (the Skills installed page's arrangement). The protocol
 * therefore carries both halves of that contract: the host sends toolbar state
 * and commands down (`hostToolbar`, `hostView`, `hostSearch`, `hostCategory`,
 * `hostAdd`, `hostRefresh`, `hostLocale`) and the page reports what it shows, including the
 * rail it expects the host to draw, through `hostState`.
 */
export const MCP_CONNECTOR_FRAME_TYPES = {
  /** Embedded page → host frame: send the workspace scope now. */
  workspaceContextRequest: 'mcp-connector:workspace-context-request',
  /** Host frame → embedded page: the workspace scope, on load and on request. */
  workspaceContext: 'mcp-connector:workspace-context',
  /** Embedded page → host frame: open a conversation pre-filled with `prompt`. */
  startSession: 'mcp-connector:start-session',
  /** Host frame → embedded page: the outcome of one `startSession` request. */
  startSessionResult: 'mcp-connector:start-session-result',
  /** Embedded page → host frame: the connector detail view opened or closed. */
  detailState: 'mcp-connector:detail-state',
  /** Host frame → embedded page: the host header owns the toolbar. */
  hostToolbar: 'mcp-connector:host-toolbar',
  /** Host frame → embedded page: switch the visible view. */
  hostView: 'mcp-connector:host-view',
  /** Host frame → embedded page: apply the header search field's text. */
  hostSearch: 'mcp-connector:host-search',
  /**
   * Host frame → embedded page: apply the selected category code.
   *
   * The host draws the rail, so this is the only way the market's category
   * changes while embedded. `''` selects all; the host's own local category
   * never reaches the page, because the host draws that surface itself.
   */
  hostCategory: 'mcp-connector:host-category',
  /** Host frame → embedded page: open the add-connection dialog; retained for frame parsers, while the market header opens the connectors package dialogs. */
  hostAdd: 'mcp-connector:host-add',
  /** Host frame → embedded page: reload the shelf from the cloud catalog. */
  hostRefresh: 'mcp-connector:host-refresh',
  /** Host frame → embedded page: the Host replaced the catalog after a credential or scope change. */
  hostCatalogChanged: 'mcp-connector:host-catalog-changed',
  /** Embedded page → host frame: the active view, the rail and the two counts. */
  hostState: 'mcp-connector:host-state',
  /** Embedded page → host frame: what language is the application showing? */
  hostLocaleRequest: 'mcp-connector:host-locale-request',
  /** Host frame → embedded page: the application's locale. */
  hostLocale: 'mcp-connector:host-locale',
} as const

/**
 * The Connectors tab's views. `market` is the landing view, reached from the
 * installed page's back control; the header lists only `installed` and `tools`.
 *
 * These are the embedded connector plugin's own views. The official connectors
 * are not a view: they are this page's local **category** on the market's rail
 * (see {@link McpConnectorCategory} and {@link MCP_CONNECTOR_OFFICIAL_CATEGORY}).
 */
export type McpConnectorView = 'market' | 'installed' | 'tools'

/**
 * One chip of the market's category rail, as the embedded page reports it.
 *
 * The page owns the catalog categories (codes and their localized labels);
 * this page inserts its local official category right after the page's `全部`
 * chip and sends the selected code back. Labels are the page's localized text,
 * carried through verbatim.
 */
export interface McpConnectorCategory {
  /** Stable category code the page filters by; `''` is all and `recommended` is the shelf. */
  readonly code: string
  /** The label the page shows for that code, in the panel's current locale. */
  readonly label: string
}

/**
 * The local category that draws the profile's official connectors.
 *
 * It is not a connector-plugin category and never reaches the framed page: the
 * host draws `@deepseek-ai/dsh-client-ui-connectors` into its `connectors.builtin`
 * seat when it is selected, so the official list and the custom-MCP-server
 * section stay that package's own surface.
 */
export const MCP_CONNECTOR_OFFICIAL_CATEGORY = 'official'

/** What the embedded page reports about what it is showing. */
export interface McpConnectorHostState {
  /** The visible view. */
  readonly view: McpConnectorView
  /** Row counts for the two list views, as the page counted them. */
  readonly counts: { readonly market: number; readonly installed: number }
  /** The category rail the header draws, in the page's order. */
  readonly categories: readonly McpConnectorCategory[]
  /** The selected category code (`''` is all). */
  readonly category: string
}

/** One Workspace the connector panel offers as a connection scope. */
export interface McpConnectorWorkspace {
  /** Host Workspace identity, as the connection record stores it. */
  readonly workspaceId: WorkspaceId
  /** Display title; the plugin falls back to the id when it is absent. */
  readonly title: string
}

/** The surface this page embeds for the connector panel. */
export interface McpConnectorPanel {
  /** The plugin's panel page, resolved against this application's origin. */
  readonly src: string
}

/**
 * The panel source plus its owner's disposal.
 *
 * The snapshot is `undefined` while the probe is in flight, `null` once the
 * probe settles without a usable panel, and the panel itself when the Host
 * answers. Keeping the pending state distinct is what lets the Connectors tab
 * show a loader instead of flashing the unavailable notice.
 */
export interface McpConnectorPanelSource extends HostObservable<McpConnectorPanel | null | undefined> {
  /** Stop the probe and drop every subscriber (the page's effect scope owns this). */
  dispose(): void
}

/** Delay between probe retries while the Host transport rejects the request. */
const MCP_CONNECTOR_PING_RETRY_DELAY_MS = 500

/** Bounded probe attempts while the Host transport rejects; a received answer settles at once. */
const MCP_CONNECTOR_PING_MAX_ATTEMPTS = 20

/**
 * Create the live source for the connector panel.
 *
 * The probe runs when the source is created and publishes the panel only
 * after the plugin's Host half answers. It starts as `undefined` so the tab can
 * draw its loading state, and settles to `null` when the probe is refused or
 * the Host stays unreachable. A received answer settles immediately: a refusal
 * means this deployment does not serve the panel. A rejected request means the
 * transport itself failed — at startup the Host generation is not ready yet,
 * so the probe retries with a bounded delay instead of latching the tab to
 * the unavailable notice for the page's whole life.
 *
 * @returns the observable panel and the owner's disposal.
 */
export function createMcpConnectorPanelSource(): McpConnectorPanelSource {
  /** One wrapper object for the panel's life, so the page's snapshot never churns. */
  const present: McpConnectorPanel = { src: MCP_CONNECTOR_SURFACE_PATH }
  const listeners = new Set<() => void>()
  const controller = new AbortController()
  let disposed = false
  let snapshot: McpConnectorPanel | null | undefined
  const publish = (next: McpConnectorPanel | null | undefined): void => {
    if (disposed || snapshot === next) return
    snapshot = next
    for (const listener of [...listeners]) listener()
  }
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let wakeRetry: (() => void) | undefined
  const waitBeforeRetry = (): Promise<void> => new Promise((resolve) => {
    wakeRetry = resolve
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      wakeRetry = undefined
      resolve()
    }, MCP_CONNECTOR_PING_RETRY_DELAY_MS)
  })
  void (async () => {
    for (let attempt = 1; attempt <= MCP_CONNECTOR_PING_MAX_ATTEMPTS; attempt += 1) {
      if (disposed) return
      let response: Response
      try {
        response = await fetch(MCP_CONNECTOR_HOST_API_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ method: MCP_CONNECTOR_PING_METHOD, params: {} }),
          signal: controller.signal,
        })
      } catch {
        // The transport rejected the request (the Host generation is not
        // ready yet at startup): retry within the bounded window instead of
        // latching to the notice. Disposal or exhaustion settles the probe.
        if (disposed) return
        if (attempt === MCP_CONNECTOR_PING_MAX_ATTEMPTS) {
          publish(null)
          return
        }
        await waitBeforeRetry()
        continue
      }
      const answer = await response.json().catch(() => undefined) as { ok?: unknown } | undefined
      if (response.ok && answer?.ok === true) publish(present)
      else publish(null)
      return
    }
  })()
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    dispose() {
      disposed = true
      controller.abort()
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer)
        retryTimer = undefined
      }
      wakeRetry?.()
      wakeRetry = undefined
      listeners.clear()
    },
  }
}
