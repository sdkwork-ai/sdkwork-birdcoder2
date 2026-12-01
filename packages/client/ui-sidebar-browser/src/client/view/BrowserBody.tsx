/** Common browser chrome; a presentation adapter attaches the page inside its content container. */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import {
  Button,
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconCloseOutlineRegular,
  IconClockOutlineRegular,
  IconEllipsisOutlineRegular,
  IconGlobeOutlineRegular,
  IconGaugeOutlineRegular,
  IconInspectOutlineRegular,
  IconLinkOutlineRegular,
  IconPlusOutlineRegular,
  IconRefreshOutlineRegular, Tooltip,
  IconRightUpOutlineRegular,
  IconSearchOutlineRegular,
  IconShieldOutlineRegular,
  IconSpeakerOutlineRegular,
  IconWarningTriangleOutlineRegular,
  writeClipboard,
  SHIELD_OUTLINE_PATH,
  ICON_REGULAR_STROKE,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BrowserChromeState, BrowserInjected } from '../browser/BrowserController.ts'
import { emptyBrowserFrame } from '../browser/BrowserFrame.ts'
import { currentBrowserTarget } from '../browser/BrowserPersistence.ts'
import { createBookmarkList, createHistoryList, useBookmarkList, useHistoryList } from '../browser/collections.ts'
import type { BrowserStore } from '../browser/store.ts'
import { BROWSER_KIND } from '../definition.tsx'
import css from './Browser.module.css'

const EMPTY_FRAME = emptyBrowserFrame()

/** Fallback chrome state before a controller answers (a tab with no live page). */
/** How many additional Browser pages one Session's strip may hold. */
const MAX_SIBLING_PAGES = 12

const EMPTY_CHROME = {
  panel: undefined, find: { query: '', matches: 0, activeMatch: 0 }, notice: undefined, muted: false,
} satisfies BrowserChromeState

function SandboxPolicyIcon({ sandboxed }: { readonly sandboxed: boolean }): ReactNode {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d={SHIELD_OUTLINE_PATH} stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} strokeLinejoin="round" />
      {sandboxed
        ? <path d="M12.1654 5.7552L8.9447 9.41475C8.73044 9.65816 8.53628 9.8804 8.35774 10.0423C8.1713 10.2114 7.94235 10.3717 7.64016 10.4254C7.48207 10.4535 7.32 10.4552 7.16151 10.4294C6.85843 10.3801 6.62728 10.2223 6.43836 10.0559C6.25752 9.89653 6.06037 9.67732 5.84264 9.43705L4.72925 8.20897L5.63557 7.38707L6.74897 8.61594C6.98603 8.87755 7.12974 9.03533 7.24673 9.13839C7.31033 9.19443 7.34485 9.21476 7.35823 9.22122C7.38068 9.22484 7.40352 9.22515 7.42593 9.22122C7.40522 9.22502 7.42893 9.23294 7.53583 9.136C7.65132 9.03126 7.79316 8.87139 8.02643 8.60638L11.2479 4.94763L12.1654 5.7552Z" fill="currentColor" />
        : <path d="M10.6074 4.40278L8.00975 6.99973L10.6074 9.59739L9.59736 10.6074L6.9997 8.00978L4.40274 10.6074L3.3927 9.59739L5.98966 6.99973L3.3927 4.40278L4.40274 3.39273L6.9997 5.98969L9.59736 3.39273L10.6074 4.40278Z" fill="currentColor" transform="translate(1.2 0.8)" />}
    </svg>
  )
}

/** The star glyph; the saved state fills it, matching every browser's own toggle. */
function BookmarkStar({ filled }: { readonly filled: boolean }): ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M8 1.75l1.94 3.93 4.34.63-3.14 3.06.74 4.32L8 11.65l-3.88 2.04.74-4.32L1.72 6.31l4.34-.63L8 1.75z"
        stroke="currentColor"
        strokeWidth={ICON_REGULAR_STROKE}
        strokeLinejoin="round"
        fill={filled ? 'currentColor' : 'none'}
      />
    </svg>
  )
}

/** The bookmark list glyph (a ribbon over a page), distinct from the star toggle. */
function BookmarkListIcon(): ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="M3.5 2.5h9v11l-4.5-3-4.5 3v-11z" stroke="currentColor" strokeWidth={ICON_REGULAR_STROKE} strokeLinejoin="round" />
    </svg>
  )
}

