/**
 * mcpConnectorPanel: the source the Connectors tab binds to the SDKWork MCP
 * connector plugin's panel. The plugin registers no `main` panel of its own —
 * the market's Connectors category is its only surface — so presence is the
 * Host route's own answer: a `ping` POST when the source is created, retried
 * with a bounded delay while the transport rejects it. The
 * constants below are the strings the two packages share, and the bundle
 * acceptance spec pins the same ones against the shipped Host half.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MCP_CONNECTOR_FRAME_TYPES, MCP_CONNECTOR_HOST_API_PATH, MCP_CONNECTOR_OFFICIAL_CATEGORY,
  MCP_CONNECTOR_PANEL_ID, MCP_CONNECTOR_PING_METHOD, MCP_CONNECTOR_SURFACE_PATH,
  createMcpConnectorPanelSource,
} from '../src/client/mcpConnectorPanel.ts'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

/** A JSON answer from the plugin's Host route. */
function answer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** Install a `fetch` double that answers the probe, and return it. */
function host(answer: () => Promise<Response>): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(answer)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** The request the probe sent. */
function probeOf(fetchMock: ReturnType<typeof vi.fn>): [string, RequestInit] {
  const [route, init] = fetchMock.mock.calls[0] as [string, RequestInit]
  expect(route).toBe(MCP_CONNECTOR_HOST_API_PATH)
  expect(init.method).toBe('POST')
  expect(JSON.parse(String(init.body))).toEqual({ method: MCP_CONNECTOR_PING_METHOD, params: {} })
  return [route, init]
}

describe('mcpConnectorPanel', () => {
  it('pins the panel key and page path the SDKWork MCP connector plugin serves', () => {
    // The bundle acceptance spec reads the shipped plugin artifacts and pins
    // these same strings; this assertion is where a rename lands first.
    expect(MCP_CONNECTOR_PANEL_ID).toBe('mcp-connector')
    expect(MCP_CONNECTOR_SURFACE_PATH).toBe('/mcp-connector/ui/')
    // The Host route answers the probe under this dispatch method.
    expect(MCP_CONNECTOR_PING_METHOD).toBe('ping')
  })

  it('pins the frame protocol the plugin\'s panel page speaks', () => {
    // Both halves are the plugin's constants. The surface trusts them for the
    // workspace scope, the example-Prompt hand-off and the host-owned chrome,
    // so a renamed type must break a spec rather than silently stop one of them.
    expect(MCP_CONNECTOR_FRAME_TYPES).toEqual({
      workspaceContextRequest: 'mcp-connector:workspace-context-request',
      workspaceContext: 'mcp-connector:workspace-context',
      startSession: 'mcp-connector:start-session',
      startSessionResult: 'mcp-connector:start-session-result',
      detailState: 'mcp-connector:detail-state',
      hostToolbar: 'mcp-connector:host-toolbar',
      hostView: 'mcp-connector:host-view',
      hostSearch: 'mcp-connector:host-search',
      hostCategory: 'mcp-connector:host-category',
      hostAdd: 'mcp-connector:host-add',
      hostRefresh: 'mcp-connector:host-refresh',
      hostCatalogChanged: 'mcp-connector:host-catalog-changed',
      hostState: 'mcp-connector:host-state',
      hostLocaleRequest: 'mcp-connector:host-locale-request',
      hostLocale: 'mcp-connector:host-locale',
    })
  })

  it('pins the local official-connector category the rail leads with', () => {
    // The category is this page's own — the profile's official connectors are
    // drawn by `@deepseek-ai/dsh-client-ui-connectors` into this page's
    // `connectors.builtin` seat — so the code must never collide with a catalog
    // code the framed page reports.
    expect(MCP_CONNECTOR_OFFICIAL_CATEGORY).toBe('official')
  })

  it('reports the panel once the Host route answers the probe', async () => {
    const fetchMock = host(async () => answer({ ok: true }))
    const source = createMcpConnectorPanelSource()
    const listener = vi.fn()
    source.subscribe(listener)
    await vi.waitFor(() => {
      expect(source.getSnapshot()).toEqual({ src: MCP_CONNECTOR_SURFACE_PATH })
    })
    const [, init] = probeOf(fetchMock)
    expect(init.signal?.aborted).toBe(false)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('reads between changes as one stable panel object', async () => {
    host(async () => answer({ ok: true }))
    const source = createMcpConnectorPanelSource()
    await vi.waitFor(() => {
      expect(source.getSnapshot()).toBeDefined()
    })
    const published = source.getSnapshot()
    // The page hands this to `useSyncExternalStore`: a fresh object per read
    // would remount the embedded frame.
    expect(source.getSnapshot()).toBe(published)
    expect(source.getSnapshot()).toBe(published)
  })

  it('keeps the notice when the route refuses the probe', async () => {
    host(async () => answer({ ok: false, message: 'nope' }, 400))
    const source = createMcpConnectorPanelSource()
    const listener = vi.fn()
    source.subscribe(listener)
    // The probe settles to an explicit absence so the tab can stop loading and
    // show its unavailable notice.
    await vi.waitFor(() => { expect(source.getSnapshot()).toBeNull() })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('keeps the notice when the answer names no mount', async () => {
    host(async () => answer({ ok: false }))
    const source = createMcpConnectorPanelSource()
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(source.getSnapshot()).toBeNull()
  })

  it('retries a rejected probe until the Host generation answers', async () => {
    vi.useFakeTimers()
    let attempts = 0
    const fetchMock = host(async () => {
      attempts += 1
      if (attempts < 3) throw new Error('offline')
      return answer({ ok: true })
    })
    const source = createMcpConnectorPanelSource()
    const listener = vi.fn()
    source.subscribe(listener)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(source.getSnapshot()).toEqual({ src: MCP_CONNECTOR_SURFACE_PATH })
    expect(listener).toHaveBeenCalledTimes(1)
    source.dispose()
  })

  it('keeps the notice when the Host stays unreachable past the retry window', async () => {
    vi.useFakeTimers()
    const fetchMock = host(async () => { throw new Error('offline') })
    const source = createMcpConnectorPanelSource()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(fetchMock).toHaveBeenCalledTimes(20)
    expect(source.getSnapshot()).toBeNull()
    source.dispose()
  })

  it('stops retrying when disposed during the retry delay', async () => {
    vi.useFakeTimers()
    const fetchMock = host(async () => { throw new Error('offline') })
    const source = createMcpConnectorPanelSource()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    source.dispose()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(source.getSnapshot()).toBeUndefined()
  })

  it('stops publishing and aborts the probe on dispose', async () => {
    let settle: (response: Response) => void = () => {}
    const fetchMock = host(() => new Promise<Response>((resolve) => { settle = resolve }))
    const source = createMcpConnectorPanelSource()
    const listener = vi.fn()
    source.subscribe(listener)
    await vi.waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1) })
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    source.dispose()
    expect(init.signal?.aborted).toBe(true)
    expect(listener).not.toHaveBeenCalled()
    settle(answer({ ok: true }))
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    // No registration can reach a disposed source; the snapshot stays absent.
    expect(source.getSnapshot()).toBeUndefined()
    expect(listener).not.toHaveBeenCalled()
  })
})
