/**
 * The Connectors tab: its actions beside the first heading, and the official connectors with their brand icons, each
 * with an Install action (or its install progress) or its enable switch, above the custom servers section.
 */
import { useCallback, useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderSlots, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PluginTabInstall } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import dingtalk from './assets/dingtalk.svg'
import feishu from './assets/feishu.svg'
import linear from './assets/linear.svg'
import notion from './assets/notion.svg'
import tencentDocs from './assets/tencent-docs.svg'
import tencentMeeting from './assets/tencent-meeting.svg'
import wecom from './assets/wecom.svg'
import { CONNECTORS, type Connector, type ConnectorId } from './connectors.ts'
import type { ConnectorsFace, ConnectorStatus } from './connectors-store.ts'
import type { CustomServersView } from './CustomServersSection.tsx'
import type { ConnectorsLocaleKey } from './locales.ts'
import css from './ConnectorsTab.module.css'

/** Each connector's brand icon, the same file its bundle declares. */
const ICONS: Readonly<Record<ConnectorId, string>> = {
  'feishu': feishu, 'wecom': wecom, 'dingtalk': dingtalk, 'tencent-meeting': tencentMeeting, 'notion': notion,
  'tencent-docs': tencentDocs, 'linear': linear,
}

/** The tab's own pages as the Plugins page keys them: the form of a new server, and one server's page by its row id. */
const NEW_PAGE = 'new'
const SERVER_PAGE = 'server:'

/** The custom servers view a page key of the Plugins page names; no key is the lists. */
function viewOf(page: string | undefined): CustomServersView {
  if (page === undefined) return { kind: 'list' }
  return page.startsWith(SERVER_PAGE) ? { kind: 'server', id: page.slice(SERVER_PAGE.length) } : { kind: 'new' }
}

/** What the Connectors tab passes to each of its actions: the change of the view it shows. */
export interface ConnectorsActionOwnerProps {
  readonly setView: (view: CustomServersView) => void
}

/** The open action of a host that has no bundle page to open. */
const openNothing = (): void => {}

/**
 * Tab props: the Plugins page's install, open, and own-page callbacks, the tab's actions and custom servers section,
 * the dictionary, and the injected face.
 */
export type ConnectorsTabProps = InjectFace<ConnectorsFace> & PropsRenderSlots<'connectors.actions' | 'connectors.custom'>
  & PropsLocale<'connectors'> & {
    /** A page the Plugins page has open in this tab, when its host draws the tab's pages. */
    readonly page?: string | undefined
    /** Open one of the tab's own pages, when its host draws them. */
    readonly openPage?: ((page: string) => void) | undefined
    /** Return to the tab's lists, when its host draws the tab's pages. */
    readonly closePage?: (() => void) | undefined
    /** The install action of the host that draws this tab, when it is the Plugins page. */
    readonly install?: ((spec: string, title: string, version: string | undefined) => void) | undefined
    /** The open action of the host that draws this tab, when it is the Plugins page. */
    readonly openPackage?: ((packageName: string) => void) | undefined
    /**
     * Whether the host draws this tab's own pages. A host that renders the tab as one surface of its own (the SDKWork
     * market's built-in view) passes false, and the tab then keeps its lists and its custom servers section always.
     */
    readonly showPages?: boolean
  }

/**
 * List every official connector above the custom servers section, with the tab's actions at the end of the first
 * heading's row; a missing connector installs at the running release through the page's install dialog, and an
 * installed one carries its enable switch and opens its page from anywhere else on its row. A server's page is one of
 * the tab's own pages on the Plugins page: while one is open, the tab shows only the custom servers section, under the
 * crumb the Plugins page draws.
 * @param props - the owner's callbacks, the actions' and the section's slots, the dictionary, and the connectors' states.
 * @returns the tab's content.
 */
