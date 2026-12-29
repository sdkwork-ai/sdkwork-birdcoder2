/**
 * The My-experts page: the full-page view the Experts tab's my-catalog
 * affordance opens, replacing the market chrome until the back affordance
 * returns. The header carries the back control and the page title on the
 * left, and the catalog tools on the right: a search field over the roster
 * and the create-expert trigger. The trigger's hover menu lists the expert
 * types: the remote type enters the SDKWork Agents create flow — the
 * basic-info dialog first, then the agent editor (system prompt, model,
 * capabilities) as a full-body swap ({@link ExpertsCreateDialog} /
 * {@link ExpertsCreateEditor}) — while the local and personal-VM types keep
 * dispatching their guided creation prompts into a fresh conversation. The
 * remote entry is disabled while no gateway is configured, because the flow's
 * first step would fail at the transport. The filter row carries the roster
 * tabs — experts and teams, each with its live count — and the source scope
 * (created / purchased). The panel renders the roster, or the per-scope
 * empty notice: the experts catalog has no store yet, so both lists are
 * empty and the counts read zero until that store lands and feeds them.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { ArrowLeftIcon, ExpertsIcon, SearchIcon } from './icons.tsx'
import type { MarketsKey } from './locales.ts'
import { CreateExpertMenu } from './CreateExpertMenu.tsx'
import {
  ExpertsCreateDialog,
  ExpertsCreateEditor,
  useExpertsCreateConfigured,
} from './expertsHost.tsx'
import { SurfaceBoundary } from './SurfaceBoundary.tsx'
import {
  compareLocalExpertPackageVersions,
  hasDownloadableLocalPackage,
  toSummonableManagedAgent,
  type ManagedAgentRecord,
  type SummonableManagedAgent,
} from './managedAgents.ts'
import type {
  LocalExpertPackageSyncSummary,
  MineExpertsLocalPackageState,
} from './localExpertPackage.ts'
import { marketErrorMessage } from './marketErrors.ts'
import css from './MineExpertsPage.module.css'

export type { MineExpertsLocalPackageState } from './localExpertPackage.ts'

/** Translate seat (the locale render currency, keys rendered verbatim in tests). */
type Translate = (key: MarketsKey, params?: Record<string, unknown>) => string

/** One page of managed agents read from the Agents App API. */
export interface MineExpertsAgentsPage {
  items: ManagedAgentRecord[]
  pageInfo?: { hasMore?: boolean; totalItems?: string }
}

/** Requests the My-experts roster needs from its host surface. */
export interface MineExpertsActions {
  listMyAgents(
    params: { page: number; pageSize: number },
    options?: { signal?: AbortSignal },
  ): Promise<MineExpertsAgentsPage>
  /** Read the local package versions installed by the Host. */
  listLocalExpertPackages?(): Promise<{ packages: readonly MineExpertsLocalPackageState[] }>
  /** Download, verify and activate the active package version of one local expert. */
  installLocalExpertPackage?(agent: SummonableManagedAgent): Promise<{
    installedVersion: string
    package?: MineExpertsLocalPackageState
  }>
  /** Switch the active version of one installed local expert package. */
  activateLocalExpertPackage?(agent: SummonableManagedAgent, version: string): Promise<{
    activeVersion: string
    package?: MineExpertsLocalPackageState
  }>
  /** Auto-sync installed local packages to newly published expert versions. */
  syncLocalExpertPackages?(agents: readonly SummonableManagedAgent[]): Promise<LocalExpertPackageSyncSummary>
  /** Refresh the Host expert catalog after a create/edit so the next summon uses the latest prompt. */
  syncCatalog?(): Promise<unknown>
}

/** One roster tab id (the filter row's tab vocabulary). */
type MineExpertsTab = 'experts' | 'teams'

/** One source-scope id (created by me / purchased). */
type MineExpertsScope = 'created' | 'purchased'

/** The remote-expert create flow's stages: closed, basic-info dialog, editor. */
type RemoteCreatePhase = 'idle' | 'dialog' | 'editor'

/** The roster, until the experts catalog store lands: both lists empty, so
 * the page renders its empty face and the count chips read zero. */
const ROSTER: Record<MineExpertsTab, readonly string[]> = { experts: [], teams: [] }

/** Each roster tab's empty-notice key, per source scope. */
const EMPTY_KEYS: Record<MineExpertsTab, Record<MineExpertsScope, MarketsKey>> = {
  experts: {
    created: 'mine.experts.empty.created',
    purchased: 'mine.experts.empty.purchased',
  },
  teams: {
    created: 'mine.experts.empty.teams.created',
    purchased: 'mine.experts.empty.teams.purchased',
  },
}

