/**
 * The Connectors tab: its actions beside the first heading, and the official connectors with their brand icons, each
 * with an Install action or its enable switch, above the custom servers section; and the page of a connector the
 * profile does not hold.
 *
 * FORK DIVERGENCE: the SDKWork market renders this component as its built-in Connectors view (`connectors.builtin`).
 * Upstream replaced the Plugins-page tab with the Installed Plugins Connectors workspace section; this component
 * keeps the fork's single-surface view over the same controllers and overlays.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PluginTabProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import dingtalk from './assets/dingtalk.svg'
import feishu from './assets/feishu.svg'
import linear from './assets/linear.svg'
import notion from './assets/notion.svg'
import tencentDocs from './assets/tencent-docs.svg'
import tencentMeeting from './assets/tencent-meeting.svg'
import wecom from './assets/wecom.svg'
import { ConnectorPage } from './ConnectorPage.tsx'
import { CONNECTORS, type Connector, type ConnectorId } from './connectors.ts'
import type { ConnectorsFace, ConnectorStatus } from './connectors-store.ts'
import type { CustomServer, CustomServersFace, CustomServersState } from './custom-servers-store.ts'
import { ServerDetail } from './ServerDetail.tsx'
import { draftFromEntry, type ServerDraft } from '../server-form.ts'
import type { ConnectorsLocaleKey } from './locales.ts'
import css from './ConnectorsTab.module.css'

/** Each connector's brand icon, the same file its bundle declares. */
const ICONS: Readonly<Record<ConnectorId, string>> = {
  'feishu': feishu, 'wecom': wecom, 'dingtalk': dingtalk, 'tencent-meeting': tencentMeeting, 'notion': notion,
  'tencent-docs': tencentDocs, 'linear': linear,
}

/**
 * The tab's own pages as the Plugins page keys them: the form of a new server, one server's page by its row id, and
 * the page of a connector the profile does not hold by its dictionary prefix.
 */
const CONNECTOR_PAGE = 'connector:'

/** A host that draws the tab as one surface of its own: the Plugins page actions it cannot supply do nothing. */
const noAction = (): void => {}

/** What the Connectors tab passes to each of its actions: the change of the view it shows. */
export interface ConnectorsActionOwnerProps {
  readonly setView: (view: { readonly kind: 'server'; readonly id: string }) => void
}

/**
 * The injected face of the built-in Connectors view: the connectors controller, the custom servers controller's
 * observable and actions, and the overlay openers the plugin owns.
 */
export interface ConnectorsTabFace extends ConnectorsFace {
  hooks: ConnectorsFace['hooks'] & { customServers: SnapshotStore<CustomServersState> }
  ensureCustom: () => void
  retryCustom: () => void
  toggleServer: CustomServersFace['toggleServer']
  save: CustomServersFace['save']
  remove: CustomServersFace['remove']
  probe: CustomServersFace['probe']
  openAdd: () => void
  openImport: () => void
}

/**
 * Tab props: the Plugins page's install, open, and own-page callbacks, the dictionary, and the injected face.
 *
 * FORK DIVERGENCE: the Plugins page's callbacks are optional rather than `PropsRuntime<'plugins.tab'>`, because the
 * fork's Markets page also draws this same component as one surface of its own (`connectors.builtin`), where no
 * Plugins page exists to supply them.
 */
export type ConnectorsTabProps = PropsLocale<'connectors'> & InjectFace<ConnectorsTabFace> & {
  /** The page's install action; absent in a host that draws the tab as one surface of its own. */
  readonly install?: PluginTabProps['install'] | undefined
  /** The page's open action; absent in a host that draws the tab as one surface of its own. */
  readonly openPackage?: PluginTabProps['openPackage'] | undefined
  /** The tab's own page the Plugins page has open, when its host draws the tab's pages. */
  readonly page?: string | undefined
  /** Open one of the tab's own pages, when its host draws them. */
  readonly openPage?: ((page: string) => void) | undefined
  /** Return to the tab's lists, when its host draws its pages. */
  readonly closePage?: (() => void) | undefined
  /**
   * Whether the host draws this tab's own pages. The Markets page renders the tab as one surface of its own and
   * passes false: the tab then keeps its lists, and a row's open action stays on the Installed page.
   */
  readonly showPages?: boolean
}

