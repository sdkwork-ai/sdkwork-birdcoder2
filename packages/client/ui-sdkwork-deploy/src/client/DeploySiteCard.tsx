/**
 * The conversation card a `sdkwork_deploy_app` result renders.
 *
 * A `publish` result renders the published site's name, address, environment
 * and status; a `create` result renders the registered application as one
 * compact row with its cover, name, type and lifecycle status. Either row
 * opens the application's panel in the right Sidebar.
 *
 * The result's structured facts arrive through the tool's recorded presentation
 * metadata (`meta.deploy`), so the card never parses the model-facing text.
 */
import { useState, type ReactNode } from 'react'
import type { SdkworkDeployApp, SdkworkDeploySite } from '@deepseek-ai/dsh-tool-sdkwork-deploy/types'
import { StateDot, Tag, useClipboardCopy } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DeployToolOutput } from '@deepseek-ai/dsh-tool-sdkwork-deploy'
import type { NS } from './locales.ts'
import css from './DeploySiteCard.module.css'

/** What the card may ask its owning plugin to do. */
export interface DeploySiteCardInjected {
  /** Open the site panel tab on the published site. */
  openSite(site: SdkworkDeploySite): void
  /** Open the same panel on an application that has not published yet. */
  openApp(app: SdkworkDeployApp): void
}

/** The card's composed props. */
export type DeploySiteCardProps = ToolCallViewProps & PropsLocale<typeof NS> & InjectFace<DeploySiteCardInjected>

/**
 * Read the structured result the tool recorded for this card.
 * @param meta - the recorded tool presentation metadata, when it settled.
 * @returns the lifecycle outcome, or undefined while the call runs or when an
 *   older result carries no metadata.
 */
export function readDeployOutput(meta: unknown): DeployToolOutput | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined
  const deploy = (meta as { deploy?: unknown }).deploy
  if (typeof deploy !== 'object' || deploy === null) return undefined
  const record = deploy as Partial<DeployToolOutput>
  if (record.ok !== true && record.ok !== false) return undefined
  return record as DeployToolOutput
}

/**
 * Render one deploy call.
 * @param props - tool call state, copy and the panel opener.
 * @returns the running row, the published site card, or the reported failure.
 */
export function DeploySiteCard(props: DeploySiteCardProps): ReactNode {
  if (props.phase === 'preparing') return <RunningCard label={props.t('site.card.running')} />
  if (props.phase === 'start') {
    return <RunningCard label={props.block.args?.text('action') === 'create' ? props.t('app.card.running') : props.t('site.card.running')} />
  }
  const output = readDeployOutput(props.block.meta)
  if (output?.ok === true && output.app !== undefined) {
    return <RegisteredAppCard app={output.app} t={props.t} openApp={props.openApp} />
  }
  if (output?.ok === true && output.site !== undefined) {
    return <PublishedCard site={output.site} t={props.t} openSite={props.openSite} />
  }
  if (output?.ok === false) {
    return <FailedCard
      title={props.t(props.block.args?.text('action') === 'create' ? 'app.card.failed' : 'site.card.failed')}
      stage={output.stage}
      message={output.message}
    />
  }
  const detail = props.block.content.map(item => item.type === 'text' ? item.text : '').join('\n').trim()
  return <FailedCard
    title={props.t(props.block.args?.text('action') === 'create' ? 'app.card.failed' : 'site.card.failed')}
    message={detail === '' ? props.block.error?.code : detail}
  />
}

/** A call that has not settled yet. */
function RunningCard({ label }: { label: string }): ReactNode {
  return <div className={css.running} data-tool="sdkwork_deploy_app" data-state="running">
    <StateDot state="ongoing" size={14} />
    <span>{label}</span>
  </div>
}