/** Browser body props assembled by the tab seat. */
export type BrowserBodyProps = PropsRuntime<'sidebar.right.pane.tab'>
  & PropsStore<BrowserStore>
  & PropsLocale<'sidebarBrowser'>
  & InjectFace<BrowserInjected>

/** The glyph the address field leads with, following what the page actually is. */
function AddressGlyph({ url }: { readonly url: string | undefined }): ReactNode {
  const scheme = ((): 'local' | 'https' | 'http' | undefined => {
    if (url === undefined) return undefined
    try {
      const parsed = new URL(url)
      if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname)) return 'local'
      return parsed.protocol === 'https:' ? 'https' : 'http'
    } catch {
      return undefined
    }
  })()
  if (scheme === undefined) return <span className={css.addressGlyph}><IconSearchOutlineRegular size={13} /></span>
  return (
    <span
      className={[css.addressGlyph, scheme === 'https' ? css.addressGlyphSecure : ''].join(' ')}
      data-browser-address-scheme={scheme}
    >
      <IconShieldOutlineRegular size={13} />
    </span>
  )
}

/** One clickable row in a popover list, with an optional trailing action. */
function ListRow(props: {
  readonly title: string
  readonly meta?: string
  readonly glyph?: ReactNode
  readonly onPick: () => void
  readonly action?: { readonly label: string; readonly glyph: ReactNode; readonly run: () => void }
}): ReactNode {
  return (
    <div className={css.row}>
      <button type="button" className={css.rowPick} onClick={props.onPick}>
        <span className={css.rowGlyph}>{props.glyph ?? <IconGlobeOutlineRegular size={13} />}</span>
        <span className={css.rowBody}>
          <span className={css.rowTitle}>{props.title}</span>
          {props.meta !== undefined && <span className={css.rowMeta}>{props.meta}</span>}
        </span>
      </button>
      {props.action !== undefined && (
        <button
          type="button"
          className={css.rowAction}
          aria-label={props.action.label}
          title={props.action.label}
          onClick={(event) => { event.stopPropagation(); props.action?.run() }}
        >
          {props.action.glyph}
        </button>
      )}
    </div>
  )
}

/** A popover shell: a titled header with a count and a scrollable body. */
function Popover(props: {
  readonly title: string
  readonly count?: number
  readonly narrow?: boolean
  readonly closeLabel: string
  readonly onClose: (event: { stopPropagation: () => void }) => void
  readonly children: ReactNode
}): ReactNode {
  return (
    <div
      className={[css.popover, props.narrow === true ? css.popoverNarrow : ''].join(' ')}
      role="dialog"
      aria-label={props.title}
      onClick={(event) => { event.stopPropagation() }}
    >
      <div className={css.popoverHeader}>
        <span>{props.title}</span>
        {props.count !== undefined && <span className={css.popoverCount}>{props.count}</span>}
        <span className={css.popoverSpacer} />
        <button type="button" className={css.rowAction} aria-label={props.closeLabel} title={props.closeLabel} onClick={props.onClose}>
          <IconCloseOutlineRegular size={12} />
        </button>
      </div>
      <div className={css.popoverScroll}>{props.children}</div>
    </div>
  )
}

