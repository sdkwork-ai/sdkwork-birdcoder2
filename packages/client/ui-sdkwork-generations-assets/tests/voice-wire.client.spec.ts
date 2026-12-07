// @vitest-environment jsdom
/**
 * Wire-level contract for the embedded speaker library (我的发音人): the voice
 * SDK must reach the configured gateway, because the Agents PC default base is
 * the page origin — `dsh-app://app` under the desktop shell — which answers no
 * `/app/v3/api/voice/*` route.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'
import { createAssetsHostRuntime } from '../src/client/assetsHost.ts'
import { getVoiceAppSdkClient } from '@sdkwork/agents-pc-core/sdk/voiceAppSdkClient'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('voice profiles wire', () => {
  it('lists speakers through the configured gateway', async () => {
    const tokenManager = createTokenManager()
    tokenManager.setTokens({ accessToken: 'test-access', authToken: 'test-auth' })
    const runtime = createAssetsHostRuntime({
      env: {
        apiBaseUrl: () => 'https://fixture.example',
        accessToken: () => '',
        subscribe: () => () => {},
      },
      iam: { controller: { getState: () => ({ session: null }), subscribe: () => () => {} } },
      locale: { getSnapshot: () => ({ active: 'zh' }), subscribe: () => () => {} },
      theme: { getColorScheme: () => 'light', subscribe: () => () => {} },
      tokenManager,
    })
    runtime.start()

    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return new Response(JSON.stringify({
        code: 0,
        data: { items: [], page_info: { has_more: false } },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }))

    await getVoiceAppSdkClient().voice.voiceProfiles.list({ pageSize: 100 })

    expect(calls[0]).toBe('https://fixture.example/app/v3/api/voice/voice_profiles?page_size=100')
    runtime.dispose()
  })
})