/** Full props for the my-experts page. */
export interface MineExpertsPageProps {
  /** The locale seat. */
  t: Translate
  /** Dispatch the composed prompt into a fresh conversation (create flows). */
  dispatchPrompt: (text: string) => void
  /** Leave the mine view and return to the market page. */
  onBack: () => void
  /** Read the caller's managed agents; absent leaves the roster empty. */
  actions?: MineExpertsActions
  /** Summon one validated managed agent into a conversation. */
  onSummon?: (agent: SummonableManagedAgent) => void
}

const MINE_EXPERTS_PAGE_SIZE = 200
// The Agents API may cap page size below the requested value; keep the
// original 2,000-agent ceiling at the 20-item cap as well.
const MINE_EXPERTS_MAX_PAGES = 100

/**
 * Render the My-experts page.
 * @param props - the locale seat, the create flows' dispatch, the back control,
 *   and the optional managed-agent roster and summon channels.
 * @returns the page element tree.
 */
export function MineExpertsPage({ t, dispatchPrompt, onBack, actions, onSummon }: MineExpertsPageProps) {
  const [tab, setTab] = useState<MineExpertsTab>('experts')
  const [scope, setScope] = useState<MineExpertsScope>('created')
  const [query, setQuery] = useState('')
  // The remote-expert create flow: the menu's remote row opens the SDKWork
  // basic-info dialog; its success hands the created agent to the editor as a
  // full-body swap, and the editor's own back control returns to the roster.
  const [remotePhase, setRemotePhase] = useState<RemoteCreatePhase>('idle')
  const [createdAgentId, setCreatedAgentId] = useState<string | undefined>(undefined)
  const [agents, setAgents] = useState<readonly SummonableManagedAgent[]>([])
  const [loadingAgents, setLoadingAgents] = useState(false)
  const [agentError, setAgentError] = useState('')
  const [agentsRevision, setAgentsRevision] = useState(0)
  const [installedPackages, setInstalledPackages] = useState<ReadonlyMap<string, MineExpertsLocalPackageState>>(new Map())
  const [packageBusy, setPackageBusy] = useState<string | null>(null)
  const [packageBusyVersion, setPackageBusyVersion] = useState<string | null>(null)
  const [packageNotice, setPackageNotice] = useState<{ readonly kind: 'success' | 'error'; readonly text: string } | null>(null)
  const [packageRevision, setPackageRevision] = useState(0)
  const tRef = useRef(t)
  tRef.current = t
  const remoteReady = useExpertsCreateConfigured()
  const emptyKey = EMPTY_KEYS[tab][scope]

  useEffect(() => {
    if (actions === undefined) {
      setAgents([])
      setAgentError('')
      return undefined
    }
    const controller = new AbortController()
    let cancelled = false
    setLoadingAgents(true)
    setAgentError('')
    void (async () => {
      const records: ManagedAgentRecord[] = []
      for (let page = 1; page <= MINE_EXPERTS_MAX_PAGES; page += 1) {
        const response = await actions.listMyAgents(
          { page, pageSize: MINE_EXPERTS_PAGE_SIZE },
          { signal: controller.signal },
        )
        const batch = Array.isArray(response.items) ? response.items : []
        records.push(...batch)
        if (batch.length === 0) break
        const hasMore = response.pageInfo?.hasMore
        if (hasMore !== undefined) {
          if (!hasMore) break
          continue
        }
        if (batch.length < MINE_EXPERTS_PAGE_SIZE) break
      }
      const summonable = records
        .map(record => toSummonableManagedAgent(record))
        .filter((agent): agent is SummonableManagedAgent => agent !== undefined)
      if (!cancelled) {
        setAgents(summonable)
        setLoadingAgents(false)
      }
    })().catch((error: unknown) => {
      if (cancelled) return
      const reason = marketErrorMessage(error)
      setAgents([])
      setAgentError(reason)
      setLoadingAgents(false)
    })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [actions, agentsRevision])

  const listInstalledPackages = actions?.listLocalExpertPackages
  useEffect(() => {
    if (listInstalledPackages === undefined) {
      setInstalledPackages(new Map())
      return undefined
    }
    let cancelled = false
    void listInstalledPackages().then((snapshot) => {
      if (cancelled) return
      setInstalledPackages(new Map(snapshot.packages.map(pkg => [pkg.slug, pkg])))
    }).catch((error: unknown) => {
      if (cancelled) return
      setInstalledPackages(new Map())
      const reason = marketErrorMessage(error, String(error))
      setPackageNotice({
        kind: 'error',
        text: tRef.current('mine.experts.package.loadFailed', { reason }),
      })
    })
    return () => { cancelled = true }
  }, [listInstalledPackages, packageRevision])

  const syncLocalPackages = actions?.syncLocalExpertPackages
  useEffect(() => {
    if (syncLocalPackages === undefined || loadingAgents || agents.length === 0) return undefined
    let cancelled = false
    void syncLocalPackages(agents).then((summary) => {
      if (cancelled) return
      const firstFailure = summary.failed[0]
      if (firstFailure !== undefined) {
        setPackageNotice({
          kind: 'error',
          text: tRef.current('mine.experts.package.autoSyncFailed', { reason: `${firstFailure.name}: ${firstFailure.reason}` }),
        })
      } else if (summary.updated.length > 0) {
        setPackageNotice({
          kind: 'success',
          text: tRef.current('mine.experts.package.autoSynced', { count: summary.updated.length }),
        })
      }
      if (summary.updated.length > 0) setPackageRevision(revision => revision + 1)
    }).catch((error: unknown) => {
      if (cancelled) return
      const reason = marketErrorMessage(error)
      setPackageNotice({
        kind: 'error',
        text: tRef.current('mine.experts.package.autoSyncFailed', { reason }),
      })
    })
    return () => { cancelled = true }
  }, [agents, loadingAgents, syncLocalPackages])

  const installLocalPackage = async (agent: SummonableManagedAgent): Promise<void> => {
    const install = actions?.installLocalExpertPackage
    if (install === undefined || packageBusy !== null) return
    setPackageBusy(agent.agentId)
    setPackageBusyVersion(null)
    setPackageNotice(null)
    try {
      const result = await install(agent)
      setPackageNotice({
        kind: 'success',
        text: t('mine.experts.package.success', { name: agent.name, version: result.installedVersion }),
      })
      setPackageRevision(revision => revision + 1)
    } catch (error: unknown) {
      const reason = marketErrorMessage(error)
      setPackageNotice({
        kind: 'error',
        text: t('mine.experts.package.failed', { name: agent.name, reason }),
      })
    } finally {
      setPackageBusy(null)
      setPackageBusyVersion(null)
    }
  }

  const activateLocalPackage = async (agent: SummonableManagedAgent, version: string): Promise<void> => {
    const activate = actions?.activateLocalExpertPackage
    if (activate === undefined || packageBusy !== null) return
    setPackageBusy(agent.agentId)
    setPackageBusyVersion(version)
    setPackageNotice(null)
    try {
      const result = await activate(agent, version)
      setPackageNotice({
        kind: 'success',
        text: t('mine.experts.package.activated', { version: result.activeVersion }),
      })
      setPackageRevision(revision => revision + 1)
    } catch (error: unknown) {
      const reason = marketErrorMessage(error)
      setPackageNotice({
        kind: 'error',
        text: t('mine.experts.package.activateFailed', { name: agent.name, reason }),
      })
    } finally {
      setPackageBusy(null)
      setPackageBusyVersion(null)
    }
  }

  const visibleAgents = useMemo(() => {
    const text = query.trim().toLowerCase()
    if (text === '') return agents
    return agents.filter(agent =>
      agent.name.toLowerCase().includes(text)
      || agent.description.toLowerCase().includes(text)
      || agent.agentId.toLowerCase().includes(text)
      || agent.slug.toLowerCase().includes(text))
  }, [agents, query])

  const rosterCount = tab === 'experts' && scope === 'created' ? visibleAgents.length : 0
  const refreshAgents = useCallback((): void => {
    setAgentsRevision(revision => revision + 1)
    try {
      void actions?.syncCatalog?.().catch(() => undefined)
    } catch {
      // A synchronously failing catalog refresh must not block the roster reload.
    }
  }, [actions])
  const handleEditorBack = useCallback((): void => {
    setRemotePhase('idle')
    refreshAgents()
  }, [refreshAgents])
  const openRemoteDialog = useCallback((): void => {
    setRemotePhase('dialog')
  }, [])
  const closeRemoteDialog = useCallback((): void => {
    setRemotePhase('idle')
  }, [])
  const handleRemoteCreated = useCallback((agentId?: string): void => {
    setCreatedAgentId(agentId)
    setRemotePhase(agentId === undefined ? 'idle' : 'editor')
    refreshAgents()
  }, [refreshAgents])

  // The editor owns the whole column: the page chrome is not mounted behind
  // it, so the editor's back control is the only exit back to the roster.
  if (remotePhase === 'editor') {
    return (
      <SurfaceBoundary t={t}>
        <ExpertsCreateEditor
          agentId={createdAgentId}
          t={t}
          onBack={handleEditorBack}
        />
      </SurfaceBoundary>
    )
  }

  return (
    <div className={css.page} data-mine-experts="">
      <div className={css.header}>
        <div className={css.titleGroup}>
          <button
            type="button"
            className={css.back}
            aria-label={t('mine.experts.back')}
            data-mine-experts-back=""
            onClick={onBack}
          >
            <ArrowLeftIcon size={16} />
          </button>
          <h2 className={css.title}>{t('mine.experts.title')}</h2>
        </div>
        <div className={css.tools}>
          {/* The search field over the created roster; the roster it filters
              has no store yet, so the input stays a controlled field. */}
          <div className={css.search}>
            <SearchIcon size={14} className={css.searchIcon} />
            <input
              className={css.searchInput}
              type="search"
              value={query}
              placeholder={t('mine.experts.search')}
              aria-label={t('mine.experts.search')}
              onChange={(e) => { setQuery(e.target.value) }}
            />
          </div>
          <CreateExpertMenu
            t={t}
            dispatchPrompt={dispatchPrompt}
            remoteReady={remoteReady}
            onCreateRemote={openRemoteDialog}
          />
        </div>
      </div>
      <div className={css.filterRow}>
        <div className={css.rosterTabs} role="tablist" aria-label={t('mine.experts.tabs.label')}>
          {(Object.keys(EMPTY_KEYS) as readonly MineExpertsTab[]).map(id => (
            <button
              key={id}
              type="button"
              role="tab"
              className={clsx(css.rosterTab, tab === id && css.rosterTabActive)}
              aria-selected={tab === id}
              data-mine-experts-tab={id}
              onClick={() => { setTab(id) }}
            >
              {t(id === 'experts' ? 'mine.experts.tab.experts' : 'mine.experts.tab.teams')}
              <span className={css.rosterCount}>{id === 'experts' ? rosterCount : ROSTER[id].length}</span>
            </button>
          ))}
        </div>
        <div className={css.scope} role="radiogroup" aria-label={t('mine.experts.scope.label')}>
          {(['created', 'purchased'] as const).map(id => (
            <button
              key={id}
              type="button"
              role="radio"
              className={clsx(css.scopeOption, scope === id && css.scopeOptionActive)}
              aria-checked={scope === id}
              data-mine-experts-scope-option={id}
              onClick={() => { setScope(id) }}
            >
              {t(id === 'created' ? 'mine.experts.scope.created' : 'mine.experts.scope.purchased')}
            </button>
          ))}
        </div>
      </div>
      <div className={css.panel} data-mine-experts-panel={tab} data-mine-experts-scope={scope}>
        {packageNotice === null ? null : (
          <div
            className={clsx(css.packageNotice, packageNotice.kind === 'error' && css.packageNoticeError)}
            role={packageNotice.kind === 'error' ? 'alert' : 'status'}
            data-mine-experts-package-notice={packageNotice.kind}
          >
            {packageNotice.text}
          </div>
        )}
        {tab === 'experts' && scope === 'created' && actions !== undefined ? (
          loadingAgents ? (
            <div className={css.empty} data-mine-experts-loading="">
              <p className={css.emptyText}>{t('mine.experts.loading')}</p>
            </div>
          ) : agentError !== '' ? (
            <div className={css.empty} role="alert" data-mine-experts-error="">
              <p className={css.emptyText}>{t('mine.experts.loadFailed', { reason: agentError })}</p>
              <button type="button" className={css.retryButton} onClick={refreshAgents}>
                {t('mine.experts.retry')}
              </button>
            </div>
          ) : visibleAgents.length === 0 ? (
            <div className={css.empty} data-mine-experts-empty="">
              <div className={css.emptyIconTile}>
                <ExpertsIcon size={28} />
              </div>
              <p className={css.emptyText}>{t(emptyKey)}</p>
            </div>
          ) : (
            <ul className={css.agentList} data-mine-experts-list="">
              {visibleAgents.map((agent) => {
                const localPackage = agent.agentKind === 'local-execution' ? agent.localPackage : undefined
                const installed = installedPackages.get(agent.slug)
                  ?? Array.from(installedPackages.values()).find(pkg => pkg.agentId === agent.agentId)
                const activeVersion = installed?.activeVersion ?? null
                const packageVersion = localPackage?.version ?? ''
                const packageReady = activeVersion !== null && activeVersion === packageVersion
                const packageUpgrade = activeVersion !== null && !packageReady
                  && compareLocalExpertPackageVersions(packageVersion, activeVersion) > 0
                const canInstall = hasDownloadableLocalPackage(localPackage)
                  && actions?.installLocalExpertPackage !== undefined
                let packageLabel = t('mine.experts.package.download')
                let packageAction: 'download' | 'upgrade' | 'installed' = 'download'
                if (packageReady) {
                  packageLabel = t('mine.experts.package.installed')
                  packageAction = 'installed'
                } else if (packageUpgrade) {
                  packageLabel = t('mine.experts.package.upgrade')
                  packageAction = 'upgrade'
                }
                const packageBusyNow = packageBusy === agent.agentId
                return (
                  <li key={agent.agentId} className={css.agentRow} data-managed-agent={agent.agentId}>
                    <span className={css.agentAvatar} aria-hidden="true">
                      {agent.emoji.trim() === '' ? <ExpertsIcon size={20} /> : agent.emoji}
                    </span>
                    <span className={css.agentCopy}>
                      <span className={css.agentTitleRow}>
                        <span className={css.agentName}>{agent.name}</span>
                        <span className={css.agentKind} data-agent-kind={agent.agentKind}>
                          {t(agent.agentKind === 'local-execution'
                            ? 'mine.experts.kind.local-execution'
                            : 'mine.experts.kind.conversation')}
                        </span>
                      </span>
                      {agent.description.trim() === '' ? null : (
                        <span className={css.agentDescription}>{agent.description}</span>
                      )}
                      {agent.runtimeEngine === undefined ? null : (
                        <span className={css.agentEngine}>
                          {t('mine.experts.engine', { engine: agent.runtimeEngine })}
                        </span>
                      )}
                      {localPackage === undefined ? null : (
                        <span className={css.agentPackage} data-local-package-version={packageVersion}>
                          {t('mine.experts.package.version', { version: packageVersion })}
                          {activeVersion === null ? '' : ` · ${t('mine.experts.package.active', { version: activeVersion })}`}
                        </span>
                      )}
                      {installed === undefined || installed.versions.length === 0 ? null : (
                        <span className={css.agentVersions} data-local-package-versions="">
                          {installed.versions.map((item) => {
                            const versionActive = item.version === activeVersion
                            const activating = packageBusy === agent.agentId && packageBusyVersion === item.version
                            return (
                              <button
                                key={item.version}
                                type="button"
                                className={clsx(css.versionOption, versionActive && css.versionOptionActive)}
                                data-local-package-version-option={item.version}
                                data-local-package-version-active={versionActive ? 'true' : 'false'}
                                disabled={
                                  versionActive
                                  || packageBusy !== null
                                  || actions?.activateLocalExpertPackage === undefined
                                }
                                title={versionActive
                                  ? undefined
                                  : t('mine.experts.package.switchVersion', { version: item.version })}
                                onClick={() => { void activateLocalPackage(agent, item.version) }}
                              >
                                {activating
                                  ? t('mine.experts.package.activating')
                                  : t('mine.experts.package.activate', { version: item.version })}
                              </button>
                            )
                          })}
                        </span>
                      )}
                    </span>
                    {localPackage === undefined ? null : (
                      <button
                        type="button"
                        className={css.packageButton}
                        data-local-package-action={packageAction}
                        disabled={!canInstall || packageReady || packageBusy !== null}
                        title={canInstall || packageReady ? undefined : t('mine.experts.package.unavailable')}
                        onClick={() => { void installLocalPackage(agent) }}
                      >
                        {packageBusyNow ? t('mine.experts.package.installing') : packageLabel}
                      </button>
                    )}
                    <button
                      type="button"
                      className={css.summonAgentButton}
                      aria-label={t('mine.experts.summonAria', { name: agent.name })}
                      disabled={onSummon === undefined}
                      onClick={() => { onSummon?.(agent) }}
                    >
                      {t('mine.experts.summon')}
                    </button>
                  </li>
                )
              })}
            </ul>
          )
        ) : ROSTER[tab].length === 0 && (
          <div className={css.empty} data-mine-experts-empty="">
            <div className={css.emptyIconTile}>
              <ExpertsIcon size={28} />
            </div>
            <p className={css.emptyText}>{t(emptyKey)}</p>
          </div>
        )}
      </div>
      {/* The remote-expert create flow's first step: the SDKWork basic-info
          dialog overlays the page. Its 下一步 creates the agent through the
          configured agentService and hands the id to the editor phase; cancel
          and dismiss return to the roster untouched. */}
      {remotePhase === 'dialog' && (
        <SurfaceBoundary t={t}>
          <ExpertsCreateDialog
            onClose={closeRemoteDialog}
            onSuccess={handleRemoteCreated}
          />
        </SurfaceBoundary>
      )}
    </div>
  )
}
