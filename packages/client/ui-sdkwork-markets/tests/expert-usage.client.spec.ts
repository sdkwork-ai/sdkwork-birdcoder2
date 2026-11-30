// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import {
  enableExpert,
  enableTeam,
  expertMention,
  teamMention,
  EXPERT_SUMMON_SERVICE,
  type AgencyExpertsRemote,
  type ExpertRemoteResult,
  type ExpertTeamEnablement,
} from '../src/client/expertUsage.ts'

/** One ok Remote envelope. */
function ok<T>(value: T): ExpertRemoteResult<T> {
  return { ok: true, value }
}

/** One refused Remote envelope. */
function refused(): ExpertRemoteResult<never> {
  return { ok: false, error: { message: 'refused' } }
}

/**
 * The expert Remote double the card actions call.
 * @param enabled - the expert slugs the plugin reports as enabled.
 * @returns the double plus the two mocks to assert on.
 */
function expertRemote(enabled: string[] = []) {
  const getEnabled = vi.fn(async () => ok({ enabled, revision: 1 }))
  const setEnabled = vi.fn(async (next: string[]) => ok({ enabled: next, revision: 2 }))
  return { remote: { getEnabled, setEnabled }, getEnabled, setEnabled }
}

/**
 * One team Remote double.
 * @param enabledTeams - the teams the plugin reports as enabled.
 * @param write - whether the write succeeds.
 * @returns the double plus its mocks.
 */
function teamRemote(enabledTeams: string[], write: 'ok' | 'refused' = 'ok') {
  const enablement = (next: string[]): ExpertTeamEnablement => ({ teams: [{ id: 'team-product' }], enabledTeams: next, revision: 3 })
  const getTeams = vi.fn(async () => ok(enablement(enabledTeams)))
  const setTeamEnabled = vi.fn(async (_id: string, enabled: boolean) => (
    write === 'ok' ? ok(enablement(enabled ? ['team-product'] : [])) : refused()
  ))
  const remote: AgencyExpertsRemote = {
    getEnabled: vi.fn(async () => ok({ enabled: [], revision: 1 })),
    setEnabled: vi.fn(async () => ok({ enabled: [], revision: 1 })),
    getTeams,
    setTeamEnabled,
  }
  return { remote, getTeams, setTeamEnabled }
}

describe('expert and team mentions', () => {
  it('keeps the package reference format with its no-break space', () => {
    expect(expertMention('代码审查专家')).toBe('@代码审查专家\u00A0')
    // A catalog name that arrives with its own marker does not double it.
    expect(expertMention('  @@审阅者 ')).toBe('@审阅者\u00A0')
    expect(teamMention('产品方案评审团')).toBe('@专家团：产品方案评审团\u00A0')
  })

  it('names the client service the expert package provides for a summon pin', () => {
    // The two packages share this string, the way they share the panel key.
    expect(EXPERT_SUMMON_SERVICE).toBe('agencyExpertSummon')
  })
})

describe('enableExpert', () => {
  it('adds the slug when the plugin has not enabled it yet', async () => {
    const { remote, setEnabled } = expertRemote(['designer'])
    await expect(enableExpert(remote, 'reviewer')).resolves.toBe(true)
    expect(setEnabled).toHaveBeenCalledWith(['designer', 'reviewer'], 1)
  })

  it('writes nothing when the expert is already enabled', async () => {
    const { remote, setEnabled } = expertRemote(['reviewer'])
    await expect(enableExpert(remote, 'reviewer')).resolves.toBe(true)
    expect(setEnabled).not.toHaveBeenCalled()
  })

  it('reports false when the plugin refuses the read or the write', async () => {
    const getEnabled = vi.fn(async () => refused())
    const setEnabled = vi.fn()
    await expect(enableExpert({ getEnabled, setEnabled } as unknown as AgencyExpertsRemote, 'reviewer'))
      .resolves.toBe(false)
    expect(setEnabled).not.toHaveBeenCalled()

    const unwritable = expertRemote()
    unwritable.remote.setEnabled = vi.fn(async () => refused())
    await expect(enableExpert(unwritable.remote, 'reviewer')).resolves.toBe(false)
  })

  it('reports false for a Remote that answers nothing at all', async () => {
    // An unmounted or older namespace answers undefined rather than an
    // envelope; enabling must then fail closed instead of throwing.
    const getEnabled = vi.fn(async () => undefined)
    const setEnabled = vi.fn()
    await expect(enableExpert({ getEnabled, setEnabled } as unknown as AgencyExpertsRemote, 'reviewer'))
      .resolves.toBe(false)
    expect(setEnabled).not.toHaveBeenCalled()
  })
})

describe('enableTeam', () => {
  it('reports undefined for a package that predates the team-enable call', async () => {
    const { remote } = expertRemote()
    await expect(enableTeam(remote, 'team-product')).resolves.toBeUndefined()
  })

  it('adds the team when it is not enabled yet and reports the plugin answer', async () => {
    const { remote, setTeamEnabled } = teamRemote([])
    await expect(enableTeam(remote, 'team-product')).resolves.toBe(true)
    expect(setTeamEnabled).toHaveBeenCalledWith('team-product', true, 3)
  })

  it('writes nothing when the team is already enabled', async () => {
    const { remote, setTeamEnabled } = teamRemote(['team-product'])
    await expect(enableTeam(remote, 'team-product')).resolves.toBe(true)
    expect(setTeamEnabled).not.toHaveBeenCalled()
  })

  it('reports undefined when the team read is refused', async () => {
    const getTeams = vi.fn(async () => refused())
    const setTeamEnabled = vi.fn()
    const remote = { getTeams, setTeamEnabled } as unknown as AgencyExpertsRemote
    await expect(enableTeam(remote, 'team-product')).resolves.toBeUndefined()
    expect(setTeamEnabled).not.toHaveBeenCalled()
  })

  it('reports undefined when the team write is refused', async () => {
    const { remote, setTeamEnabled } = teamRemote([], 'refused')
    await expect(enableTeam(remote, 'team-product')).resolves.toBeUndefined()
    expect(setTeamEnabled).toHaveBeenCalledTimes(1)
  })
})
