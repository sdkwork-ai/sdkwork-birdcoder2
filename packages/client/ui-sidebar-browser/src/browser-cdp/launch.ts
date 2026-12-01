/**
 * Launch a real Chromium browser for one session and expose its DevTools
 * endpoint.
 *
 * The Web deployment has no browser engine of its own, so the backend borrows
 * the machine's installed Chrome (or Edge): it starts that binary headless
 * with a private profile and a debugging port, which makes every site render
 * exactly as it does in Chrome — including the sites that refuse to be framed.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/** How long the binary gets to publish its debugging endpoint. */
const LAUNCH_TIMEOUT_MS = 20_000

/** One launched browser. */
export interface LaunchedBrowser {
  /** The DevTools endpoint of the browser (not of a page). */
  readonly endpoint: string
  /** Terminate the browser and delete its private profile. */
  dispose(): Promise<void>
}

/**
 * Candidate Chromium executables for this platform, most preferred first.
 * @param env - environment overrides a deployment may set.
 * @returns absolute paths that exist on disk.
 */
export function chromiumCandidates(env: NodeJS.ProcessEnv = process.env): readonly string[] {
  const configured = env.DSH_BROWSER_CHROMIUM
  const paths: string[] = []
  if (configured !== undefined && configured !== '') paths.push(configured)
  if (process.platform === 'win32') {
    for (const base of [env['ProgramFiles'], env['ProgramFiles(x86)'], env['LOCALAPPDATA']]) {
      if (base === undefined) continue
      paths.push(join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'))
      paths.push(join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    }
  } else if (process.platform === 'darwin') {
    paths.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    paths.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge')
    paths.push('/Applications/Chromium.app/Contents/MacOS/Chromium')
  } else {
    paths.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
    )
  }
  return paths.filter(path => existsSync(path))
}

/**
 * Launch one browser.
 * @param size - the initial viewport the backend captures.
 * @returns the DevTools endpoint and the disposer.
 * @throws when no Chromium executable is installed, or the browser never
 * publishes its endpoint.
 */
export async function launchChromium(size: { readonly width: number; readonly height: number }): Promise<LaunchedBrowser> {
  const binary = chromiumCandidates()[0]
  if (binary === undefined) {
    throw new Error('browser: no Chromium browser is installed (set DSH_BROWSER_CHROMIUM)')
  }
  const profile = await mkdtemp(join(tmpdir(), 'dsh-browser-'))
  const child: ChildProcess = spawn(binary, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    `--window-size=${String(size.width)},${String(size.height)}`,
    // A first-run profile shows a welcome page and a default browser prompt.
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate,MediaRouter',
    '--disable-background-networking',
    '--disable-sync',
    '--hide-scrollbars',
    '--mute-audio',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })

  const announced = await new Promise<string>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('browser: the Chromium process did not publish a debugging endpoint'))
    }, LAUNCH_TIMEOUT_MS)
    const finish = (error: Error | undefined, value?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error !== undefined) reject(error)
      else resolve(value ?? '')
    }
    child.once('error', (error) => { finish(error) })
    child.once('exit', (code) => { finish(new Error(`browser: Chromium exited early (${String(code)})`)) })
    // The port is announced on stderr as `DevTools listening on ws://…`.
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      const match = /DevTools listening on (ws:\/\/\S+)/u.exec(chunk)
      if (match?.[1] !== undefined) finish(undefined, match[1])
    })
  })

  // The announced URL is one target socket; the page's WebSocket is what this
  // backend drives, so the root's page list decides the endpoint.
  const endpoint = await pageEndpointOf(announced)
  return {
    endpoint,
    async dispose() {
      await new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) { resolve(); return }
        child.once('exit', () => { resolve() })
        child.kill()
        // A windowed browser can linger after SIGTERM on Windows.
        setTimeout(() => { try { child.kill('SIGKILL') } catch { /* gone */ } }, 3_000).unref()
      })
      await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    },
  }
}

/**
 * Resolve the browser's first page target socket.
 * The debugger line announces one target; the HTTP root lists the pages, and
 * a page socket is what the session drives.
 * @param announced - the WebSocket URL Chrome logged.
 * @returns the page target's WebSocket URL.
 */
async function pageEndpointOf(announced: string): Promise<string> {
  const url = new URL(announced)
  const listUrl = `http://${url.host}/json/list`
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const response = await fetch(listUrl)
      const targets = await response.json() as readonly { readonly type?: string; readonly webSocketDebuggerUrl?: string }[]
      const page = targets.find(entry => entry.type === 'page' && entry.webSocketDebuggerUrl !== undefined)
      if (page?.webSocketDebuggerUrl !== undefined) return page.webSocketDebuggerUrl
    } catch {
      // The endpoint is not serving yet; retry below.
    }
    await new Promise(resolve => setTimeout(resolve, 150))
  }
  return announced
}

/** Where the private profiles live, for diagnostics. */
export const PROFILE_ROOT = join(homedir(), '.dsh')
