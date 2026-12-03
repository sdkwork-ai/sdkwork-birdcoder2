import { describe, expect, it } from 'vitest'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { projectSdkworkEnvBase, resolveUiEnvEnvironment } from '../src/env-projection.ts'

function snapshot(values: Record<string, string | undefined>): ReturnType<typeof createLaunchEnvironmentSnapshot> {
  // The snapshot layer accepts only defined string values; an absent variable
  // stands for "not set", so undefined entries are dropped.
  const defined: Record<string, string> = {}
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) defined[key] = value
  }
  return createLaunchEnvironmentSnapshot([{ source: 'process', values: defined }])
}

describe('resolveUiEnvEnvironment', () => {
  it('prefers the profile id environment segment', () => {
    expect(resolveUiEnvEnvironment(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.test',
      SDKWORK_BIRDCODER_ENVIRONMENT: 'production',
    }))).toBe('testing')
  })

  it('maps the application-scoped and generic keys', () => {
    expect(resolveUiEnvEnvironment(snapshot({ SDKWORK_BIRDCODER_ENVIRONMENT: 'development' }))).toBe('development')
    expect(resolveUiEnvEnvironment(snapshot({ SDKWORK_ENVIRONMENT: 'production' }))).toBe('production')
    expect(resolveUiEnvEnvironment(snapshot({ SDKWORK_BIRDCODER_ENVIRONMENT: 'test' }))).toBe('testing')
    expect(resolveUiEnvEnvironment(snapshot({ SDKWORK_ENVIRONMENT: 'staging' }))).toBe('testing')
  })

  it('returns undefined without a supported environment', () => {
    expect(resolveUiEnvEnvironment(snapshot({}))).toBeUndefined()
    expect(resolveUiEnvEnvironment(snapshot({ SDKWORK_ENVIRONMENT: 'sandbox' }))).toBeUndefined()
    expect(resolveUiEnvEnvironment(snapshot({ SDKWORK_PROFILE_ID: 'cloud.private' }))).toBeUndefined()
  })
})

