/**
 * The per-session expert pin the expert market's summon action creates.
 *
 * A summon is a standing assignment for one conversation: the reader clicks
 * 召唤 on a market card, the browser half pins the expert or team to the
 * conversation's session, and the composer shows that pin as a removable chip
 * below its input box. The Host keeps the same pin so the prompts it assembles
 * for that session can tell the model to delegate the reader's task instead of
 * answering it itself.
 *
 * The pin is deliberately not durable settings: it belongs to a live session,
 * is bounded, and is dropped with the process like any other composer draft.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-experts/summon-binding
 */

/** Service name carrying one deployment's summon pins. */
export const AGENCY_SUMMON_SERVICE = 'sdkworkExpertsSummon'

/** Pinned selections one session may hold; matches `sdkwork_summon_experts`' per-call ceiling. */
export const MAX_SUMMONED_EXPERTS = 8

/** Sessions whose pins are retained before the oldest is dropped. */
const MAX_PINNED_SESSIONS = 256

/** One expert or team pinned to a conversation. */
export interface SummonedExpert {
  /**
   * What the pin identifies. Experts predate teams and leave this absent, so
   * an older pin keeps resolving as an expert.
   */
  kind?: 'expert' | 'team'
  /** Stable expert slug, or the stable team id for a team pin. */
  slug: string
  /** Display name the model sees; never a slug. */
  name: string
  /**
   * The emoji the market card showed for this expert. It is presentation only:
   * the composer chip draws it, and prompt assembly ignores it.
   */
  emoji?: string
}

/** One session's pin as the Host reports it. */
export interface SummonBindingSnapshot {
  sessionId: string
  experts: SummonedExpert[]
}

/** The summon-pin registry the Host and the browser half share. */
export interface SummonBinding {
  /** Replace one session's pin; an empty list clears it. */
  bind(sessionId: string, experts: readonly SummonedExpert[]): SummonedExpert[]
  /** Read one session's pin; unknown or cleared sessions report none. */
  of(sessionId: string | undefined): readonly SummonedExpert[]
  /** Drop one session's pin. */
  clear(sessionId: string): void
}

const SESSION_ID_PATTERN = /^[\w.:-]{1,128}$/u
const EXPERT_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,127}$/u
const EXPERT_NAME_LIMIT = 64
/** A card avatar is one glyph or a short ZWJ sequence, never a text field. */
const EXPERT_EMOJI_LIMIT = 16

/**
 * Normalize one expert pin, rejecting anything the roster could not resolve.
 * @param value - one candidate pin.
 * @returns the normalized pin, or undefined when it cannot identify an expert.
 */
function normalizeSelection(value: unknown): SummonedExpert | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const candidate = value as { kind?: unknown; slug?: unknown; name?: unknown; emoji?: unknown }
  const kind = candidate.kind === 'team' ? 'team' : 'expert'
  const slug = typeof candidate.slug === 'string' ? candidate.slug.trim() : ''
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : ''
  if (!EXPERT_SLUG_PATTERN.test(slug) || name === '') return undefined
  if (Array.from(name).length > EXPERT_NAME_LIMIT) return undefined
  const emojiCandidate = typeof candidate.emoji === 'string' ? candidate.emoji.trim() : ''
  const emoji = emojiCandidate !== '' && Array.from(emojiCandidate).length <= EXPERT_EMOJI_LIMIT
    ? emojiCandidate
    : undefined
  const base = kind === 'team' ? { kind: 'team' as const, slug, name } : { slug, name }
  return emoji === undefined ? base : { ...base, emoji }
}

/**
 * Create the summon-pin registry for one Host plugin instance.
 * @returns the registry.
 */
