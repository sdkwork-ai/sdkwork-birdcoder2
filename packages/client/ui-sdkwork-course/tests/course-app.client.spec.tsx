// @vitest-environment jsdom
/**
 * CourseApp integration spec: configures the real SDKWork host adapter and
 * mounts the Course surface.
 */
import { describe, expect, it } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'
import { render } from '@testing-library/react'
import {
  configureCourseHost,
  CourseApp,
  type CourseHostEnvironment,
  type CourseHostIam,
  type CourseHostLocale,
  type CourseHostTheme,
} from '../src/client/courseHost.ts'
import { zh } from '../src/client/locales.ts'

const t = (key: keyof typeof zh) => zh[key]

function fakeServices(overrides: { baseUrl?: string; colorScheme?: 'light' | 'dark' } = {}) {
  let environmentListener: (() => void) | undefined
  const env: CourseHostEnvironment = {
    apiBaseUrl: () => overrides.baseUrl ?? 'https://fixture.example',
    accessToken: () => '',
    subscribe: (listener) => {
      environmentListener = listener
      return () => { environmentListener = undefined }
    },
  }
  const iam: CourseHostIam = {
    controller: {
      getState: () => ({
        session: {
          accessToken: 'session-access',
          user: { displayName: 'Ada' },
        },
      }),
      subscribe: () => () => {},
    },
  }
  const locale: CourseHostLocale = {
    getSnapshot: () => ({ active: 'zh' }),
    subscribe: () => () => {},
  }
  const theme: CourseHostTheme = {
    getColorScheme: () => overrides.colorScheme ?? 'dark',
    subscribe: () => () => {},
  }
  return { env, iam, locale, theme, tokenManager: createTokenManager(), fireEnvironment: () => { environmentListener?.() } }
}

describe('CourseApp', () => {
  const labels = { title: 'load failed', detail: 'retry please', retry: 'retry' }

  it('mounts the SDKWork surface through the configured host ports', () => {
    const services = fakeServices()
    const adapter = configureCourseHost(services)
    try {
      const { container } = render(<CourseApp labels={labels} t={t} />)
      expect(container.querySelector('[data-sdk-surface="course"]')).not.toBeNull()
      expect(container.querySelector('[data-course-embedded="sdkwork"]')).not.toBeNull()
    } finally {
      adapter.dispose()
    }
  })

  it('fails loud when no host adapter was configured', () => {
    expect(() => render(<CourseApp labels={labels} t={t} />)).toThrow('ui-sdkwork-course: SDKWork host runtime is not configured')
  })
})