/**
 * List every official connector above the custom servers section, with the tab's actions at the end of the first
 * heading's row; a missing connector installs at the running release through the page's install dialog, and an
 * installed one carries its enable switch. Once the states are read, a row opens the connector's page from anywhere
 * outside its action: an installed connector's page on Installed, and otherwise a page of the tab's own.
 * @param props - the owner's callbacks, the dictionary, and the connectors' and custom servers' states.
 * @returns the tab's content.
 */
export function ConnectorsTab(props: ConnectorsTabProps): ReactNode {
  const { t, ensure, retry, setEnabled, version } = props
  // FORK DIVERGENCE: a host that draws this tab as one surface of its own passes no Plugins page callbacks and
  // `showPages: false`; the tab then keeps its lists, opens no tab page, and a row's open action stays on Installed.
  const pages = props.showPages !== false
  const install = props.install ?? noAction
  const openPackage = props.openPackage ?? noAction
  const page = pages ? props.page : undefined
  const openPage = pages ? props.openPage ?? noAction : noAction
  const state = props.useConnectors(snapshot => snapshot)
  const language = props.useLocale(snapshot => snapshot.active)
  const customState = props.useCustomServers(snapshot => snapshot)
  const { ensureCustom, save, remove, probe, toggleServer } = props
  const [editing, setEditing] = useState<string | undefined>(undefined)
  const closeEditing = useCallback((): void => { setEditing(undefined) }, [])
  const editServer = editing === undefined ? undefined : customState.servers.find(server => server.id === editing)
  const onSaveEditing = useCallback(
    (draft: ServerDraft): Promise<boolean> =>
      editServer?.raw === undefined ? Promise.resolve(false) : save(draft, editServer.id),
    [editServer, save],
  )
  useEffect(() => { ensure() }, [ensure])
  useEffect(() => { ensureCustom() }, [ensureCustom])
  const opened = CONNECTORS.find(connector => page === `${CONNECTOR_PAGE}${connector.id}`)
  if (opened !== undefined) {
    return (
      <section className={css.section} data-connectors>
        <ConnectorPage connector={opened} icon={ICONS[opened.id]} status={state.connectors[opened.packageName]}
          version={version} language={language} t={t} install={install} openPackage={openPackage} />
      </section>
    )
  }
  if (editServer !== undefined && editServer.raw !== undefined) {
    const raw = editServer.raw
    const running = editServer.state === 'on' ? editServer : undefined
    const probeOpen = (): void => { probe(editServer.name) }
    const deleteOpen = (): void => {
      remove(editServer.id)
      setEditing(undefined)
    }
    return (
      <section className={css.section} data-connectors>
        <div className={css.headingRow}>
          <h3 className={css.heading}>{t('custom.title')}</h3>
          <div className={css.actions}>
            <Button variant="ghost" size="sm" onClick={closeEditing}>{t('close')}</Button>
          </div>
        </div>
        <ServerDetail key={editServer.id} initial={draftFromEntry(editServer.name, raw)}
          status={editServer} entry={raw} taken={customState.servers.filter(server => server !== editServer).map(server => server.name)}
          saving={customState.saving} t={t} account={null}
          probe={running === undefined ? undefined : customState.probes[running.name]}
          onProbe={running === undefined ? undefined : probeOpen}
          onDelete={editServer.inherited ? undefined : deleteOpen}
          onSave={onSaveEditing} idPrefix={`connectors-builtin-${editServer.id}`} />
      </section>
    )
  }
  const failed = CONNECTORS.find(connector => connector.packageName === state.failed)
  const custom = customState.status === 'unavailable' ? null : (
    <div data-connectors-custom>
      <div className={css.headingRow}>
        <h3 className={css.heading}>{t('custom.title')}</h3>
        <div className={css.actions}>
          <Button variant="outline" size="sm" onClick={props.openImport}>{t('import.action')}</Button>
          <Button variant="primary" size="sm" onClick={props.openAdd}>{t('custom.add')}</Button>
        </div>
      </div>
      {customState.status === 'error'
        ? (
          <p className={css.notice} role="alert">
            {t('custom.loadFailed')}
            <Button variant="ghost" size="sm" onClick={props.retryCustom}>{t('retry')}</Button>
          </p>
        )
        : null}
      {customState.servers.length === 0
        ? <p className={css.description}>{t('custom.empty')}</p>
        : (
          <ul className={css.list}>
            {customState.servers.map(server => (
              <CustomServerRow key={server.id} server={server} t={t} toggleServer={toggleServer}
                onEdit={setEditing} />
            ))}
          </ul>
        )}
    </div>
  )
  return (
    <section className={css.section} data-connectors>
      <div className={css.headingRow}>
        <h3 className={css.heading}>{t('official')}</h3>
      </div>
      {state.status === 'error'
        ? (
          <p className={css.notice} role="alert">
            {t('loadFailed')}
            <Button variant="ghost" size="sm" onClick={retry}>{t('retry')}</Button>
          </p>
        )
        : null}
      {failed === undefined
        ? null
        : <p className={css.notice} role="alert">{t('switchFailed', { name: t(`${failed.id}.title`) })}</p>}
      <ul className={css.list} aria-busy={state.status === 'loading'}>
        {CONNECTORS.map(connector => (
          <ConnectorRow key={connector.id} connector={connector} status={state.connectors[connector.packageName]}
            busy={state.busy.includes(connector.packageName)} version={version} t={t} install={install}
            openPackage={openPackage} openPage={openPage} setEnabled={setEnabled} />
        ))}
      </ul>
      {custom}
    </section>
  )
}