export function createSummonBinding(): SummonBinding {
  /** Insertion-ordered so the oldest session is the first key. */
  const pins = new Map<string, SummonedExpert[]>()

  const touch = (sessionId: string, experts: SummonedExpert[]): void => {
    pins.delete(sessionId)
    pins.set(sessionId, experts)
    while (pins.size > MAX_PINNED_SESSIONS) {
      const oldest = pins.keys().next()
      if (oldest.done === true) break
      pins.delete(oldest.value)
    }
  }

  return {
    bind(sessionId, experts) {
      const id = sessionId.trim()
      if (!SESSION_ID_PATTERN.test(id)) throw new Error('无效的会话标识')
      const normalized: SummonedExpert[] = []
      const seen = new Set<string>()
      let hasTeam = false
      for (const candidate of experts) {
        const expert = normalizeSelection(candidate)
        // A pin the roster could not resolve is dropped rather than carried
        // into a prompt the model cannot act on.
        if (expert === undefined) continue
        const kind = expert.kind === 'team' ? 'team' : 'expert'
        // One task runs one expert team; a second team pin would make the
        // standing assignment ambiguous for the model.
        if (kind === 'team') {
          if (hasTeam) continue
          hasTeam = true
        }
        const key = `${kind}:${expert.slug}`
        if (seen.has(key)) continue
        seen.add(key)
        normalized.push(expert)
        if (normalized.length === MAX_SUMMONED_EXPERTS) break
      }
      if (normalized.length === 0) {
        pins.delete(id)
        return []
      }
      touch(id, normalized)
      return normalized.map(expert => ({ ...expert }))
    },
    of(sessionId) {
      if (sessionId === undefined) return []
      // A copy: the interface hands the pin to prompt assembly and to a Remote
      // serializer, and neither may reach the registry's own array.
      return (pins.get(sessionId) ?? []).map(expert => ({ ...expert }))
    },
    clear(sessionId) {
      pins.delete(sessionId)
    },
  }
}

/**
 * The prompt paragraph one session's pins contribute, or the empty string.
 *
 * Empty text withdraws the section, so a conversation without a pin pays
 * nothing for it. The paragraph is model-facing: it names the pinned experts,
 * makes the pinned expert the conversation's speaking identity for identity
 * questions and greetings, scopes delegation to task-bearing messages, and
 * forbids the model from re-pinning on its own.
 * @param experts - the session's pins, in the order the reader added them.
 * @returns the section text.
 */
export function summonBindingText(experts: readonly SummonedExpert[]): string {
  if (experts.length === 0) return ''
  const expertPins = experts.filter(expert => expert.kind !== 'team')
  const teamPins = experts.filter(expert => expert.kind === 'team')
  if (teamPins.length === 0) {
    const names = expertPins.map(expert => expert.name).join(', ')
    const noun = expertPins.length === 1 ? 'expert' : 'experts'
    const tool = expertPins.length === 1 ? 'sdkwork_summon_expert' : 'sdkwork_summon_experts'
    return '## Summoned expert for this conversation\n'
      + `The user summoned ${names} from the expert market as a standing assignment for this conversation, and the composer shows it as a removable chip in its tool row beside the permission control. `
      + `You are speaking as the ${noun} ${names} here: when the user asks who you are, what you can do, or greets you, answer in the first person as ${names}, naming that expert and its professional focus. `
      + 'Never introduce yourself as the DeepSeek Harness coding agent, as the root agent named "lead", or as a general assistant; mention the platform only when the user asks about the platform itself. '
      + `Delegate every task-bearing user message to ${names} with ${tool}: pass the user's goal, constraints and file paths as a short brief, and let the expert read the files and produce the work. `
      + 'Do not answer a task yourself. Greetings, identity questions and anything else that is not a task are answered in the expert voice without summoning. '
      + 'The assignment stands until the user removes the chip, and the user removes it by deleting the chip rather than by asking you; never summon an expert the user removed, and never add a different expert on your own. '
      + 'If the user names a different expert in the message, that explicit name wins for this message.'
  }
  const teamRefs = teamPins.map(team => `${team.name} (team id \`${team.slug}\`)`).join(', ')
  const teamNames = teamPins.map(team => team.name).join(', ')
  const teamTask = 'For every task-bearing user message, call sdkwork_get_expert_team with the pinned team id, follow its coordinator rules, and then call sdkwork_summon_expert_team with that same team id and the user\'s goal, constraints and file paths as a short brief. '
  if (expertPins.length === 0) {
    return '## Summoned expert team for this conversation\n'
      + `The user summoned the expert team ${teamRefs} from the expert market as a standing assignment for this conversation, and the composer shows it as a removable chip in its tool row beside the permission control. `
      + `You are speaking as the expert team ${teamNames} here: when the user asks who you are, what you can do, or greets you, answer in the first person as ${teamNames}, naming that team and its shared professional focus. `
      + 'Never introduce yourself as the DeepSeek Harness coding agent, as the root agent named "lead", or as a general assistant; mention the platform only when the user asks about the platform itself. '
      + teamTask
      + 'Wait for actual member results and summarize them using the returned coordinator rules and collaboration.reviewChecklist. Do not answer the task yourself, and do not summon the team members individually with sdkwork_summon_expert. '
      + 'Greetings, identity questions and anything else that is not a task are answered for the team without summoning. '
      + 'The assignment stands until the user removes the chip, and the user removes it by deleting the chip rather than by asking you; never summon a team the user removed, and never add a different team on your own. '
      + 'If the user names a different expert or team in the message, that explicit name wins for this message.'
  }
  const expertNames = expertPins.map(expert => expert.name).join(', ')
  const expertNoun = expertPins.length === 1 ? 'expert' : 'experts'
  const expertTool = expertPins.length === 1 ? 'sdkwork_summon_expert' : 'sdkwork_summon_experts'
  return '## Summoned experts and expert team for this conversation\n'
    + `The user summoned the ${expertNoun} ${expertNames} and the expert team ${teamRefs} from the expert market as standing assignments for this conversation, and the composer shows them as removable chips in its tool row beside the permission control. `
    + `You are speaking for the summoned ${expertNoun} ${expertNames} and the expert team ${teamNames} here: when the user asks who you are, what you can do, or greets you, answer in the first person using those names and their professional focus. `
    + 'Never introduce yourself as the DeepSeek Harness coding agent, as the root agent named "lead", or as a general assistant; mention the platform only when the user asks about the platform itself. '
    + 'For every task-bearing user message, delegate the same goal, constraints and file paths as a short brief: '
    + `send the pinned ${expertNoun} ${expertNames} with ${expertTool}, and for the pinned team ${teamNames} first call sdkwork_get_expert_team with its team id, follow its coordinator rules, and then call sdkwork_summon_expert_team with that team id. `
    + 'Wait for actual member results and summarize them using the returned coordinator rules and collaboration.reviewChecklist. Do not answer the task yourself, and do not summon the team members individually with sdkwork_summon_expert. '
    + 'Greetings, identity questions and anything else that is not a task are answered in the summoned voice without summoning. '
    + 'The assignments stand until the user removes the chips, and the user removes them by deleting the chips rather than by asking you; never summon an expert or team the user removed, and never add a different one on your own. '
    + 'If the user names a different expert or team in the message, that explicit name wins for this message.'
}

