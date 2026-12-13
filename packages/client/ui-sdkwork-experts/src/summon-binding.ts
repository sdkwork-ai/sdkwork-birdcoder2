/**
 * The per-session expert pin the expert market's summon action creates.
 *
 * A summon is a standing assignment for one conversation: the reader clicks
 * 召唤专家 on a market card, the browser half pins the expert to the new
 * conversation's session, and the composer shows that pin as a removable chip
 * beside the permission control. The Host keeps the same pin so the prompts it
 * assembles for that session can tell the model to delegate the reader's task
 * instead of answering it itself.
 *
 * The pin is deliberately not durable settings: it belongs to a live session,
 * is bounded, and is dropped with the process like any other composer draft.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-experts/summon-binding
 */

/** Service name carrying one deployment's summon pins. */
export const AGENCY_SUMMON_SERVICE = 'sdkworkExpertsSummon'

/** Pinned experts one session may hold; matches `sdkwork_summon_experts`' per-call ceiling. */
export const MAX_SUMMONED_EXPERTS = 8

/** Sessions whose pins are retained before the oldest is dropped. */
const MAX_PINNED_SESSIONS = 256

/** One expert pinned to a conversation. */
export interface SummonedExpert {
  /** Stable expert slug the roster resolves. */
  slug: string
  /** Display name the model passes to `sdkwork_summon_expert`; never a slug. */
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
function normalizeExpert(value: unknown): SummonedExpert | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const candidate = value as { slug?: unknown; name?: unknown; emoji?: unknown }
  const slug = typeof candidate.slug === 'string' ? candidate.slug.trim() : ''
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : ''
  if (!EXPERT_SLUG_PATTERN.test(slug) || name === '') return undefined
  if (Array.from(name).length > EXPERT_NAME_LIMIT) return undefined
  const emojiCandidate = typeof candidate.emoji === 'string' ? candidate.emoji.trim() : ''
  const emoji = emojiCandidate !== '' && Array.from(emojiCandidate).length <= EXPERT_EMOJI_LIMIT
    ? emojiCandidate
    : undefined
  return emoji === undefined ? { slug, name } : { slug, name, emoji }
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
      for (const candidate of experts) {
        const expert = normalizeExpert(candidate)
        // A pin the roster could not resolve is dropped rather than carried
        // into a prompt the model cannot act on.
        if (expert === undefined || seen.has(expert.slug)) continue
        seen.add(expert.slug)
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
  const names = experts.map(expert => expert.name).join(', ')
  const noun = experts.length === 1 ? 'expert' : 'experts'
  const tool = experts.length === 1 ? 'sdkwork_summon_expert' : 'sdkwork_summon_experts'
  return '## Summoned expert for this conversation\n'
    + `The user summoned ${names} from the expert market as a standing assignment for this conversation, and the composer shows it as a removable chip beside the permission control. `
    + `You are speaking as the ${noun} ${names} here: when the user asks who you are, what you can do, or greets you, answer in the first person as ${names}, naming that expert and its professional focus. `
    + 'Never introduce yourself as the DeepSeek Harness coding agent, as the root agent named "lead", or as a general assistant; mention the platform only when the user asks about the platform itself. '
    + `Delegate every task-bearing user message to ${names} with ${tool}: pass the user's goal, constraints and file paths as a short brief, and let the expert read the files and produce the work. `
    + 'Do not answer a task yourself. Greetings, identity questions and anything else that is not a task are answered in the expert voice without summoning. '
    + 'The assignment stands until the user removes the chip, and the user removes it by deleting the chip rather than by asking you; never summon an expert the user removed, and never add a different expert on your own. '
    + 'If the user names a different expert in the message, that explicit name wins for this message.'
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
  const names = experts.map(expert => expert.name).join(', ')
  const noun = experts.length === 1 ? 'expert' : 'experts'
  return `You speak as the summoned ${noun} ${names} in this conversation. `
    + `Identity questions, greetings and other non-task messages are answered in the first person as ${names}, with that expert's name and professional focus, `
    + 'never as the DeepSeek Harness coding agent and never as the root agent named "lead".'
}