describe('projectSdkworkEnvBase', () => {
  it('projects nothing without any SDKWork identity key', () => {
    expect(projectSdkworkEnvBase(snapshot({ DEEPSEEK_API_KEY: 'sk-x' }))).toEqual({})
  })

  it('projects the active slot and its env-declared fields', () => {
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.test',
      SDKWORK_BIRDCODER_PLATFORM_API_GATEWAY_HTTP_URL: 'https://api-test.birdcoder.com',
      SDKWORK_ACCESS_TOKEN: 'jwt.test',
    }))).toEqual({
      environment: 'testing',
      testing: {
        apiBaseUrl: 'https://api-test.birdcoder.com',
        accessToken: 'jwt.test',
      },
    })
  })

  it('projects staging into the testing slot while keeping the declared gateway', () => {
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'cloud.staging',
      SDKWORK_BIRDCODER_PLATFORM_API_GATEWAY_HTTP_URL: 'https://api-staging.birdcoder.com',
      SDKWORK_ACCESS_TOKEN: 'jwt.staging',
    }))).toEqual({
      environment: 'testing',
      testing: {
        apiBaseUrl: 'https://api-staging.birdcoder.com',
        accessToken: 'jwt.staging',
      },
    })
  })

  it('projects the demo lifecycle into its own slot instead of falling back', () => {
    expect(resolveUiEnvEnvironment(snapshot({ SDKWORK_ENVIRONMENT: 'demo' }))).toBe('demo')
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'cloud.demo',
      SDKWORK_BIRDCODER_PLATFORM_API_GATEWAY_HTTP_URL: 'https://api-demo.sdkwork.com',
      SDKWORK_ACCESS_TOKEN: 'jwt.demo',
    }))).toEqual({
      environment: 'demo',
      demo: {
        apiBaseUrl: 'https://api-demo.sdkwork.com',
        accessToken: 'jwt.demo',
      },
    })
  })

  it('resolves the base URL by priority: gateway, app-api, application ingress', () => {
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.development',
      SDKWORK_BIRDCODER_PLATFORM_API_GATEWAY_HTTP_URL: 'https://api.birdcoder.com',
      SDKWORK_BIRDCODER_APP_API_BASE_URL: 'https://app.birdcoder.com',
      SDKWORK_BIRDCODER_APPLICATION_PUBLIC_HTTP_URL: 'http://127.0.0.1:10240',
    })).development?.apiBaseUrl).toBe('https://api.birdcoder.com')
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.development',
      SDKWORK_BIRDCODER_APP_API_BASE_URL: 'https://app.birdcoder.com',
      SDKWORK_BIRDCODER_APPLICATION_PUBLIC_HTTP_URL: 'http://127.0.0.1:10240',
    })).development?.apiBaseUrl).toBe('https://app.birdcoder.com')
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.development',
      SDKWORK_BIRDCODER_APPLICATION_PUBLIC_HTTP_URL: 'http://127.0.0.1:10240',
    })).development?.apiBaseUrl).toBe('http://127.0.0.1:10240')
  })

  it('projects the published server egress IPs', () => {
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.development',
      SDKWORK_OFFICIAL_ACCOUNT_SERVER_IPS: ' 1.2.3.4, 5.6.7.8 ',
    }))).toEqual({
      environment: 'development',
      development: { officialAccountServerIps: '1.2.3.4, 5.6.7.8' },
    })
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.development',
    }))).toEqual({ environment: 'development' })
  })

  it('projects the IM gateway origin from its launch keys', () => {
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.development',
      SDKWORK_IM_API_BASE_URL: 'http://api-dev.birdcoder.com',
    }))).toEqual({
      environment: 'development',
      development: { imApiBaseUrl: 'http://api-dev.birdcoder.com' },
    })
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.production',
      SDKWORK_BIRDCODER_IM_API_BASE_URL: 'https://api.birdcoder.com',
    })).production?.imApiBaseUrl).toBe('https://api.birdcoder.com')
    // Without an IM key the profile carries none, so the IM SDK inherits the
    // environment's API gateway (ENVIRONMENT_SPEC section 6).
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.production',
      SDKWORK_BIRDCODER_PLATFORM_API_GATEWAY_HTTP_URL: 'https://api.birdcoder.com',
    }))).toEqual({
      environment: 'production',
      production: { apiBaseUrl: 'https://api.birdcoder.com' },
    })
  })

  it('projects the IM embed bundle URL from its launch keys', () => {
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.development',
      SDKWORK_IM_EMBED_URL: 'https://im.example.test/embed.js',
    }))).toEqual({
      environment: 'development',
      development: { imEmbedUrl: 'https://im.example.test/embed.js' },
    })
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.development',
      SDKWORK_BIRDCODER_IM_EMBED_URL: 'https://bird.example.test/embed.js',
    })).development?.imEmbedUrl).toBe('https://bird.example.test/embed.js')
    // The generic key wins when a deployment declares both.
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.development',
      SDKWORK_IM_EMBED_URL: 'https://im.example.test/embed.js',
      SDKWORK_BIRDCODER_IM_EMBED_URL: 'https://bird.example.test/embed.js',
    })).development?.imEmbedUrl).toBe('https://im.example.test/embed.js')
  })

  it('projects the registered deploy application id and product key', () => {
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'cloud.production',
      SDKWORK_APP_ID: '382429273778032640',
      SDKWORK_APP_KEY: 'sdkwork-birdcoder2-web-app',
    }))).toEqual({
      environment: 'production',
      production: { appId: '382429273778032640', appKey: 'sdkwork-birdcoder2-web-app' },
    })
    // The application-scoped key wins, and the un-materialized placeholder is
    // never projected as an installation.
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'cloud.production',
      SDKWORK_BIRDCODER_APP_ID: 'app_01a18b4f',
      SDKWORK_APP_ID: '382429273778032640',
    }))).toEqual({
      environment: 'production',
      production: { appId: 'app_01a18b4f' },
    })
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'cloud.production',
      SDKWORK_APP_ID: '__SDKWORK_DEPLOY_APPLICATION_ID__',
    }))).toEqual({ environment: 'production' })
  })

  it('omits empty access token and base URL fields', () => {
    expect(projectSdkworkEnvBase(snapshot({
      SDKWORK_PROFILE_ID: 'standalone.production',
      SDKWORK_ACCESS_TOKEN: '   ',
    }))).toEqual({ environment: 'production' })
  })

  it('keeps the user layer authoritative: absent env fields stay on defaults', () => {
    const base = projectSdkworkEnvBase(snapshot({ SDKWORK_PROFILE_ID: 'standalone.development' }))
    expect(base.development).toBeUndefined()
  })
})