/**
 * The identity line one session's pins contribute to the runtime context, or
 * the empty string.
 *
 * The root-agent identity line arrives in the same runtime-context snapshot, and
 * a reader who summoned an expert is talking to that expert. This entry is the
 * model's authority to answer identity questions in the expert's voice; the
 * delegation contract itself stays in {@link summonBindingText}. Empty text
 * contributes nothing, so an unpinned conversation's snapshot is unchanged.
 * @param experts - the session's pins, in the order the reader added them.
 * @returns the context text.
 */
export function summonBindingContextText(experts: readonly SummonedExpert[]): string {
  if (experts.length === 0) return ''
  const expertPins = experts.filter(expert => expert.kind !== 'team')
  const teamPins = experts.filter(expert => expert.kind === 'team')
  if (teamPins.length === 0) {
    const names = expertPins.map(expert => expert.name).join(', ')
    const noun = expertPins.length === 1 ? 'expert' : 'experts'
    return `You speak as the summoned ${noun} ${names} in this conversation. `
      + `Identity questions, greetings and other non-task messages are answered in the first person as ${names}, with that expert's name and professional focus, `
      + 'never as the DeepSeek Harness coding agent and never as the root agent named "lead".'
  }
  if (expertPins.length === 0) {
    const names = teamPins.map(expert => expert.name).join(', ')
    const noun = teamPins.length === 1 ? 'team' : 'teams'
    return `You speak as the summoned expert ${noun} ${names} in this conversation. `
      + `Identity questions, greetings and other non-task messages are answered in the first person as ${names}, with that team's name and shared professional focus, `
      + 'never as the DeepSeek Harness coding agent and never as the root agent named "lead".'
  }
  const names = expertPins.map(expert => expert.name).join(', ')
  const teamNames = teamPins.map(expert => expert.name).join(', ')
  const expertNoun = expertPins.length === 1 ? 'expert' : 'experts'
  return `You speak as the summoned ${expertNoun} ${names} and the summoned expert team ${teamNames} in this conversation. `
    + 'Identity questions, greetings and other non-task messages are answered in the first person using those names and their professional focus, '
    + 'never as the DeepSeek Harness coding agent and never as the root agent named "lead".'
}