/** The published site: mark, name, address, status and the panel affordance. */
function PublishedCard({ site, t, openSite }: {
  site: SdkworkDeploySite
  t: DeploySiteCardProps['t']
  openSite: DeploySiteCardInjected['openSite']
}): ReactNode {
  const { copied, onCopy } = useClipboardCopy(site.siteUrl ?? '')
  const [coverFailed, setCoverFailed] = useState(false)
  const initial = site.appName.trim().charAt(0).toUpperCase() || '?'
  const live = site.appStatus === undefined || site.appStatus === 'ACTIVE'
  return <button
    type="button"
    className={css.card}
    data-tool="sdkwork_deploy_app"
    data-state="published"
    aria-label={t('site.card.open', { name: site.appName })}
    onClick={() => { openSite(site) }}
  >
    {site.coverUrl !== undefined && !coverFailed
      ? <img
        className={css.cover}
        src={site.coverUrl}
        alt={t('site.card.coverAlt', { name: site.appName })}
        loading="lazy"
        onError={() => { setCoverFailed(true) }}
      />
      : <span className={css.mark} aria-hidden>{initial}</span>}
    <span className={css.body}>
      <span className={css.titleRow}>
        <span className={css.name}>{site.appName}</span>
        <Tag tone={live ? 'info' : 'neutral'}>{live ? t('site.card.public') : t('site.card.offline')}</Tag>
      </span>
      <span className={css.urlRow}>
        <span className={css.url}>{site.siteUrl ?? site.domain ?? t('site.card.noAddress')}</span>
        {site.domainDefault === true ? <span className={css.defaultDomain}>{t('site.card.defaultDomain')}</span> : null}
        {site.domainKind === 'CUSTOM' && site.domainVerificationStatus !== undefined && site.domainVerificationStatus !== 'VERIFIED'
          ? <span className={css.defaultDomain}>{t('site.card.domainUnverified')}</span>
          : null}
        {site.siteUrl === undefined ? null : <span
          role="button"
          tabIndex={0}
          className={css.copy}
          aria-label={t('site.card.copy')}
          onClick={(event) => { event.stopPropagation(); onCopy() }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            event.stopPropagation()
            onCopy()
          }}
        >{copied ? t('site.card.copied') : t('site.card.copy')}</span>}
      </span>
      <span className={css.meta}>
        <StoreStatusLabel status={site.appStatus} t={t} />
        <span className={css.separator} aria-hidden>·</span>
        <span>{site.environment}</span>
        {site.version === undefined ? null : <>
          <span className={css.separator} aria-hidden>·</span>
          <span>{t('site.versionPrefix')}{site.version}</span>
        </>}
      </span>
    </span>
    <span className={css.chevron} aria-hidden>›</span>
  </button>
}

/**
 * The registered application: one compact row carrying its cover, name, type,
 * environment and lifecycle status. Selecting it opens the application panel.
 */
function RegisteredAppCard({ app, t, openApp }: {
  app: SdkworkDeployApp
  t: DeploySiteCardProps['t']
  openApp: DeploySiteCardInjected['openApp']
}): ReactNode {
  const [coverFailed, setCoverFailed] = useState(false)
  const initial = app.appName.trim().charAt(0).toUpperCase() || '?'
  return <button
    type="button"
    className={css.card}
    data-tool="sdkwork_deploy_app"
    data-state="created"
    aria-label={t('app.card.open', { name: app.appName })}
    onClick={() => { openApp(app) }}
  >
    {app.coverUrl !== undefined && !coverFailed
      ? <img
        className={css.cover}
        src={app.coverUrl}
        alt={t('site.card.coverAlt', { name: app.appName })}
        loading="lazy"
        onError={() => { setCoverFailed(true) }}
      />
      : <span className={css.mark} aria-hidden>{initial}</span>}
    <span className={css.body}>
      <span className={css.titleRow}>
        <span className={css.name}>{app.appName}</span>
        <Tag tone={app.created ? 'info' : 'neutral'}>
          {app.created ? t('app.card.created') : t('app.card.exists')}
        </Tag>
      </span>
      <span className={css.meta}>
        <span>{appKindLabel(app.appKind, t)}</span>
        <span className={css.separator} aria-hidden>·</span>
        <span>{app.environment}</span>
        {app.appStatus === undefined ? null : <>
          <span className={css.separator} aria-hidden>·</span>
          <span>{appStatusLabel(app.appStatus, t)}</span>
        </>}
        {app.linkageRecorded === false ? <>
          <span className={css.separator} aria-hidden>·</span>
          <span>{t('app.card.linkageMissing')}</span>
        </> : null}
        {app.environmentActive === false ? <>
          <span className={css.separator} aria-hidden>·</span>
          <span>{t('app.card.environmentPending')}</span>
        </> : null}
      </span>
    </span>
    <span className={css.chevron} aria-hidden>›</span>
  </button>
}

