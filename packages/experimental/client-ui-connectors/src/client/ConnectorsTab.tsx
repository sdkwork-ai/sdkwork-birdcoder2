/**
 * The Connectors tab: its actions beside the first heading, and the official connectors with their brand icons, each
 * with an Install action or its enable switch, above the custom servers section; and the page of a connector the
 * profile does not hold.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderSlots, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PluginTabProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { assertNever } from '@deepseek-ai/dsh-util-values'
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
import type { CustomServersView } from './CustomServersSection.tsx'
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
const NEW_PAGE = 'new'
const SERVER_PAGE = 'server:'
const CONNECTOR_PAGE = 'connector:'

/** The custom servers view a page key of the Plugins page names; no key is the lists. */
function viewOf(page: string | undefined): CustomServersView {
  if (page === undefined) return { kind: 'list' }
  return page.startsWith(SERVER_PAGE) ? { kind: 'server', id: page.slice(SERVER_PAGE.length) } : { kind: 'new' }
}

/** A host that draws the tab as one surface of its own: the Plugins page actions it cannot supply do nothing. */
const noAction = (): void => {}

/** What the Connectors tab passes to each of its actions: the change of the view it shows. */
export interface ConnectorsActionOwnerProps {
  readonly setView: (view: CustomServersView) => void
}

/**
 * Tab props: the Plugins page's install, open, and own-page callbacks, the tab's actions and custom servers section,
 * the dictionary, and the injected face.
 *
 * FORK DIVERGENCE: the Plugins page's callbacks are optional rather than `PropsRuntime<'plugins.tab'>`, because the
 * fork's Markets page also draws this same component as one surface of its own (`connectors.builtin`), where no
 * Plugins page exists to supply them.
 */
export type ConnectorsTabProps = PropsRenderSlots<'connectors.actions' | 'connectors.custom'>
  & PropsLocale<'connectors'> & InjectFace<ConnectorsFace> & {
    /** The page's install action; absent in a host that draws the tab as one surface of its own. */
    readonly install?: PluginTabProps['install'] | undefined
    /** The page's open action; absent in a host that draws the tab as one surface of its own. */
    readonly openPackage?: PluginTabProps['openPackage'] | undefined
    /** The tab's own page the Plugins page has open, when its host draws the tab's pages. */
    readonly page?: string | undefined
    /** Open one of the tab's own pages, when its host draws them. */
    readonly openPage?: ((page: string) => void) | undefined
    /** Return to the tab's lists, when its host draws the tab's pages. */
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
 * outside its action: an installed connector's page on Installed, and otherwise a page of the tab's own. A connector's
 * and a server's page are the tab's own pages on the Plugins page: while one is open, the tab shows only that page,
 * under the crumb the Plugins page draws.
 * @param props - the owner's callbacks, the actions' and the section's slots, the dictionary, and the connectors' states.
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
  const closePage = pages ? props.closePage ?? noAction : noAction
  const state = props.useConnectors(snapshot => snapshot)
  const language = props.useLocale(snapshot => snapshot.active)
  useEffect(() => { ensure() }, [ensure])
  const opened = CONNECTORS.find(connector => page === `${CONNECTOR_PAGE}${connector.id}`)
  if (opened !== undefined) {
    return (
      <section className={css.section} data-connectors>
        <ConnectorPage connector={opened} icon={ICONS[opened.id]} status={state.connectors[opened.packageName]}
          version={version} language={language} t={t} install={install} openPackage={openPackage} />
      </section>
    )
  }
  const customView = viewOf(page)
  const setCustomView = (view: CustomServersView): void => {
    switch (view.kind) {
      case 'list': closePage(); return
      case 'new': openPage(NEW_PAGE); return
      case 'server': openPage(`${SERVER_PAGE}${view.id}`); return
      /* v8 ignore next -- closed view union */
      default: assertNever(view)
    }
  }
  const custom = props.renderSlot('connectors.custom', { view: customView, setView: setCustomView })
  // A custom server's page replaces the tab's lists.
  if (customView.kind !== 'list') return <section className={css.section} data-connectors>{custom}</section>
  const failed = CONNECTORS.find(connector => connector.packageName === state.failed)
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
