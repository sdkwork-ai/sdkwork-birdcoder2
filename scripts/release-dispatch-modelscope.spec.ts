/**
 * Prompt-supplied ModelScope credential handoff.
 *
 * The public repository retains workflow dispatch inputs in the run event, so the
 * dispatcher must send a supplied token to `gh secret set` on stdin and then
 * dispatch only non-secret inputs. These tests also pin validation running before
 * the secret is changed and the workflow's latest-release default.
 */
import { describe, expect, it } from 'vitest'
import {
  dispatchModelscopeSync,
  githubRepositoryFromRemote,
  resolveDefaultBranch,
  validateDispatchOptions,
  type DispatchOptions,
  type GhRunner,
} from './release/dispatch-modelscope-sync.ts'

const REPO = 'sdkwork-ai/sdkwork-birdcoder2'
const TOKEN = 'ms-test-token-never-in-argv'

interface GhCall {
  readonly args: readonly string[]
  readonly input?: string
}

function recordingGh(options?: { readonly failAction?: string; readonly stdout?: string }): {
  readonly calls: GhCall[]
  readonly gh: GhRunner
} {
  const calls: GhCall[] = []
  const gh: GhRunner = (args, input) => {
    calls.push({ args, ...(input === undefined ? {} : { input }) })
    if (options?.failAction !== undefined && args.includes(options.failAction)) {
      return { status: 1, stdout: '', stderr: 'simulated gh failure' }
    }
    return { status: 0, stdout: options?.stdout ?? '', stderr: '' }
  }
  return { calls, gh }
}

function options(overrides: Partial<DispatchOptions> = {}): DispatchOptions {
  return {
    repo: REPO,
    ref: 'main',
    oemDomain: 'birdcoder.com',
    version: '0.3.0-rc.3',
    dataset: 'sdkwork/birdcoder',
    dryRun: false,
    ...overrides,
  }
}

describe('ModelScope dispatch helper', () => {
  it('derives the target from origin rather than the upstream remote gh may select', () => {
    for (const remote of [
      'https://github.com/sdkwork-ai/sdkwork-birdcoder2.git',
      'git@github.com:sdkwork-ai/sdkwork-birdcoder2.git',
      'ssh://git@github.com/sdkwork-ai/sdkwork-birdcoder2.git',
    ]) {
      expect(githubRepositoryFromRemote(remote)).toBe(REPO)
    }
    expect(githubRepositoryFromRemote('https://github.com/deepseek-ai/deepseek-harness.git'))
      .toBe('deepseek-ai/deepseek-harness')
    expect(githubRepositoryFromRemote('https://gitlab.com/sdkwork-ai/sdkwork-birdcoder2.git')).toBeUndefined()
    expect(githubRepositoryFromRemote('C:\\checkouts\\sdkwork-birdcoder2')).toBeUndefined()
  })

  it('stores a prompt-supplied token through stdin and never dispatches it as an input', () => {
    const { calls, gh } = recordingGh()
    const result = dispatchModelscopeSync({ ...options(), token: TOKEN }, gh)

    expect(result).toEqual({
      secretUpdated: true,
      workflowUrl: `https://github.com/${REPO}/actions/workflows/modelscope-sync.yml`,
    })
    expect(calls[0]).toEqual({
      args: ['secret', 'set', 'MODELSCOPE_API_TOKEN', '--repo', REPO],
      input: `${TOKEN}\n`,
    })
    expect(calls[1]?.args).toEqual([
      'workflow', 'run', 'modelscope-sync.yml',
      '--repo', REPO,
      '--ref', 'main',
      '-f', 'oem_domain=birdcoder.com',
      '-f', 'version=0.3.0-rc.3',
      '-f', 'dataset=sdkwork/birdcoder',
    ])
    expect(calls[1]?.input).toBeUndefined()
    for (const call of calls) {
      expect(call.args.some(arg => arg.includes(TOKEN))).toBe(false)
    }
  })

  it('dispatches with the existing secret when no token is supplied', () => {
    const { calls, gh } = recordingGh()
    const result = dispatchModelscopeSync({ repo: REPO, ref: 'main', oemDomain: 'birdcoder.com', dryRun: true }, gh)

    expect(result.secretUpdated).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.args).toEqual([
      'workflow', 'run', 'modelscope-sync.yml',
      '--repo', REPO,
      '--ref', 'main',
      '-f', 'oem_domain=birdcoder.com',
      '-f', 'dry-run=true',
    ])
  })

  it('rejects invalid inputs before changing the repository secret', () => {
    const { calls, gh } = recordingGh()
    for (const invalid of [
      options({ repo: '../outside' }),
      options({ ref: '../main' }),
      options({ oemDomain: 'https://birdcoder.com/path' }),
      options({ oemDomain: 'BirdCoder.com' }),
      options({ version: 'v0.3.0' }),
      options({ dataset: 'sdkwork' }),
      options({ channel: 'beta' as 'nightly' }),
      options({ targets: 'win-x64, bad target' }),
      options({ token: 'line-one\nline-two' }),
      options({ token: '' }),
    ]) {
      expect(() => dispatchModelscopeSync(invalid, gh)).toThrow(/ModelScope dispatch/)
    }
    expect(calls).toHaveLength(0)
  })

  it('stops before dispatch when storing the secret fails', () => {
    const { calls, gh } = recordingGh({ failAction: 'set' })
    expect(() => dispatchModelscopeSync({ ...options(), token: TOKEN }, gh)).toThrow(/storing MODELSCOPE_API_TOKEN/)
    expect(calls).toHaveLength(1)
  })

  it('resolves the explicit ref gh workflow run requires', () => {
    const { calls, gh } = recordingGh({ stdout: 'main\n' })
    const result = resolveDefaultBranch(REPO, gh)
    expect(result).toBe('main')
    expect(calls[0]?.args).toEqual([
      'repo', 'view', REPO,
      '--json', 'defaultBranchRef',
      '--jq', '.defaultBranchRef.name',
    ])
    expect(() => {
      validateDispatchOptions(options({ channel: 'stable' }))
    }).not.toThrow()
  })
})
