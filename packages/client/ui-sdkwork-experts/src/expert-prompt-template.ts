/**
 * Local expert prompt template.
 *
 * A managed agent created in `sdkwork-agents` is not required to carry a
 * non-empty system prompt. Summoning must still work: when the record has no
 * prompt (or the synced persona overlay missed it), the Host renders this
 * local template with the expert's display name, description and — for a
 * `local-execution` agent — its Harness engine.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-experts/expert-prompt-template
 */

/** Local expert prompt template per locale; `{name}` is mandatory. */
export const LOCAL_EXPERT_PROMPT_TEMPLATES = {
  zh: '你是被召唤的专家「{name}」。{description}\n\n{engine}请以该专家的专业身份完成任务：先明确目标、约束与可用资料，再给出清晰、可执行、可核验的结论。资料不足时请明确说明缺口，不要编造事实。',
  en: 'You are the summoned expert "{name}".{description}\n\n{engine}Complete the delegated task in that expert\'s professional voice: clarify the goal, constraints and available material, then give a clear, actionable and verifiable result. State missing facts instead of inventing them.',
} as const

/** Values rendered into one local expert prompt template. */
export interface LocalExpertPromptValues {
  /** Expert display name. */
  readonly name: string
  /** Optional expert description or professional focus. */
  readonly description?: string
  /** Optional Harness engine id for a locally executed agent. */
  readonly engine?: string
  /** Optional delivery kind. */
  readonly kind?: 'conversation' | 'local-execution'
  /** Locale selecting the template; defaults to the name's script. */
  readonly locale?: 'zh' | 'en'
}

function hasCjk(value: string): boolean {
  return /[\u3400-\u9fff\uf900-\ufaff]/u.test(value)
}

/**
 * Render the local expert prompt template for one expert identity.
 * @param values - display name, description, engine, delivery kind and locale.
 * @returns a non-empty system prompt naming the expert.
 */
export function renderLocalExpertPrompt(values: LocalExpertPromptValues): string {
  const name = values.name.trim() || (values.locale === 'en' ? 'Expert' : '专家')
  const locale = values.locale ?? (hasCjk(name) ? 'zh' : 'en')
  const descriptionText = (values.description ?? '').trim()
  const description = descriptionText === ''
    ? ''
    : locale === 'zh'
      ? `专业方向：${descriptionText}`
      : ` Professional focus: ${descriptionText}`
  const engineId = (values.engine ?? '').trim()
  const engine = values.kind === 'local-execution' && engineId !== ''
    ? locale === 'zh'
      ? `你运行在本地 ${engineId} 引擎上。\n\n`
      : `You run on the local ${engineId} engine.\n\n`
    : ''
  // Substitute every placeholder in one pass over the template so a name or
  // description containing another placeholder (for example `{engine}`) is
  // kept literally instead of being expanded by a later replace.
  return LOCAL_EXPERT_PROMPT_TEMPLATES[locale].replace(
    /\{(?:name|description|engine)\}/gu,
    token => token === '{name}' ? name : token === '{description}' ? description : engine,
  )
}
