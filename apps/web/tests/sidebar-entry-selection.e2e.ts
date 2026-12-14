// Web e2e (verification): the sidebar quick entries switch the center column
// and keep their own row selected. Boots the shipped web composition in a real
// chromium, opens 专家·技能·插件·连接器 and 定时任务 from the left column, and
// asserts the frame renders that entry's keyed page while the row stays
// current; returning through a rail mode and the Conversation clears it.
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { ZH_BROWSER_LOCALE, saveFailureShot } from './support.ts'

async function dismissOnboarding(page: Page): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    const dialog = page.getByRole('dialog').first()
    if (await dialog.count() === 0) return
    const later = dialog.getByRole('button', { name: '稍后配置' })
    if (await later.count() > 0) {
      await later.click()
      continue
    }
    const cont = dialog.getByRole('button', { name: '继续' })
    if (await cont.count() > 0) {
      await cont.click({ timeout: 5000 }).catch(() => {})
      await page.waitForTimeout(1500)
      continue
    }
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  }
}

describe('web e2e: sidebar quick entries own the center column', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    scaffold = await launchWebScaffold({})
    browser = await chromium.launch({
      ...(process.env.CHROME_EXE === undefined ? {} : { executablePath: process.env.CHROME_EXE }),
    })
    page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: ZH_BROWSER_LOCALE })
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForTimeout(8000)
    await dismissOnboarding(page)
  }, 180_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  /** What the frame currently shows in its center column. */
  const frame = () => page.evaluate(() => {
    const column = document.querySelector('[data-mode]')?.children[2]
    return {
      mode: document.querySelector('[data-mode]')?.getAttribute('data-mode'),
      // A module page fills the code surface with the window-title seat and its
      // own body; the Conversation never renders beside one.
      modulePage: column?.querySelector('[data-slot="shell.window-title"]') !== undefined
        && column.querySelector('[data-slot="shell.window-title"]') !== null,
      conversationSelected: document.querySelector('[data-panel-conversation]') !== null,
      centerText: (column?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 400),
    }
  })

  it('opens the market page from its row and keeps the row current', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-sidebar-selection'))
    const market = page.getByRole('button', { name: /专家·技能·插件·连接器/u }).first()
    await market.waitFor({ timeout: 15_000 })
    await market.click()
    await page.waitForTimeout(3000)
    const state = await frame()
    // The center column shows the market's page, not the Conversation.
    expect(state.modulePage).toBe(true)
    expect(state.mode).toBe('code')
    expect(state.conversationSelected).toBe(false)
    // The page opens on its Experts tab, so the row's first category is drawn.
    expect(state.centerText).toContain('专家')
    // The pressed row is the one marked current, and it stays marked while the
    // reader moves around inside the market (here: onto the Experts tab).
    expect(await market.getAttribute('aria-current')).toBe('page')
    const experts = page.getByRole('tab', { name: /专家/u }).first()
    if (await experts.count() > 0) {
      await experts.click()
      await page.waitForTimeout(1500)
      expect(await market.getAttribute('aria-current')).toBe('page')
    }
    expect(tripwire.pageErrors.filter(error => !/api\.birdcoder\.com|CORS|net::ERR_FAILED|401/u.test(error))).toEqual([])
  }, 120_000)

  it('opens the scheduled-tasks page from its row, then clears the marker elsewhere', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-sidebar-selection-automation'))
    const automation = page.getByRole('button', { name: '定时任务' }).first()
    await automation.click()
    await page.waitForTimeout(3000)

    const state = await frame()
    // The scheduled-task page owns the column in place of the Conversation.
    expect(state.modulePage).toBe(true)
    expect(state.conversationSelected).toBe(false)
    expect(state.centerText.length).toBeGreaterThan(0)
    expect(await automation.getAttribute('aria-current')).toBe('page')

    // A rail mode owns the column outright and hides the sidebar column, so
    // the module page is gone and no quick entry claims the column any more.
    await page.getByRole('button', { name: '视频生成模式' }).first().click()
    await page.waitForTimeout(2000)
    const railState = await frame()
    expect(railState.mode).toBe('video')
    // Back through 首页: the sidebar returns and nothing is left selected.
    await page.getByRole('button', { name: '首页' }).first().click()
    await page.waitForTimeout(2000)
    const back = page.getByRole('button', { name: '定时任务' }).first()
    expect(await back.count()).toBeGreaterThan(0)
    expect(await back.getAttribute('aria-current')).toBeNull()
  }, 120_000)
})