export function ConnectorsTab(props: ConnectorsTabProps): ReactNode {
  const { t, setPage, ensure, retry, setEnabled, version } = props
  // A host that renders this tab as one surface of its own has no Plugins page behind it, so its installs start from
  // the section's own add flow and its rows open nothing.
  const install = props.install
  const openPackage = props.openPackage ?? openNothing
  // The tab keeps its own page when its host draws one; a host that renders the tab as a single surface passes none.
  const page = props.page
  const openPage = props.openPage ?? undefined
  const closePage = props.closePage ?? undefined
  const pages = props.showPages !== false
  const connectors = props.connectors
  // The face carries its state source as plain data, so the tab subscribes to it directly: the renderer's hook binding
  // for the inject face's `hooks` compartment does not resolve for `useConnectors` in this tab.
  const state = useSyncExternalStore(
    useCallback((notify: () => void) => connectors.subscribe(notify), [connectors]),
    useCallback(() => connectors.getSnapshot(), [connectors]),
    useCallback(() => connectors.getSnapshot(), [connectors]),
  )
  // The connectors' face installs and opens through the page, whose callbacks the tab receives on every render. A host
  // that draws no pages of its own has no install action to offer, so the face reports the missing one instead.
  const installAction = install === undefined ? undefined : (target: PluginTabInstall): void => {
    install(target.spec, target.title, target.version)
  }
  useEffect(() => {
    setPage(installAction === undefined
      ? { openPackage }
      : { install: installAction, openPackage })
  }, [setPage, installAction, openPackage])
  useEffect(() => { ensure() }, [ensure])
  const customView = viewOf(page)
  const setCustomView = (view: CustomServersView): void => {
    switch (view.kind) {
      case 'list': closePage?.(); return
      case 'new': openPage?.(NEW_PAGE); return
      case 'server': openPage?.(`${SERVER_PAGE}${view.id}`); return
      /* v8 ignore next -- closed view union */
      default: assertNever(view)
    }
  }
  const custom = props.renderSlot('connectors.custom', { view: customView, setView: setCustomView })
  // A custom server's page replaces the tab's lists.
  if (pages && customView.kind !== 'list') return <section className={css.section} data-connectors>{custom}</section>
  const failed = CONNECTORS.find(connector => connector.packageName === state.failed?.packageName)
  const failure = failed === undefined ? undefined
    : state.failed?.kind === 'install'
      ? t('installFailed', { name: t(`${failed.id}.title`) })
      : t('switchFailed', { name: t(`${failed.id}.title`) })
  return (
    <section className={css.section} data-connectors>
      <div className={css.headingRow}>
        <h3 className={css.heading}>{t('official')}</h3>
        <div className={css.actions}>{props.renderSlot('connectors.actions', { setView: setCustomView })}</div>
      </div>
      {state.status === 'error'
        ? (
          <p className={css.notice} role="alert">
            {t('loadFailed')}
            <Button variant="ghost" size="sm" onClick={retry}>{t('retry')}</Button>
          </p>
        )
        : null}
      {failure === undefined ? null : <p className={css.notice} role="alert">{failure}</p>}
      <ul className={css.list} aria-busy={state.status === 'loading'}>
        {CONNECTORS.map(connector => (
          <ConnectorRow key={connector.id} connector={connector} status={state.connectors[connector.packageName]}
            busy={state.busy.includes(connector.packageName)} installing={state.installing.includes(connector.packageName)}
            version={version} t={t} install={install} openPackage={openPackage} setEnabled={setEnabled} />
        ))}
      </ul>
      {custom}
    </section>
  )
}

function ConnectorRow({ connector, status, busy, installing, version, t, install, openPackage, setEnabled }: {
  readonly connector: Connector
  readonly status: ConnectorStatus | undefined
  readonly busy: boolean
  readonly installing: boolean
  readonly version: string | undefined
  readonly t: Translate<ConnectorsLocaleKey>
  readonly install: ConnectorsFace['install']
  readonly openPackage: ConnectorsFace['openPackage']
  readonly setEnabled: ConnectorsFace['setEnabled']
}): ReactNode {
  const { id, packageName } = connector
  const title = t(`${id}.title`)
  const installed = status === 'installed' || status === 'enabled'
  const onToggle = useCallback((enabled: boolean): void => { setEnabled(packageName, enabled) }, [packageName, setEnabled])
  const onOpen = useCallback((): void => { openPackage(packageName) }, [openPackage, packageName])
  // A connector whose install is running shows its progress instead of the button that started it.
  const showInstall = !installed && !installing && status === 'missing' && version !== undefined
  const installConnector = useCallback((): void => {
    /* v8 ignore next -- the install button renders only once the connector declares a version */
    if (version === undefined) return
    install(`${packageName}@${version}`, title, version)
  }, [install, packageName, title, version])
  return (
    <li className={installed ? `${css.row} ${css.link}` : css.row} data-connector={id}>
      <span className={css.icon} aria-hidden="true"><img src={ICONS[id]} width={36} height={36} alt="" /></span>
      <div className={css.main}>
        {installed
          ? (
            <button type="button" className={`${css.title} ${css.open}`} aria-label={t('openTitle', { name: title })}
              onClick={onOpen}>{title}</button>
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
          : null}
        {showInstall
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
