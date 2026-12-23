/** Desktop welcome presentation; account and credential operations stay in the preload. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import { LoginPanel } from '@deepseek-ai/dsh-client-ui-primitives/src/client/LoginPanel.tsx'
import type { LoginAction } from '@deepseek-ai/dsh-client-ui-primitives/src/client/LoginPanel.tsx'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives/src/client/Toast.tsx'
import type { AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import type { WelcomeApi, WelcomeNotice } from '../welcome-api.ts'

type Page = 'entry' | 'key' | 'account'

/**
 * Render the standalone welcome flow using shell-owned operations and localized copy.
 * Clearing the account attempt returns the sign-in status page to the initial choices.
 * Every page rides the shared login surface, so the window and the web account
 * dialog cannot drift apart.
 * @param props.api - isolated preload API; no account credentials reach the renderer.
 * @returns welcome pages with fixed bottom actions.
 */
export function Welcome({ api }: { api: WelcomeApi }) {
  const { messages: m } = api
  const [notice, setNotice] = useState<WelcomeNotice>()
  const [page, setPage] = useState<Page>('entry')
  const pageRef = useRef<Page>('entry')
  const visiblePage = useRef<Page>('entry')
  const [attempt, setAttempt] = useState<AccountView['attempt']>(null)
  const attemptRef = useRef<AccountView['attempt']>(null)
  const [starting, setStarting] = useState(false)
  const startingRef = useRef(false)
  const [cancelling, setCancelling] = useState(false)
  const [copyFeedback, setCopyFeedback] = useState<{ status: 'idle' | 'busy' | 'copied' | 'failed' }>({ status: 'idle' })
  const copyState = copyFeedback.status
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const mounted = useRef(true)
  const revision = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const focusEntry = useRef(false)

  function navigate(next: Page) {
    pageRef.current = next
    setPage(next)
  }
  function showAccount(state: AccountView) {
    if (pageRef.current === 'key' || (state.attempt === null && pageRef.current === 'entry')) return
    attemptRef.current = state.attempt
    setAttempt(state.attempt)
    startingRef.current = false
    setStarting(false)
    setCopyFeedback({ status: 'idle' })
    navigate(state.attempt === null || state.attempt.phase === 'cancelled' ? 'entry' : 'account')
  }

  useEffect(() => {
    mounted.current = true
    document.documentElement.lang = api.id
    document.title = m.welcomeTitle
    const takeNotice = (): void => {
      void api.takeNotice().then((notice) => {
        if (mounted.current && notice !== undefined) setNotice(notice)
      }).catch((_closedChannel: unknown) => {
        // A closed Welcome IPC channel must not interrupt the sign-in page.
      })
    }
    takeNotice()
    const stop = api.onAccountState((state) => {
      revision.current++
      takeNotice()
      showAccount(state)
    })
    return () => { mounted.current = false; stop() }
  }, [api, m.welcomeTitle])

  useEffect(() => {
    if (page === 'entry' && visiblePage.current !== 'entry') void api.analytics?.('auth_page_view', {})
    visiblePage.current = page
    if (page === 'key') input.current?.focus()
    else if (page === 'entry' && focusEntry.current) {
      focusEntry.current = false
      document.getElementById('api-key')?.focus()
    }
  }, [page, api])

  useEffect(() => {
    if (copyState !== 'copied' && copyState !== 'failed') return
    const timer = setTimeout(() => { setCopyFeedback({ status: 'idle' }) }, 2000)
    return () => { clearTimeout(timer) }
  }, [copyFeedback])

  async function saveKey(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busyRef.current) return
    void api.analytics?.('api_key_save_click', {})
    const value = draft.trim()
    if (!/^[\x21-\x7e]+$/.test(value) || /^[A-Z][A-Z0-9_]*=[^=]/.test(value)
      || ((value.startsWith('"') || value.startsWith("'") || value.charCodeAt(0) === 96) && value.at(-1) === value[0])) {
      setError(value === '' ? m.welcomeKeyBlank : m.welcomeKeyInvalid)
      input.current?.focus()
      return
    }
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      const result = await api.saveApiKey(value)
      if (!mounted.current) return
      if (result.ok) setDraft('')
      else setError(m.welcomeKeyFailed)
    } catch {
      if (mounted.current) setError(m.welcomeKeyFailed)
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }
  async function skip() {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      await api.skip()
      if (mounted.current) setDraft('')
    } catch {
      if (mounted.current) setError(m.welcomeContinueFailed)
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }
  async function start() {
    // The shell keeps this page on screen until the workspace has rebooted
    // with the sign-in request, so a second click must not repeat the handoff.
    if (startingRef.current) return
    startingRef.current = true
    if (api.iamSignIn !== undefined) {
      setStarting(true)
      try {
        await api.iamSignIn()
      } catch {
        startingRef.current = false
        if (mounted.current) setStarting(false)
      }
      return
    }
    navigate('account')
    setStarting(true)
    setAttempt(null)
    attemptRef.current = null
    const current = ++revision.current
    try {
      const state = await api.startSignIn()
      if (mounted.current && revision.current === current) showAccount(state)
    } catch {
      startingRef.current = false
      if (mounted.current && revision.current === current) setStarting(false)
    }
  }
  async function cancel() {
    if (cancelling || attemptRef.current === null) return
    setCancelling(true)
    const current = ++revision.current
    let state: AccountView | undefined
    try {
      state = await api.cancelSignIn(attemptRef.current.id)
    } catch (_cancelFailed) {
      // The current attempt remains visible so cancellation can be retried.
    } finally {
      if (mounted.current) setCancelling(false)
    }
    if (state !== undefined && mounted.current && revision.current === current) showAccount(state)
  }
  async function copyLink() {
    const current = attemptRef.current
    if (current?.phase !== 'waiting-browser' || (copyState === 'busy' || copyState === 'copied')) return
    setCopyFeedback({ status: 'busy' })
    try {
      await api.copySignInLink(current.id)
      if (mounted.current && attemptRef.current === current) setCopyFeedback({ status: 'copied' })
    } catch {
      if (mounted.current && attemptRef.current === current) setCopyFeedback({ status: 'failed' })
    }
  }

  const phase = starting ? 'initializing' : attempt?.phase ?? 'failed'
  const waiting = phase === 'waiting-browser'
  const failed = phase === 'expired' || phase === 'failed'
  const title = phase === 'initializing' ? m.welcomeAuthStarting
    : waiting ? m.welcomeAuthWaiting : phase === 'expired' ? m.welcomeAuthExpired
      : phase === 'failed' ? m.welcomeAuthFailed : m.welcomeAuthExchanging
  const heading = page === 'entry' ? 'welcome-heading' : page === 'key' ? 'key-title' : 'auth-status'
  const entryActions: LoginAction[] = [
    { id: 'sign-in', label: m.welcomeSignIn, kind: 'primary', busy: starting, busyLabel: m.welcomeAuthStarting,
      onClick: () => { void api.analytics?.('auth_page_click', { button_name: 'sign_in' }); void start() } },
    ...api.showApiKeyEntry
      ? [{
        id: 'api-key', label: m.welcomeApiKey, kind: 'secondary' as const, disabled: starting,
        onClick: () => { void api.analytics?.('auth_page_click', { button_name: 'api-key' }); navigate('key') },
      }]
      : [],
    // A workspace a stored API key keeps usable reaches itself again without
    // another login; the quiet action sits after the column's buttons.
    ...api.canContinue
      ? [{
        id: 'continue-without-account', label: m.welcomeContinueWithout, kind: 'text' as const, disabled: busy || starting,
        onClick: () => { void skip() },
      }]
      : [],
  ]
  const keyActions: LoginAction[] = [
    { id: 'save-key', label: m.welcomeKeySave, kind: 'primary', form: 'key-form', disabled: busy || draft.trim() === '' },
    { id: 'skip-key', label: m.welcomeKeyLater, kind: 'secondary', disabled: busy, onClick: () => { void skip() } },
    { id: 'back-to-login', label: m.welcomeKeyBack, kind: 'text', disabled: busy, onClick: () => {
      if (busyRef.current) return
      setDraft(''); setError(''); focusEntry.current = true; navigate('entry')
    } },
  ]
  const accountActions: LoginAction[] = failed
    ? [
      { id: 'auth-retry', label: m.welcomeAuthRetry, kind: 'primary',
        onClick: () => { void api.analytics?.('auth_page_click', { button_name: 'sign_in' }); void start() } },
      ...api.showApiKeyEntry
        ? [{
          id: 'auth-api-key', label: m.welcomeApiKey, kind: 'secondary' as const,
          onClick: () => { void api.analytics?.('auth_page_click', { button_name: 'api-key' }); navigate('key') },
        }]
        : [],
    ]
    : [
      { id: 'auth-loading', label: m.welcomeAuthExchanging, kind: 'primary', busy: true, busyLabel: m.welcomeAuthExchanging },
      { id: 'auth-cancel', label: m.welcomeAuthCancel, kind: 'secondary',
        disabled: cancelling || phase === 'committing' || phase === 'succeeded' || (phase === 'initializing' && !attempt?.id),
        onClick: () => { void cancel() } },
    ]
  const actions = page === 'entry' ? entryActions : page === 'key' ? keyActions : accountActions
  const openLink = useCallback((href: string): void => {
    void api.openExternal(href).catch((_closedChannel: unknown) => {
      // A closed Welcome IPC channel must not interrupt the sign-in page.
    })
  }, [api])
  const dismissNotice = useCallback((): void => { setNotice(undefined) }, [])

  return <>
    {notice !== undefined && <Toast text={notice === 'session-expired' ? m.welcomeSessionExpired : m.welcomeCredentialsReset} onDone={dismissNotice} />}
    <div className="titlebar" aria-hidden="true" />
    <main className="welcome" aria-labelledby={heading} aria-describedby={page === 'entry' ? 'welcome-description' : undefined}>
      {/* The shipped name and mark are BirdCoder; an OEM build replaces
          brand.name and the welcome raster together. The signed-out entry is
          the landing (mark, welcome line, one action, product links); the
          method pages keep the window layout with its brand row. */}
      <LoginPanel
        variant={page === 'entry' ? 'landing' : 'window'}
        brand={m.welcomeBrand}
        logoSrc="assets/welcome-bird.png"
        heroSrc="assets/welcome-bird-2x.png"
        welcome={page === 'entry'
          ? { before: '', brand: m.welcomeBrand, after: '', description: m.welcomeDescription }
          : {
            before: m.welcomeTaglineBefore, brand: m.welcomeTaglineBrand,
            after: m.welcomeTaglineAfter, description: m.welcomeDescription,
          }}
        footerLinks={page === 'entry' ? api.footerLinks : undefined}
        onOpenLink={openLink}
        welcomeHidden={page !== 'entry'}
        headingId="welcome-heading"
        descriptionId="welcome-description"
        actions={actions}
      >
        <form id="key-form" className="key-form" hidden={page !== 'key'} noValidate onSubmit={(event) => { void saveKey(event) }} aria-busy={busy}>
          <header className="key-heading"><h1 id="key-title">{m.welcomeKeyTitle}</h1><p id="key-description">{m.welcomeKeyDescription}</p></header>
          <div className="key-field">
            <label className="visually-hidden" htmlFor="key-input">{m.welcomeKeyPlaceholder}</label>
            <input ref={input} id="key-input" type="password" autoComplete="new-password" autoCapitalize="off" spellCheck={false} required
              aria-describedby="key-description key-error" aria-invalid={error !== ''} placeholder={m.welcomeKeyPlaceholder}
              value={draft} disabled={busy} onChange={(event) => { setDraft(event.target.value); setError('') }} />
            <p id="key-error" className="key-error" role="alert" hidden={error === ''}>{error}</p>
          </div>
        </form>
        <section id="auth-page" className={`key-heading ${waiting ? 'auth-waiting' : phase === 'expired' ? 'auth-expired' : ''}`}
          hidden={page !== 'account'} aria-live="polite">
          <h1 id="auth-status">{title}</h1>
          <p id="auth-description" hidden={!waiting && phase !== 'expired'}>{waiting ? m.welcomeAuthWaitingDescription : m.welcomeAuthExpiredDescription}</p>
          <button id="auth-copy" className="copy-link" type="button" hidden={!waiting} disabled={!waiting || (copyState === 'busy' || copyState === 'copied')} onClick={() => { void copyLink() }}>
            {copyState === 'copied' ? m.welcomeAuthCopied : copyState === 'failed' ? m.welcomeAuthCopyFailed : m.welcomeAuthCopyLink}
          </button>
        </section>
      </LoginPanel>
    </main>
  </>
}