/** Render provider-neutral navigation state and the professional browser chrome. */
export function BrowserBody(props: BrowserBodyProps): ReactNode {
  const {
    mount, loadUrl, restore, goBack, goForward, reload, reloadIgnoringCache, stop, setSandbox,
    zoom, setZoom, toggleMute, print, openDevTools, setPanel, find, findNext, closeFind, setNotice,
    useBrowserState, useBrowserChrome, useStore, useTabInfo, t,
  } = props
  const { tab } = useTabInfo()
  const sessionId = tab.contentId
  useEffect(() => tab.actions.bindCommands({ refresh: () => { reload(tab.id) } }), [tab.actions, tab.id, reload])
  const saved = useStore(state => state.byTab[tab.id])
  const initial = useRef(saved)
  const initialUrl = useRef(tab.navigation.params?.url)
  const viewportId = useId()
  const [mountEpoch, setMountEpoch] = useState(0)
  const state = useBrowserState(tab.id)
  const chrome = useBrowserChrome(tab.id) ?? EMPTY_CHROME
  const frame = state?.frame ?? EMPTY_FRAME
  const restoreTarget = state === undefined ? currentBrowserTarget(initial.current) : state.restoreTarget
  const target = frame.target ?? restoreTarget
  // A settled frame is either observed or, on a carrier that cannot read the new
  // page address, unknown; both leave the saved address as the one the chrome
  // acts on.
  const settled = frame.address === 'observed' || frame.address === 'unknown'
  // Stop is only offered while the carrier has a load it can actually abandon;
  // a settling iframe reports loading until its load event.
  const stoppable = frame.stoppable ?? frame.canStop !== false
  const committedUrl = settled ? target?.url : undefined
  const [draft, setDraft] = useState<string | undefined>(undefined)
  const [addressFocused, setAddressFocused] = useState(false)
  const [copied, setCopied] = useState(false)
  const addressRef = useRef<HTMLInputElement | null>(null)
  const bookmarks = useBookmarkList(sessionId)
  const history = useHistoryList(sessionId)

  useLayoutEffect(() => {
    const hide = mount({
      tabId: tab.id, signal: tab.signal, viewportId, applicationOrigin: window.location.origin,
      initial: initial.current, initialUrl: initialUrl.current,
      openTab: (url) => { tab.actions.openTab('browser', { params: { url }, revealIfOpened: false }) },
    })
    setMountEpoch(value => value + 1)
    return hide
  }, [mount, tab.id, tab.signal, tab.actions, viewportId, props.actions])

  // The field shows the draft while the user edits, the committed address
  // otherwise; a new committed address (back/forward, a link) drops the draft.
  const addressRevision = state?.addressRevision ?? 0
  const shownAddress = draft ?? target?.url ?? initialUrl.current ?? ''
  useEffect(() => { setDraft(undefined) }, [addressRevision])

  // Every committed page is one visit, recorded once per URL change.
  const visitedUrl = frame.address === 'observed' ? target?.url : undefined
  const visitedTitle = target?.title
  useEffect(() => {
    if (visitedUrl !== undefined) createHistoryList(sessionId).visit(visitedUrl, visitedTitle ?? visitedUrl)
  }, [visitedUrl, visitedTitle, sessionId])

  // Keyboard grammar of the real thing: Ctrl/Cmd+F finds, Ctrl/Cmd+± zooms,
  // Escape closes whatever the chrome opened. Capture phase so the page never
  // sees a shortcut the chrome already handled.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      const primary = event.ctrlKey || event.metaKey
      if (event.key === 'Escape' && chrome.panel !== undefined) {
        event.preventDefault()
        if (chrome.panel === 'find') closeFind(tab.id)
        else setPanel(tab.id, undefined)
        return
      }
      if (!primary) return
      if (event.key === 'f' || event.key === 'F') { event.preventDefault(); setPanel(tab.id, 'find') }
      else if (event.key === '=' || event.key === '+') { event.preventDefault(); zoom(tab.id, 1) }
      else if (event.key === '-') { event.preventDefault(); zoom(tab.id, -1) }
      else if (event.key === '0') { event.preventDefault(); setZoom(tab.id, 100) }
    }
    const root = document.querySelector<HTMLElement>(`[data-browser-root="${tab.id}"]`)
    root?.addEventListener('keydown', onKey, true)
    return () => { root?.removeEventListener('keydown', onKey, true) }
  }, [chrome.panel, tab.id, zoom, setZoom, setPanel, closeFind])

  const unknown = frame.address === 'unknown'
  const externalUrl = unknown ? undefined : target?.url
  const sandboxed = frame.sandboxEnabled
  const failure = state?.addressFailure
  const error = frame.error
  const zoomPercent = frame.zoomPercent ?? 100
  const panel = chrome.panel
  const isBookmarked = committedUrl !== undefined && bookmarks.has(committedUrl)
  const recents = useMemo(() => history.snapshot.slice(0, 8), [history.snapshot])

  /** Commit the address field: an address, or a web search when it reads as words. */
  const commit = (value: string): void => {
    const trimmed = value.trim()
    if (trimmed === '') return
    loadUrl(tab.id, trimmed)
    setDraft(undefined)
    setPanel(tab.id, undefined)
    addressRef.current?.blur()
  }

  const submit = (event: { preventDefault: () => void }): void => {
    event.preventDefault()
    commit(shownAddress)
  }

  /** Follow a suggestion, a bookmark, or a history row. */
  const navigate = (url: string): void => {
    loadUrl(tab.id, url)
    setDraft(undefined)
    setPanel(tab.id, undefined)
  }

  const toggleBookmark = (): void => {
    if (committedUrl === undefined) return
    if (isBookmarked) bookmarks.remove(committedUrl)
    else bookmarks.add(committedUrl, target?.title ?? committedUrl)
  }

  const copyLink = async (): Promise<void> => {
    if (committedUrl === undefined) return
    if (!await writeClipboard(committedUrl)) return
    setCopied(true)
    window.setTimeout(() => { setCopied(false) }, 1500)
  }

  const closePanel = (event: { stopPropagation: () => void }): void => {
    event.stopPropagation()
    setPanel(tab.id, undefined)
  }

  // Suggestions follow the standard browser order: typed address-bar history
  // first, then matching pages from the visit history.
  const suggestions = useMemo(() => {
    const needle = shownAddress.trim().toLowerCase()
    if (needle === '') return []
    return history.suggest(shownAddress, 6)
  }, [history, shownAddress])

  const showSuggestions = addressFocused && shownAddress.trim() !== '' && panel === undefined
  const queryLooksLikeAddress = shownAddress.trim() !== '' && /^[^\s/?#@]+\.[^\s/?#@]+$|^[a-z][a-z\d+.-]*:\/\//iu.test(shownAddress.trim())

  // Multi-page tabs: every other open Browser page of this Session is one chip,
  // which is how the reader keeps several sites side by side in one column.
  const pages = useStore(state => state.openTabs)
  // Join the strip once this page mounts, so a fresh page is listed from its
  // first paint instead of after its first navigation. The chip's text then
  // follows the committed title through the same `replace` write.
  useEffect(() => { props.actions.welcome(tab.id) }, [props.actions, tab.id])
  useEffect(() => {
    if (target?.title === undefined || target.title === '') return
    const current = (pages ?? []).find(page => page.tabId === tab.id)
    if (current?.title === target.title) return
    props.actions.replace(tab.id, {
      entries: [target], index: 0, request: undefined, navigation: { status: 'known', revision: 0 }, failure: undefined,
    })
  }, [target?.title, pages, props.actions, tab.id])
  const siblings = useMemo(
    () => (pages ?? []).filter(entry => entry.tabId !== tab.id),
    [pages, tab.id],
  )
  /** Open a fresh blank page beside this one. */
  const openNewTab = (): void => {
    tab.actions.openTab(BROWSER_KIND, { revealIfOpened: false })
  }
  /**
   * Open one page of this Session in the column. Every page is its own tab in
   * the sidebar strip; this action opens the saved address in a fresh page
   * instead of guessing the other tab's record, which the slot contract does
   * not expose for writing.
   * @param url - the saved address of the page to reopen.
   */
  const switchPage = (url: string): void => {
    tab.actions.openTab(BROWSER_KIND, { params: { url }, revealIfOpened: false })
  }
  /**
   * Give a page in the strip its own blank page. The host owns tab disposal,
   * so the strip's chip closes the page by opening a replacement beside it.
   */
  const closePage = (): void => {
    tab.actions.openTab(BROWSER_KIND, { revealIfOpened: false })
  }

  return (
    <div className={css.root} data-browser-root={tab.id}>
      <div className={css.strip} role="tablist" aria-label={t('tabs')}>
        <div className={[css.chip, css.chipActive].join(' ')} role="tab" aria-selected data-browser-page-chip="active">
          {frame.loading
            ? <span className={css.chipLoading} aria-hidden />
            : <span className={css.chipIcon}><IconGlobeOutlineRegular size={12} /></span>}
          <span className={css.chipTitle}>{target?.title ?? t('tab.new')}</span>
        </div>
        {siblings.map(entry => (
          <button
            key={entry.tabId}
            type="button"
            role="tab"
            aria-selected={false}
            className={css.chip}
            title={entry.title}
            data-browser-page-chip="sibling"
            onClick={() => { if (entry.url !== undefined) switchPage(entry.url) }}
          >
            <span className={css.chipIcon}><IconGlobeOutlineRegular size={12} /></span>
            <span className={css.chipTitle}>{entry.title}</span>
            <span
              className={css.chipClose}
              role="button"
              aria-label={t('tab.close')}
              onClick={(event) => { event.stopPropagation(); closePage() }}
            >
              <IconCloseOutlineRegular size={10} />
            </span>
          </button>
        ))}
        <button
          type="button"
          className={css.stripAdd}
          aria-label={t('tab.new')}
          title={t('tab.new')}
          disabled={siblings.length >= MAX_SIBLING_PAGES}
          onClick={openNewTab}
        >
          <IconPlusOutlineRegular size={13} />
        </button>
      </div>
      <form className={css.toolbar} onSubmit={submit}>
        <Tooltip label={t('back')} side="bottom" delayMs={500}>
          <button type="button" className={css.tool} aria-label={t('back')} disabled={!frame.canGoBack} onClick={() => { goBack(tab.id) }}>
            <IconChevronLeftOutlineRegular size={15} />
          </button>
        </Tooltip>
        <Tooltip label={t('forward')} side="bottom" delayMs={500}>
          <button type="button" className={css.tool} aria-label={t('forward')} disabled={!frame.canGoForward} onClick={() => { goForward(tab.id) }}>
            <IconChevronRightOutlineRegular size={15} />
          </button>
        </Tooltip>
        {/*
          Reload stays first in the reading order and only gives way to Stop
          while a load is actually in flight, so the toolbar never hides the
          action the user reaches for most.
        */}
        {frame.loading && stoppable
          ? (
            <Tooltip label={t('stop')} side="bottom" delayMs={500}>
              <button type="button" className={css.tool} aria-label={t('stop')} onClick={() => { stop(tab.id) }}>
                <IconCloseOutlineRegular size={14} />
              </button>
            </Tooltip>
          )
          : (
            <Tooltip label={t('reload')} side="bottom" delayMs={500}>
              <button
                type="button" className={css.tool} aria-label={t('reload')}
                aria-keyshortcuts={tab.refreshShortcut?.aria}
                disabled={target === undefined || mountEpoch === 0}
                onClick={() => { reload(tab.id) }}
              >
                <IconRefreshOutlineRegular size={14} />
              </button>
            </Tooltip>
          )}
        <div className={[css.addressBox, unknown ? css.addressBoxUnknown : ''].join(' ')}>
          <AddressGlyph url={target?.url} />
          <input
            ref={addressRef}
            className={css.address}
            value={shownAddress}
            aria-label={t('address.placeholder')}
            placeholder={t('address.placeholder')}
            spellCheck={false}
            autoComplete="off"
            onFocus={(event) => { setAddressFocused(true); event.currentTarget.select() }}
            onBlur={() => { setAddressFocused(false) }}
            onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                setDraft(undefined)
                event.currentTarget.blur()
                return
              }
              if (event.key === 'Enter' && event.altKey) {
                // Alt+Enter follows the address in a second tab, like every browser.
                event.preventDefault()
                const value = shownAddress.trim()
                if (value !== '') {
                  tab.actions.openTab('browser', { params: { url: /^[a-z][a-z\d+.-]*:/iu.test(value) ? value : `https://${value}` }, revealIfOpened: false })
                  setDraft(undefined)
                }
              }
            }}
            onChange={(event) => { setDraft(event.currentTarget.value) }}
          />
          {unknown && <span className={css.addressChanged}>{t('address.changed')}</span>}
        </div>
        <button
          type="button"
          className={[css.tool, isBookmarked ? css.toolOn : ''].join(' ')}
          aria-label={t(isBookmarked ? 'bookmark.remove' : 'bookmark')}
          title={t(isBookmarked ? 'bookmark.remove' : 'bookmark')}
          aria-pressed={isBookmarked}
          disabled={committedUrl === undefined}
          onClick={toggleBookmark}
        >
          <BookmarkStar filled={isBookmarked} />
        </button>
        <Tooltip label={t('bookmarks')} side="bottom" delayMs={500}>
          <button
            type="button"
            className={[css.tool, panel === 'bookmarks' ? css.toolOn : ''].join(' ')}
            aria-label={t('bookmarks')}
            aria-pressed={panel === 'bookmarks'}
            onClick={() => { setPanel(tab.id, panel === 'bookmarks' ? undefined : 'bookmarks') }}
          >
            <BookmarkListIcon />
          </button>
        </Tooltip>
        <Tooltip label={t('history')} side="bottom" delayMs={500}>
          <button
            type="button"
            className={[css.tool, panel === 'history' ? css.toolOn : ''].join(' ')}
            aria-label={t('history')}
            aria-pressed={panel === 'history'}
            onClick={() => { setPanel(tab.id, panel === 'history' ? undefined : 'history') }}
          >
            <IconClockOutlineRegular size={14} />
          </button>
        </Tooltip>
        {sandboxed !== undefined && (
          <button
            type="button"
            className={[css.tool, sandboxed ? '' : css.sandboxOff].join(' ')}
            aria-label={t(sandboxed ? 'sandbox.disable' : 'sandbox.enable')}
            title={t(sandboxed ? 'sandbox.disable' : 'sandbox.enable')}
            aria-pressed={!sandboxed}
            onClick={() => { setSandbox(tab.id, !sandboxed) }}
          >
            <SandboxPolicyIcon sandboxed={sandboxed} />
          </button>
        )}
        <Tooltip label={t('more')} side="bottom" delayMs={500}>
          <button
            type="button"
            className={[css.tool, panel === 'menu' ? css.toolOn : ''].join(' ')}
            aria-label={t('more')}
            aria-haspopup="menu"
            aria-expanded={panel === 'menu'}
            onClick={() => { setPanel(tab.id, panel === 'menu' ? undefined : 'menu') }}
          >
            <IconEllipsisOutlineRegular size={15} />
          </button>
        </Tooltip>
        {showSuggestions && (
          <div className={css.popover} role="listbox" aria-label={t('address.complete')}>
            <div className={css.popoverScroll}>
              <ListRow
                title={queryLooksLikeAddress ? shownAddress.trim() : t('address.search', { query: shownAddress.trim() })}
                glyph={queryLooksLikeAddress ? <IconGlobeOutlineRegular size={13} /> : <IconSearchOutlineRegular size={13} />}
                onPick={() => { commit(shownAddress) }}
              />
              {suggestions.length > 0 && (
                <div className={css.popoverHeader}>{t('address.complete')}</div>
              )}
              {suggestions.map(entry => (
                <ListRow
                  key={entry.url}
                  title={entry.title}
                  meta={entry.url}
                  glyph={<IconClockOutlineRegular size={13} />}
                  onPick={() => { navigate(entry.url) }}
                />
              ))}
            </div>
          </div>
        )}
        {panel === 'bookmarks' && (
          <Popover title={t('bookmarks')} count={bookmarks.snapshot.length} closeLabel={t('close')} onClose={closePanel}>
            {bookmarks.snapshot.length === 0
              ? <div className={css.empty}>{t('bookmarks.empty')}</div>
              : bookmarks.snapshot.map(entry => (
                <ListRow
                  key={entry.url}
                  title={entry.title}
                  meta={entry.url}
                  glyph={<BookmarkListIcon />}
                  onPick={() => { navigate(entry.url) }}
                  action={{
                    label: t('bookmarks.remove'),
                    glyph: <IconCloseOutlineRegular size={12} />,
                    run: () => { bookmarks.remove(entry.url) },
                  }}
                />
              ))}
          </Popover>
        )}
        {panel === 'history' && (
          <Popover title={t('history')} count={history.snapshot.length} closeLabel={t('close')} onClose={closePanel}>
            {history.snapshot.length === 0
              ? <div className={css.empty}>{t('history.empty')}</div>
              : history.snapshot.map(entry => (
                <ListRow
                  key={entry.url}
                  title={entry.title}
                  meta={`${t('history.visits', { count: String(entry.visits) })} · ${entry.url}`}
                  glyph={<IconClockOutlineRegular size={13} />}
                  onPick={() => { navigate(entry.url) }}
                  action={{
                    label: t('history.remove'),
                    glyph: <IconCloseOutlineRegular size={12} />,
                    run: () => { history.forget(entry.url) },
                  }}
                />
              ))}
          </Popover>
        )}
        {panel === 'menu' && (
          <div className={[css.popover, css.popoverNarrow].join(' ')} role="menu" aria-label={t('more')}>
            <div className={css.popoverScroll}>
              <button type="button" role="menuitem" className={css.menuItem} onClick={() => { setPanel(tab.id, 'find') }}>
                <span className={css.menuItemGlyph}><IconSearchOutlineRegular size={14} /></span>
                {t('find')}
                <span className={css.menuMeta}>Ctrl+F</span>
              </button>
              <button type="button" role="menuitem" className={css.menuItem} onClick={() => { zoom(tab.id, 1) }}>
                <span className={css.menuItemGlyph}><IconGaugeOutlineRegular size={14} /></span>
                {t('zoom.in')}
                <span className={css.menuMeta}>{t('zoom.label', { percent: String(zoomPercent) })}</span>
              </button>
              <button type="button" role="menuitem" className={css.menuItem} onClick={() => { zoom(tab.id, -1) }}>
                <span className={css.menuItemGlyph}><IconGaugeOutlineRegular size={14} /></span>
                {t('zoom.out')}
              </button>
              <button type="button" role="menuitem" className={css.menuItem} onClick={() => { setZoom(tab.id, 100) }}>
                <span className={css.menuItemGlyph}><IconGaugeOutlineRegular size={14} /></span>
                {t('zoom.reset')}
              </button>
              <div className={css.menuSeparator} />
              <button type="button" role="menuitem" className={css.menuItem} onClick={() => { toggleMute(tab.id) }}>
                <span className={css.menuItemGlyph}><IconSpeakerOutlineRegular size={14} /></span>
                {t(chrome.muted ? 'unmute' : 'mute')}
              </button>
              <button type="button" role="menuitem" className={css.menuItem} onClick={() => { print(tab.id) }}>
                <span className={css.menuItemGlyph}><IconInspectOutlineRegular size={14} /></span>
                {t('print')}
              </button>
              <button type="button" role="menuitem" className={css.menuItem} onClick={() => { openDevTools(tab.id) }}>
                <span className={css.menuItemGlyph}><IconInspectOutlineRegular size={14} /></span>
                {t('devtools')}
              </button>
              <div className={css.menuSeparator} />
              <button type="button" role="menuitem" className={css.menuItem} disabled={committedUrl === undefined}
                onClick={() => { void copyLink() }}>
                <span className={css.menuItemGlyph}><IconLinkOutlineRegular size={14} /></span>
                {copied ? t('copied') : t('copyLink')}
              </button>
              <button type="button" role="menuitem" className={css.menuItem} disabled={externalUrl === undefined}
                onClick={() => { if (externalUrl !== undefined) window.open(externalUrl, '_blank', 'noopener,noreferrer') }}>
                <span className={css.menuItemGlyph}><IconRightUpOutlineRegular size={14} /></span>
                {t('external')}
              </button>
              <div className={css.menuSeparator} />
              <button type="button" role="menuitem" className={css.menuItem} onClick={() => { reloadIgnoringCache(tab.id) }}>
                <span className={css.menuItemGlyph}><IconRefreshOutlineRegular size={14} /></span>
                {t('reload.hard')}
              </button>
            </div>
          </div>
        )}
      </form>
      {sandboxed === false && <div className={css.sandboxWarning} role="status">{t('sandbox.warning')}</div>}
      {failure !== undefined && <div className={css.failure} role="alert">{t(`error.${failure}`)}</div>}
      {chrome.notice !== undefined && (
        <div className={css.notice} role="status">
          <IconWarningTriangleOutlineRegular size={13} />
          <span className={css.noticeText}>{noticeCopy(chrome.notice, t)}</span>
          <button type="button" className={css.rowAction} aria-label={t('notice.dismiss')} title={t('notice.dismiss')}
            onClick={() => { setNotice(tab.id, undefined) }}>
            <IconCloseOutlineRegular size={12} />
          </button>
        </div>
      )}
      <div className={css.content} aria-busy={frame.loading}>
        <div id={viewportId} className={css.viewport} aria-label={t('type.label')} />
        {panel === 'find' && (
          <div className={css.findBar} role="search" aria-label={t('find')}>
            <input
              className={css.findInput}
              autoFocus
              aria-label={t('find.placeholder')}
              placeholder={t('find.placeholder')}
              value={chrome.find.query}
              onChange={(event) => { find(tab.id, event.currentTarget.value) }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') { event.preventDefault(); findNext(tab.id, !event.shiftKey) }
                if (event.key === 'Escape') { event.preventDefault(); closeFind(tab.id) }
              }}
            />
            <span className={css.findCount} aria-live="polite">
              {chrome.find.query.trim() === ''
                ? ''
                : chrome.find.matches === 0
                  ? t('find.empty')
                  : t('find.count', { active: String(chrome.find.activeMatch), matches: String(chrome.find.matches) })}
            </span>
            <button type="button" className={css.tool} aria-label={t('find.previous')} title={t('find.previous')}
              onClick={() => { findNext(tab.id, false) }}>
              <IconChevronLeftOutlineRegular size={13} />
            </button>
            <button type="button" className={css.tool} aria-label={t('find.next')} title={t('find.next')}
              onClick={() => { findNext(tab.id, true) }}>
              <IconChevronRightOutlineRegular size={13} />
            </button>
            <button type="button" className={css.tool} aria-label={t('find.close')} title={t('find.close')}
              onClick={() => { closeFind(tab.id) }}>
              <IconCloseOutlineRegular size={12} />
            </button>
          </div>
        )}
        {/* A real browser replaces a failed page rather than leaving a blank frame. */}
        {error !== undefined && (
          <div className={css.errorPage} role="alert">
            <span className={css.errorGlyph}><IconWarningTriangleOutlineRegular size={28} /></span>
            <h2 className={css.errorTitle}>{t('load.failed')}</h2>
            <p className={css.errorDetail}>{error.code !== undefined && error.description !== undefined
              ? t('load.failed.detail', { code: String(error.code), description: error.description })
              : t('load.failed.network')}</p>
            <div className={css.errorActions}>
              <Button variant="primary" size="sm" disabled={mountEpoch === 0} onClick={() => { reload(tab.id) }}>
                {t('load.failed.retry')}
              </Button>
              {externalUrl !== undefined && (
                <Button size="sm" onClick={() => { window.open(externalUrl, '_blank', 'noopener,noreferrer') }}>
                  {t('external')}
                </Button>
              )}
            </div>
            <p className={css.errorDetail}>{target?.url}</p>
          </div>
        )}
        {restoreTarget !== undefined && (
          <section className={css.restore} aria-label={t('restore.previous')}>
            <p className={css.restoreLabel}>{t('restore.previous')}</p>
            <p className={css.restoreTitle}>{restoreTarget.title}</p>
            <p className={css.restoreUrl}>{restoreTarget.url}</p>
            <Button variant="primary" size="sm" disabled={mountEpoch === 0} onClick={() => { restore(tab.id) }}>
              {t('restore.action')}
            </Button>
          </section>
        )}
        {restoreTarget === undefined && error === undefined && (target === undefined || frame.loading) && (
          <div className={css.placeholder}>
            {target === undefined
              ? (
                <div className={css.start}>
                  <IconGlobeOutlineRegular size={28} />
                  <span>{t('start')}</span>
                  {recents.length > 0 && (
                    <div className={css.startLinks}>
                      {recents.slice(0, 6).map(entry => (
                        <button key={entry.url} type="button" className={css.startLink} title={entry.url}
                          onClick={() => { navigate(entry.url) }}>
                          {hostOf(entry.url)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
              : <div className={css.start}>{t('loading')}</div>}
          </div>
        )}
      </div>
      {unknown && <p className={css.limit}>{t('address.unknown')}</p>}
    </div>
  )
}

/**
 * Render one page-owned notice in the active language.
 * @param notice - the notice the carrier reported.
 * @param t - the locale seat.
 * @returns the translated sentence.
 */
function noticeCopy(notice: NonNullable<BrowserChromeState['notice']>, t: BrowserBodyProps['t']): string {
  switch (notice) {
    case 'download-blocked': return t('notice.download-blocked', { filename: '' })
    case 'permission-denied': return t('notice.permission-denied', { permission: '' })
    case 'popup-blocked': return t('notice.popup-blocked')
    case 'auth-required': return t('notice.auth-required')
  }
}

/** @param url - any URL. @returns its host, or the input when it does not parse. */
function hostOf(url: string): string {
  try { return new URL(url).hostname } catch { return url }
}

/** Re-exported for the title seat's shared helpers. */
export { createBookmarkList, createHistoryList }