/** Console application kind → its dictionary key. */
const APP_KIND_KEYS: Readonly<Record<string, 'library.type.h5' | 'library.type.pcWeb' | 'library.type.staticWeb' | 'library.type.desktop' | 'library.type.miniProgram' | 'library.type.android' | 'library.type.ios' | 'library.type.harmonyos' | 'library.type.apiService' | 'library.type.multiPlatform' | 'library.type.unknown'>> = {
  H5_WEB: 'library.type.h5',
  SPA_WEB: 'library.type.pcWeb',
  PC_WEB: 'library.type.pcWeb',
  STATIC_WEB: 'library.type.staticWeb',
  DESKTOP_APP: 'library.type.desktop',
  WECHAT_MINIPROGRAM: 'library.type.miniProgram',
  DOUYIN_MINIPROGRAM: 'library.type.miniProgram',
  ANDROID_APP: 'library.type.android',
  IOS_APP: 'library.type.ios',
  HARMONYOS_APP: 'library.type.harmonyos',
  API_SERVICE: 'library.type.apiService',
  FLUTTER_APP: 'library.type.multiPlatform',
}

/** Localized label of one console application kind. */
function appKindLabel(kind: string | undefined, t: DeploySiteCardProps['t']): string {
  return t((kind === undefined ? undefined : APP_KIND_KEYS[kind]) ?? 'library.type.unknown')
}

/** Application status → its dictionary key. */
const APP_STATUS_KEYS: Readonly<Record<string, 'deployments.status.active' | 'deployments.status.paused' | 'deployments.status.archived' | 'deployments.status.draft' | 'deployments.status.ready' | 'deployments.status.failed'>> = {
  ACTIVE: 'deployments.status.active',
  PAUSED: 'deployments.status.paused',
  ARCHIVED: 'deployments.status.archived',
  DRAFT: 'deployments.status.draft',
  READY: 'deployments.status.ready',
  FAILED: 'deployments.status.failed',
}

/** Localized label of one application status. */
function appStatusLabel(status: string, t: DeploySiteCardProps['t']): string {
  return t(APP_STATUS_KEYS[status] ?? 'site.status.unknown')
}

/** The reported failure: the stopping stage and its detail. */
function FailedCard({ title, stage, message }: {
  title: string
  stage?: string
  message?: string
}): ReactNode {
  return <div className={css.failure} data-tool="sdkwork_deploy_app" data-state="error">
    <StateDot state="error" size={10} />
    <span className={css.failureText}>
      <span className={css.failureTitle}>{title}{stage === undefined ? '' : ` · ${stage}`}</span>
      {message === undefined ? null : <span className={css.failureDetail}>{message}</span>}
    </span>
  </div>
}

/** The application's live status in the card's own copy. */
function StoreStatusLabel({ status, t }: { status: string | undefined; t: DeploySiteCardProps['t'] }): ReactNode {
  const key = status === 'ACTIVE' ? 'site.status.running'
    : status === 'PAUSED' ? 'site.status.paused'
      : status === 'ARCHIVED' ? 'site.status.archived'
        : status === 'DRAFT' ? 'deployments.status.draft'
          : status === 'READY' ? 'deployments.status.ready'
            : status === 'FAILED' ? 'deployments.status.failed'
              : undefined
  return <span>{key === undefined ? t('site.status.unknown') : t(key)}</span>
}
