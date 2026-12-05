/** Common browser chrome; a presentation adapter attaches the page inside its content container. */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import type { DesktopBrowserShortcut } from '../../types.ts'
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
  & {
    /**
     * The surface this chrome fills. The Browser MODE is the whole column and
     * owns its tab strip there; a right-Sidebar tab is one tab of the host's
     * own strip, so it renders no second row of chips.
     */
    readonly surface?: 'mode' | undefined
  }

/** The glyph the address field leads with, following what the page actually is. */
function AddressGlyph({ url, label }: { readonly url: string | undefined; readonly label?: string }): ReactNode {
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
      title={label}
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
    history: readNavigationHistory, goToHistory, bindShortcuts,
    useBrowserState, useBrowserChrome, useStore, useTabInfo, t, surface,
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
  const [startQuery, setStartQuery] = useState('')
  const [suggestionIndex, setSuggestionIndex] = useState(0)
  const [historyMenu, setHistoryMenu] = useState<{
    readonly direction: 'back' | 'forward'
    readonly entries: readonly { readonly url: string; readonly title: string }[]
    readonly active: number
  } | undefined>(undefined)
  const longPress = useRef<number | undefined>(undefined)
  const suppressClick = useRef(false)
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

  // A carrier publishes the icon after the document commits, so the visit row
  // learns it without counting a second visit.
  useEffect(() => {
    if (visitedUrl === undefined || frame.favicon === undefined) return
    createHistoryList(sessionId).rememberFavicon(visitedUrl, frame.favicon)
  }, [visitedUrl, frame.favicon, sessionId])

  const unknown = frame.address === 'unknown'
  const sandboxed = frame.sandboxEnabled
  const failure = state?.addressFailure
  const error = frame.error
  const zoomPercent = frame.zoomPercent ?? 100
  const panel = chrome.panel
  const isBookmarked = committedUrl !== undefined && bookmarks.has(committedUrl)
  // What the security chip says the connection is, in the reader's language.
  const addressedUrl = target?.url
  const addressed = addressedUrl !== undefined && URL.canParse(addressedUrl) ? new URL(addressedUrl) : undefined
  const schemeLabel = addressed === undefined
    ? undefined
    : ['localhost', '127.0.0.1', '::1', '[::1]'].includes(addressed.hostname)
      ? t('address.internal')
      : addressed.protocol === 'https:' ? t('address.secure') : t('address.insecure')
  // The start page offers the sites this reader visits most, one tile per host,
  // in the order the history already ranks them — the same shortcut grid a
  // desktop browser shows above its search field.
  const shortcuts = useMemo(() => {
    const seen = new Set<string>()
    const tiles: Array<{ readonly url: string; readonly label: string; readonly favicon?: string }> = []
    for (const entry of history.snapshot) {
      const label = hostOf(entry.url)
      if (seen.has(label)) continue
      seen.add(label)
      tiles.push({ url: entry.url, label, ...entry.favicon === undefined ? {} : { favicon: entry.favicon } })
      if (tiles.length === 8) break
    }
    return tiles
  }, [history.snapshot])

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
    // The chrome closes its suggestions once the reader picked one.
    addressRef.current?.blur()
  }

  /**
   * Open the page's own history the way a browser does on a long press or a
   * right click of Back/Forward; a carrier without that history navigates.
   * @param direction - which side of the current entry the menu describes.
   */
  const openHistoryMenu = (direction: 'back' | 'forward'): void => {
    void (async () => {
      const result = await readNavigationHistory(tab.id)
      if (result === undefined || result.entries.length === 0) {
        if (direction === 'back') goBack(tab.id)
        else goForward(tab.id)
        return
      }
      setPanel(tab.id, undefined)
      setHistoryMenu({ direction, entries: result.entries, active: result.active })
    })()
  }

  /** Start the long-press gesture that opens the history menu. */
  const pressHistory = (direction: 'back' | 'forward'): void => {
    longPress.current = window.setTimeout(() => {
      longPress.current = undefined
      suppressClick.current = true
      openHistoryMenu(direction)
    }, 450)
  }

  /** End the long-press gesture without opening the menu. */
  const releaseHistory = (): void => {
    if (longPress.current === undefined) return
    window.clearTimeout(longPress.current)
    longPress.current = undefined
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

  const closePanel = useCallback((event: { stopPropagation: () => void }): void => {
    event.stopPropagation()
    setPanel(tab.id, undefined)
  }, [setPanel, tab.id])
  const retryLoad = useCallback((): void => { reload(tab.id) }, [reload, tab.id])
  const restoreTab = useCallback((): void => { restore(tab.id) }, [restore, tab.id])

  /**
   * Close the page this chrome belongs to, the way a tab's own close button
   * does; a mode page owns the whole column and simply stays.
   */
  const closeActiveTab = (): void => { tab.actions.close() }

  // Suggestions follow the standard browser order: typed address-bar history
  // first, then matching pages from the visit history.
  const suggestions = useMemo(() => {
    const needle = shownAddress.trim().toLowerCase()
    if (needle === '') return []
    return history.suggest(shownAddress, 6)
  }, [history, shownAddress])

  const showSuggestions = addressFocused && shownAddress.trim() !== '' && panel === undefined
  const queryLooksLikeAddress = shownAddress.trim() !== '' && /^[^\s/?#@]+\.[^\s/?#@]+$|^[a-z][a-z\d+.-]*:\/\//iu.test(shownAddress.trim())
  // The typed value is row 0 (what a browser offers for the literal text), and
  // each remembered page follows; the arrow keys walk this same list.
  const suggestionRows = showSuggestions
    ? [
      {
        key: 'typed',
        title: queryLooksLikeAddress ? shownAddress.trim() : t('address.search', { query: shownAddress.trim() }),
        meta: undefined as string | undefined,
        glyph: queryLooksLikeAddress
          ? <IconGlobeOutlineRegular size={13} />
          : <IconSearchOutlineRegular size={13} />,
        run: () => { commit(shownAddress) },
      },
      ...suggestions.map(entry => ({
        key: entry.url,
        title: entry.title,
        meta: entry.url as string | undefined,
        glyph: <IconClockOutlineRegular size={13} />,
        run: () => { navigate(entry.url) },
      })),
    ]
    : []

  /** One suggestion row, carrying the highlight the arrow keys move. */
  const suggestionOption = (row: (typeof suggestionRows)[number], index: number): ReactNode => (
    <div
      key={row.key}
      role="option"
      aria-selected={index === suggestionIndex}
      className={index === suggestionIndex ? css.rowActive : undefined}
      onMouseEnter={() => { setSuggestionIndex(index) }}
    >
      <ListRow
        title={row.title}
        {...row.meta === undefined ? {} : { meta: row.meta }}
        glyph={row.glyph}
        onPick={row.run}
      />
    </div>
  )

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

  // A focused page owns the keyboard, so the shell recognizes the browser's own
  // chords and hands them back here; each runs the action its control runs.
  const shortcutRef = useRef<(command: DesktopBrowserShortcut) => void>(() => {})
  shortcutRef.current = (command) => {
    switch (command) {
      case 'new-tab': openNewTab(); break
      case 'close-tab': closeActiveTab(); break
      case 'focus-address':
        addressRef.current?.focus()
        addressRef.current?.select()
        break
      case 'reload': reload(tab.id); break
      case 'find': setPanel(tab.id, 'find'); break
      case 'zoom-in': zoom(tab.id, 1); break
      case 'zoom-out': zoom(tab.id, -1); break
      case 'zoom-reset': setZoom(tab.id, 100); break
      case 'back': goBack(tab.id); break
      case 'forward': goForward(tab.id); break
      case 'bookmark': toggleBookmark(); break
      case 'history': setPanel(tab.id, 'history'); break
      case 'devtools': openDevTools(tab.id); break
    }
  }
  useEffect(
    () => bindShortcuts(tab.id, (command) => { shortcutRef.current(command) }),
    [bindShortcuts, tab.id],
  )

  // The keyboard grammar of a desktop browser, bound in the capture phase so a
  // shortcut the chrome owns never reaches the page inside the frame.
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(`[data-browser-root="${tab.id}"]`)
    if (root === null) return
    const onKey = (event: globalThis.KeyboardEvent): void => {
      const primary = event.ctrlKey || event.metaKey
      const key = event.key
      if (key === 'Escape' && historyMenu !== undefined) {
        event.preventDefault()
        setHistoryMenu(undefined)
        return
      }
      if (key === 'Escape' && chrome.panel !== undefined) {
        event.preventDefault()
        if (chrome.panel === 'find') closeFind(tab.id)
        else setPanel(tab.id, undefined)
        return
      }
      if (key === 'F5' || (primary && (key === 'r' || key === 'R'))) { event.preventDefault(); reload(tab.id); return }
      if (key === 'F12' || (primary && event.shiftKey && (key === 'i' || key === 'I'))) {
        event.preventDefault()
        openDevTools(tab.id)
        return
      }
      if (event.altKey && !primary && key === 'ArrowLeft') { event.preventDefault(); goBack(tab.id); return }
      if (event.altKey && !primary && key === 'ArrowRight') { event.preventDefault(); goForward(tab.id); return }
      if (!primary) return
      switch (key.toLowerCase()) {
        case 't': event.preventDefault(); openNewTab(); break
        case 'w': event.preventDefault(); closeActiveTab(); break
        case 'l':
          event.preventDefault()
          addressRef.current?.focus()
          addressRef.current?.select()
          break
        case 'd': event.preventDefault(); toggleBookmark(); break
        case 'h': event.preventDefault(); setPanel(tab.id, 'history'); break
        case 'p': event.preventDefault(); print(tab.id); break
        case 'f': event.preventDefault(); setPanel(tab.id, 'find'); break
        case '=':
        case '+': event.preventDefault(); zoom(tab.id, 1); break
        case '-': event.preventDefault(); zoom(tab.id, -1); break
        case '0': event.preventDefault(); setZoom(tab.id, 100); break
        default: break
      }
    }
    root.addEventListener('keydown', onKey, true)
    return () => { root.removeEventListener('keydown', onKey, true) }
  }, [chrome.panel, tab.id, zoom, setZoom, setPanel, closeFind, reload, openDevTools,
    goBack, goForward, openNewTab, closeActiveTab, toggleBookmark, print, historyMenu])

  return (
    <div className={css.root} data-browser-root={tab.id}>
      {surface === 'mode' && (
        <div className={css.strip} role="tablist" aria-label={t('tabs')}>
          <button
            type="button"
            role="tab"
            aria-selected
            className={[css.chip, css.chipActive].join(' ')}
            data-browser-page-chip="active"
            title={target?.url ?? t('tab.new')}
          >
            {frame.loading
              ? <span className={css.chipLoading} aria-hidden />
              : frame.favicon === undefined
                ? <span className={css.chipIcon}><IconGlobeOutlineRegular size={13} /></span>
                : <img className={css.chipFavicon} src={frame.favicon} alt="" aria-hidden />}
            <span className={css.chipTitle}>{target?.title ?? t('tab.new')}</span>
          </button>
          {siblings.map(entry => (
            <button
              key={entry.tabId}
              type="button"
              role="tab"
              aria-selected={false}
              className={css.chip}
              title={entry.url ?? entry.title}
              data-browser-page-chip="sibling"
              onClick={() => { if (entry.url !== undefined) switchPage(entry.url) }}
            >
              <span className={css.chipIcon}><IconGlobeOutlineRegular size={13} /></span>
              <span className={css.chipTitle}>{entry.title}</span>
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
      )}
      <form className={css.toolbar} onSubmit={submit}>
        <Tooltip label={t('back')} side="bottom" delayMs={500}>
          <button
            type="button"
            className={css.tool}
            aria-label={t('back')}
            disabled={!frame.canGoBack}
            onPointerDown={() => { pressHistory('back') }}
            onPointerUp={releaseHistory}
            onPointerLeave={releaseHistory}
            onContextMenu={(event) => { event.preventDefault(); openHistoryMenu('back') }}
            onClick={() => {
              if (suppressClick.current) { suppressClick.current = false; return }
              goBack(tab.id)
            }}
          >
            <IconChevronLeftOutlineRegular size={15} />
          </button>
        </Tooltip>
        <Tooltip label={t('forward')} side="bottom" delayMs={500}>
          <button
            type="button"
            className={css.tool}
            aria-label={t('forward')}
            disabled={!frame.canGoForward}
            onPointerDown={() => { pressHistory('forward') }}
            onPointerUp={releaseHistory}
            onPointerLeave={releaseHistory}
            onContextMenu={(event) => { event.preventDefault(); openHistoryMenu('forward') }}
            onClick={() => {
              if (suppressClick.current) { suppressClick.current = false; return }
              goForward(tab.id)
            }}
          >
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
          <AddressGlyph url={target?.url} label={schemeLabel} />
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
                setSuggestionIndex(0)
                event.currentTarget.blur()
                return
              }
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                if (suggestionRows.length === 0) return
                event.preventDefault()
                setSuggestionIndex(index => event.key === 'ArrowDown'
                  ? Math.min(suggestionRows.length - 1, index + 1)
                  : Math.max(0, index - 1))
                return
              }
              if (event.key === 'Enter' && !event.altKey && suggestionRows.length > 0) {
                // Enter follows the highlighted row, exactly as a browser does.
                event.preventDefault()
                suggestionRows[Math.min(suggestionIndex, suggestionRows.length - 1)]?.run()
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
            onChange={(event) => { setDraft(event.currentTarget.value); setSuggestionIndex(0) }}
          />
          {unknown && <span className={css.addressChanged}>{t('address.changed')}</span>}
          {zoomPercent !== 100 && (
            <button
              type="button"
              className={css.addressZoom}
              aria-label={t('zoom.reset')}
              title={t('zoom.reset')}
              onClick={() => { setZoom(tab.id, 100) }}
            >
              {t('zoom.label', { percent: String(zoomPercent) })}
            </button>
          )}
          <button
            type="button"
            className={[css.addressAction, isBookmarked ? css.addressActionOn : ''].join(' ')}
            aria-label={t(isBookmarked ? 'bookmark.remove' : 'bookmark')}
            title={t(isBookmarked ? 'bookmark.remove' : 'bookmark')}
            aria-pressed={isBookmarked}
            disabled={committedUrl === undefined}
            onClick={toggleBookmark}
          >
            <BookmarkStar filled={isBookmarked} />
          </button>
        </div>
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
              {suggestionRows.slice(0, 1).map(row => suggestionOption(row, 0))}
              {suggestions.length > 0 && (
                <div className={css.popoverHeader}>{t('address.complete')}</div>
              )}
              {suggestionRows.slice(1).map((row, offset) => suggestionOption(row, offset + 1))}
            </div>
          </div>
        )}
        {panel === 'bookmarks' && (
          <Popover title={t('bookmarks')} count={bookmarks.snapshot.length} narrow closeLabel={t('close')} onClose={closePanel}>
            {bookmarks.snapshot.length === 0
              ? <div className={css.empty}>{t('bookmarks.empty')}</div>
              : bookmarks.snapshot.map(entry => (
                <ListRow
                  key={entry.url}
                  title={entry.title}
                  meta={entry.url}
                  glyph={<BookmarkListIcon />}
                  // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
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
          <Popover title={t('history')} count={history.snapshot.length} narrow closeLabel={t('close')} onClose={closePanel}>
            {history.snapshot.length === 0
              ? <div className={css.empty}>{t('history.empty')}</div>
              : history.snapshot.map(entry => (
                <ListRow
                  key={entry.url}
                  title={entry.title}
                  meta={`${t('history.visits', { count: String(entry.visits) })} · ${entry.url}`}
                  glyph={entry.favicon === undefined
                    ? <IconClockOutlineRegular size={13} />
                    : <img className={css.rowFavicon} src={entry.favicon} alt="" />}
                  // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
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
              <div className={css.menuSeparator} />
              <button type="button" role="menuitem" className={css.menuItem} onClick={() => { reloadIgnoringCache(tab.id) }}>
                <span className={css.menuItemGlyph}><IconRefreshOutlineRegular size={14} /></span>
                {t('reload.hard')}
              </button>
            </div>
          </div>
        )}
        {historyMenu !== undefined && (
          <div
            className={[css.popover, css.popoverNarrow].join(' ')}
            role="menu"
            aria-label={t(historyMenu.direction === 'back' ? 'back' : 'forward')}
            onMouseLeave={() => { setHistoryMenu(undefined) }}
          >
            <div className={css.popoverScroll}>
              {historyMenu.entries.map((entry, index) => (
                <button
                  key={`${String(index)}:${entry.url}`}
                  type="button"
                  role="menuitem"
                  aria-current={index === historyMenu.active ? 'page' : undefined}
                  className={[css.row, index === historyMenu.active ? css.rowActive : ''].join(' ')}
                  title={entry.url}
                  onClick={() => { goToHistory(tab.id, index); setHistoryMenu(undefined) }}
                >
                  <span className={css.rowGlyph}><IconClockOutlineRegular size={13} /></span>
                  <span className={css.rowBody}>
                    <span className={css.rowTitle}>{entry.title.trim() === '' ? hostOf(entry.url) : entry.title}</span>
                    <span className={css.rowMeta}>{hostOf(entry.url)}</span>
                  </span>
                </button>
              ))}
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
              <Button variant="primary" size="sm" disabled={mountEpoch === 0} onClick={retryLoad}>
                {t('load.failed.retry')}
              </Button>
            </div>
            <p className={css.errorDetail}>{target?.url}</p>
          </div>
        )}
        {/* A deployment without a browser carrier says so once, plainly: the
            Web profile hosts pages in an iframe, which many sites refuse to be
            framed in. */}
        {frame.unsupported === true && error === undefined && restoreTarget === undefined && failure === undefined && (
          <div className={css.errorPage} role="status">
            <span className={css.errorGlyph}><IconGlobeOutlineRegular size={28} /></span>
            <h2 className={css.errorTitle}>{t('carrier.missing')}</h2>
            <p className={css.errorDetail}>{t('carrier.missing.detail')}</p>
          </div>
        )}
        {restoreTarget !== undefined && (
          <section className={css.restore} aria-label={t('restore.previous')}>
            <p className={css.restoreLabel}>{t('restore.previous')}</p>
            <p className={css.restoreTitle}>{restoreTarget.title}</p>
            <p className={css.restoreUrl}>{restoreTarget.url}</p>
            <Button variant="primary" size="sm" disabled={mountEpoch === 0} onClick={restoreTab}>
              {t('restore.action')}
            </Button>
          </section>
        )}
        {restoreTarget === undefined && error === undefined && (target === undefined || frame.loading) && (
          <div className={css.placeholder}>
            {target === undefined
              ? (
                <div className={css.start}>
                  <span className={css.startMark} aria-hidden>
                    <IconGlobeOutlineRegular size={36} />
                  </span>
                  <p className={css.startTitle}>{t('start')}</p>
                  <form
                    className={css.startSearch}
                    onSubmit={(event) => {
                      event.preventDefault()
                      const value = startQuery.trim()
                      if (value === '') { addressRef.current?.focus(); return }
                      loadUrl(tab.id, value)
                      setStartQuery('')
                    }}
                  >
                    <span className={css.startSearchGlyph} aria-hidden><IconSearchOutlineRegular size={14} /></span>
                    <input
                      type="search"
                      className={css.startInput}
                      value={startQuery}
                      aria-label={t('address.placeholder')}
                      placeholder={t('address.placeholder')}
                      spellCheck={false}
                      autoComplete="off"
                      onChange={(event) => { setStartQuery(event.currentTarget.value) }}
                    />
                  </form>
                  {shortcuts.length > 0 && (
                    <div className={css.startGrid} aria-label={t('start.shortcuts')}>
                      {shortcuts.map(tile => (
                        <button
                          key={tile.url}
                          type="button"
                          className={css.startTile}
                          title={tile.url}
                          onClick={() => { navigate(tile.url) }}
                        >
                          <span className={css.startTileGlyph} aria-hidden>
                            {tile.favicon === undefined
                              ? tile.label.slice(0, 1).toUpperCase()
                              : <img className={css.startTileIcon} src={tile.favicon} alt="" />}
                          </span>
                          <span className={css.startTileLabel}>{tile.label}</span>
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
