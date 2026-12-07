import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { verifySdkworkTokenManagerWiring } from './verify-sdkwork-token-manager-wiring.ts'

const roots: string[] = []

/** Build one throwaway repository root with a packages/client fixture. */
function fixture(packages: Record<string, { index: string; service?: string }>): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-sdkwork-wiring-'))
  roots.push(root)
  mkdirSync(join(root, 'packages', 'client'), { recursive: true })
  for (const [name, files] of Object.entries(packages)) {
    // A scoped package name contains a slash; the fixture directory must stay
    // one level below packages/client so discovery sees it as a package.
    const packageDir = join(root, 'packages', 'client', name.replace(/^@[^/]+\//u, ''))
    mkdirSync(join(packageDir, 'src', 'client'), { recursive: true })
    writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name }))
    writeFileSync(join(packageDir, 'src', 'client', 'index.ts'), files.index)
    if (files.service !== undefined) {
      writeFileSync(join(packageDir, 'src', 'client', 'service.ts'), files.service)
    }
  }
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('verifySdkworkTokenManagerWiring', () => {
  it('rejects an empty corpus instead of reporting success', () => {
    const root = fixture({})
    expect(verifySdkworkTokenManagerWiring(root)).toEqual([
      expect.objectContaining({ rule: 'corpus' }),
    ])
  })

  it('requires the shared manager in inject and in the apply body', () => {
    const root = fixture({
      '@deepseek-ai/dsh-client-fixture-private': {
        index: [
          "import { createTokenManager } from '@sdkwork/sdk-common'",
          "export const inject = ['slots']",
          'const manager = createTokenManager()',
          'void manager',
        ].join('\n'),
      },
    })
    const violations = verifySdkworkTokenManagerWiring(root)
    expect(violations.filter(violation => violation.rule === 'shared-token-manager')).toHaveLength(2)
  })

  it('rejects a constructor that requires a token manager when the call omits it', () => {
    const root = fixture({
      '@deepseek-ai/dsh-client-fixture-direct': {
        index: [
          "import type { Context } from '@deepseek-ai/cordis'",
          "import { Service } from './service.ts'",
          "export const inject = ['sdkworkTokenManager']",
          'export function apply(ctx: Context): void {',
          '  void ctx.sdkworkTokenManager',
          '  new Service()',
          '}',
        ].join('\n'),
        service: [
          "import type { AuthTokenManager } from '@sdkwork/sdk-common'",
          'export class Service {',
          '  constructor(private readonly tokenManager: AuthTokenManager) {}',
          '}',
        ].join('\n'),
      },
    })
    expect(verifySdkworkTokenManagerWiring(root)).toEqual([
      expect.objectContaining({ rule: 'constructor-token-manager' }),
    ])
  })

  it('accepts a constructor call that passes the shared manager', () => {
    const root = fixture({
      '@deepseek-ai/dsh-client-fixture-compliant': {
        index: [
          "import type { Context } from '@deepseek-ai/cordis'",
          "import { Service } from './service.ts'",
          "export const inject = ['sdkworkTokenManager']",
          'export function apply(ctx: Context): void {',
          '  new Service(ctx.sdkworkTokenManager)',
          '}',
        ].join('\n'),
        service: [
          "import type { AuthTokenManager } from '@sdkwork/sdk-common'",
          'export class Service {',
          '  constructor(private readonly tokenManager: AuthTokenManager) {}',
          '}',
        ].join('\n'),
      },
    })
    expect(verifySdkworkTokenManagerWiring(root)).toEqual([])
  })

  it('reads a token manager required through an options interface', () => {
    const root = fixture({
      '@deepseek-ai/dsh-client-fixture-options': {
        index: [
          "import type { Context } from '@deepseek-ai/cordis'",
          "import { Service } from './service.ts'",
          "export const inject = ['sdkworkTokenManager']",
          'export function apply(ctx: Context): void {',
          '  void ctx.sdkworkTokenManager',
          '  new Service({})',
          '}',
        ].join('\n'),
        service: [
          "import type { AuthTokenManager } from '@sdkwork/sdk-common'",
          'export interface ServiceOptions {',
          '  tokenManager: AuthTokenManager',
          '}',
          'export class Service {',
          '  constructor(private readonly options: ServiceOptions) {}',
          '}',
        ].join('\n'),
      },
    })
    expect(verifySdkworkTokenManagerWiring(root)).toEqual([
      expect.objectContaining({ rule: 'constructor-token-manager' }),
    ])
  })

  it('accepts an options object that names the token manager', () => {
    const root = fixture({
      '@deepseek-ai/dsh-client-fixture-options-ok': {
        index: [
          "import type { Context } from '@deepseek-ai/cordis'",
          "import { Service } from './service.ts'",
          "export const inject = ['sdkworkTokenManager']",
          'export function apply(ctx: Context): void {',
          '  new Service({ tokenManager: ctx.sdkworkTokenManager })',
          '}',
        ].join('\n'),
        service: [
          "import type { AuthTokenManager } from '@sdkwork/sdk-common'",
          'export interface ServiceOptions {',
          '  tokenManager: AuthTokenManager',
          '}',
          'export class Service {',
          '  constructor(private readonly options: ServiceOptions) {}',
          '}',
        ].join('\n'),
      },
    })
    expect(verifySdkworkTokenManagerWiring(root)).toEqual([])
  })

  it('keeps the IAM provider exempt because it publishes the manager', () => {
    const root = fixture({
      '@deepseek-ai/dsh-client-ui-sdkwork-iam': {
        index: [
          "import { createTokenManager } from '@sdkwork/sdk-common'",
          'const manager = createTokenManager()',
          'void manager',
        ].join('\n'),
      },
    })
    expect(verifySdkworkTokenManagerWiring(root)).toEqual([])
  })
})