function CustomServerRow({ server, t, toggleServer, onEdit }: {
  readonly server: CustomServer
  readonly t: Translate<ConnectorsLocaleKey>
  readonly toggleServer: CustomServersFace['toggleServer']
  readonly onEdit: (id: string) => void
}): ReactNode {
  const onToggle = useCallback((enabled: boolean): void => { toggleServer(server, enabled) }, [server, toggleServer])
  const onEditServer = useCallback((): void => { onEdit(server.id) }, [onEdit, server.id])
  return (
    <li className={css.row} data-custom-server={server.id}>
      <div className={css.main}>
        <button type="button" className={`${css.title} ${css.open}`} onClick={onEditServer}>
          {server.name}
        </button>
      </div>
      <div className={css.end}>
        <Switch checked={server.state !== 'off'} label={t('custom.enableLabel', { name: server.name })}
          disabled={server.raw === undefined} onChange={onToggle} />
      </div>
    </li>
  )
}

function ConnectorRow({ connector, status, busy, version, t, install, openPackage, openPage, setEnabled }: {
  readonly connector: Connector
  readonly status: ConnectorStatus | undefined
  readonly busy: boolean
  readonly version: string | undefined
  readonly t: Translate<ConnectorsLocaleKey>
  readonly install: PluginTabProps['install']
  readonly openPackage: PluginTabProps['openPackage']
  readonly openPage: PluginTabProps['openPage']
  readonly setEnabled: ConnectorsFace['setEnabled']
}): ReactNode {
  const { id, packageName } = connector
  const title = t(`${id}.title`)
  const installed = status === 'installed' || status === 'enabled'
  const listed = status !== undefined
  const onToggle = useCallback((enabled: boolean): void => { setEnabled(packageName, enabled) }, [packageName, setEnabled])
  // FORK DIVERGENCE: a running install keeps the row's width steady and says what the button started.
  const [installing, setInstalling] = useState(false)
  const installConnector = useCallback((): void => {
    /* v8 ignore next -- the install button renders only once the connector declares a version */
    if (version === undefined) return
    setInstalling(true)
    install({ spec: `${packageName}@${version}`, title, version })
    // The page's own dialog takes over on the next turn, so the row stops showing progress then.
    void Promise.resolve().then(() => { setInstalling(false) })
  }, [install, packageName, title, version])
  return (
    <li className={listed ? `${css.row} ${css.link}` : css.row} data-connector={id}>
      <span className={css.icon} aria-hidden="true"><img src={ICONS[id]} width={36} height={36} alt="" /></span>
      <div className={css.main}>
        {listed
          ? (
            <button type="button" className={`${css.title} ${css.open}`} aria-label={t('openTitle', { name: title })}
              onClick={() => {
                if (installed) openPackage(packageName)
                else openPage(`${CONNECTOR_PAGE}${id}`)
              }}>{title}</button>
          )
          : <span className={css.title}>{title}</span>}
        <span className={css.description}>{t(`${id}.description`)}</span>
      </div>
      <div className={css.end}>
        {installed
          ? (
            <Switch checked={status === 'enabled'} label={title} disabled={busy}
              onChange={onToggle} />
          )
          : null}
        {installing
          ? <span className={css.progress} role="status" aria-live="polite">{t('installing')}</span>
          : status === 'missing' && version !== undefined
            ? (
              <Button variant="outline" size="sm" aria-label={t('installTitle', { name: title })}
                onClick={installConnector}>
                {t('install')}
              </Button>
            )
            : null}
      </div>
    </li>
  )
}
