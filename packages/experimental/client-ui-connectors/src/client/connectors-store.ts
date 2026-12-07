/**
 * Each official connector's installation state for the Connectors tab, read and changed through the Host plugin manager:
 * a missing connector installs at the running DSH release, an installed one switches its bundle on or off, and its own
 * page opens from the tab.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { BundleInfo } from '@deepseek-ai/dsh-api-remotes/client'
import type { PluginTabProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { CONNECTORS } from './connectors.ts'

/** Whether the profile holds a connector's bundle, and whether it is switched on. */
export type ConnectorStatus = 'missing' | 'installed' | 'enabled'

/** The tab's state; connectors are keyed by package name once a read succeeded. */
export interface ConnectorsState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly connectors: Readonly<Record<string, ConnectorStatus>>
  /** Package names of the connectors whose switch is being written or read back. */
  readonly busy: readonly string[]
  /** Package names of the connectors whose install the plugin manager is running. */
  readonly installing: readonly string[]
  /**
   * The latest change the Host did not apply, and what it was: `switch` for a switch that did not take effect, `install`
   * for an install that failed or needs more input. Null once another change starts.
   */
  readonly failed: { readonly packageName: string; readonly kind: 'switch' | 'install' } | null
}

/** The face the tab's slot entry injects. */
export interface ConnectorsFace {
  /** Tab state, which the tab subscribes to directly. */
  readonly connectors: SnapshotStore<ConnectorsState>
  /** DSH release the install buttons ask for; undefined in a build that carries none. */
  version: string | undefined
  /** Read the states unless a read already ran. */
  ensure: () => void
  /** Read the states again. */
  retry: () => void
  /** Switch an installed connector's bundle on or off, then read the states again. */
  setEnabled: (packageName: string, enabled: boolean) => void
  /**
   * Install a missing connector at `spec`, handed to the Plugins page's own install flow so its progress, approval,
   * and restore behaviour stay in one place, then read the states again.
   */
  install: (spec: string, title: string, version: string | undefined) => void
  /** Open an installed connector's page on the Plugins page. */
  openPackage: (packageName: string) => void
  /** Take the page callbacks the install and open actions forward to, which the page passes as its tab renders. */
  setPage: (page: ConnectorsPageActions) => void
}

/**
 * The page-side install and open callbacks the tab follows. A host that renders the tab as one surface of its own passes
 * the open action alone, and its install buttons then start from the section's own add flow.
 */
export type ConnectorsPageActions = {
  readonly install?: PluginTabProps['install'] | undefined
  readonly openPackage?: PluginTabProps['openPackage'] | undefined
}

/**
 * Reads the connectors' states through `pluginManager.listBundles`, where only the latest read publishes, switches a
 * connector's bundle through `pluginManager.setBundleEnabled`, and installs a missing one through the page's own
 * install action.
 */
export class ConnectorsController {
  /** Tab state published to the tab. */
  readonly store: SnapshotStore<ConnectorsState> = createSnapshotStore<ConnectorsState>({
    status: 'idle', connectors: {}, busy: [], installing: [], failed: null,
  })
  private read = 0
  private disposed = false
  private page: ConnectorsPageActions | undefined

  /** @param ctx - the plugin context whose `remote.pluginManager` namespace answers. */
  constructor(private readonly ctx: ClientContext) {}

  /** Stop publishing late settlements. */
  dispose(): void {
    this.disposed = true
  }

  /**
   * Build the tab's injected face.
   * @param version - the DSH release the install buttons ask for.
   * @returns the tab's state source and actions.
   */
  face(version: string | undefined): ConnectorsFace {
    return {
      connectors: this.store,
      version,
      ensure: () => { if (this.store.getSnapshot().status === 'idle') void this.load() },
      retry: () => { void this.load() },
      setEnabled: (packageName, enabled) => { void this.setEnabled(packageName, enabled) },
      install: (spec, title, version) => { this.startInstall(spec, title, version) },
      openPackage: (packageName) => { this.page?.openPackage?.(packageName) },
      setPage: (page) => { this.setPage(page) },
    }
  }

  /**
   * Take the page callbacks the face forwards to.
   * @param page - the Plugins page's install and open actions, as its tab render passes them.
   */
  setPage(page: ConnectorsPageActions): void {
    this.page = page
  }

  /** Read the states again after the profile's bundles changed, once the tab has asked for them. */
  changed(): void {
    if (this.store.getSnapshot().status !== 'idle') void this.load()
  }

  private async load(): Promise<void> {
    const read = ++this.read
    // A ready list stays visible while a later read runs.
    if (this.store.getSnapshot().status !== 'ready') this.patch({ status: 'loading' })
    const answer = await this.ctx.remote.pluginManager.listBundles()
    if (this.disposed || read !== this.read) return
    if (!answer.ok) {
      this.patch({ status: 'error' })
      return
    }
    const bundles = new Map(answer.value.map(bundle => [bundle.name, bundle]))
    this.patch({
      status: 'ready',
      connectors: Object.fromEntries(CONNECTORS.map(connector => [connector.packageName, statusOf(bundles.get(connector.packageName))])),
    })
  }

  /** A connector stays busy through the read that follows its write, while its switch still shows the earlier state. */
  private async setEnabled(packageName: string, enabled: boolean): Promise<void> {
    this.patch({ busy: [...this.store.getSnapshot().busy, packageName], failed: null })
    const answer = await this.ctx.remote.pluginManager.setBundleEnabled(packageName, enabled)
    if (this.disposed) return
    if (!answer.ok || answer.value.application === 'failed') this.patch({ failed: { packageName, kind: 'switch' } })
    await this.load()
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- dispose() can run during the await.
    if (this.disposed) return
    this.patch({ busy: this.store.getSnapshot().busy.filter(name => name !== packageName) })
  }

  /**
   * Hand the install to the Plugins page, which owns the install dialog, HMR and restart reporting, and rollback. A page
   * that is not mounted yet cannot install; the install button then reports the failure instead of doing nothing.
   */
  private startInstall(spec: string, title: string, version: string | undefined): void {
    const install = this.page?.install
    if (install === undefined || version === undefined) {
      this.patch({ failed: { packageName: spec.slice(0, spec.lastIndexOf('@')) || spec, kind: 'install' } })
      return
    }
    const packageName = pageNameOf(spec)
    this.patch({ installing: [...this.store.getSnapshot().installing, packageName], failed: null })
    // The page's dialog reports its own outcome; this only ends the row's progress, then reads what the install changed.
    const started = async (): Promise<void> => {
      install({ spec, title, version })
      // Let the page's own handlers start before the row stops showing progress.
      await Promise.resolve()
      if (this.disposed) return
      this.patch({ installing: this.store.getSnapshot().installing.filter(name => name !== packageName) })
      await this.load()
    }
    started().catch(() => undefined)
  }

  private patch(change: Partial<ConnectorsState>): void {
    this.store.set({ ...this.store.getSnapshot(), ...change })
  }
}

function statusOf(bundle: BundleInfo | undefined): ConnectorStatus {
  if (bundle?.installed !== true) return 'missing'
  return bundle.enabled ? 'enabled' : 'installed'
}

/** The package name of an install spec, which is `<name>@<version>`. */
function pageNameOf(spec: string): string {
  const at = spec.lastIndexOf('@')
  return at > 0 ? spec.slice(0, at) : spec
}
