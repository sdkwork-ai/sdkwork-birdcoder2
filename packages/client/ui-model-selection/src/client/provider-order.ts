/** Display names and selectable model metadata shared by chat and settings. */
import type { ModelProviderGroup } from '@deepseek-ai/dsh-api-settings-controller/types'

function priority(id: string): number {
  // FORK DIVERGENCE: BirdCoder is this fork's default model provider, so it
  // leads the picker before the account and official DeepSeek routes.
  if (id === 'birdcoder') return 0
  if (id === 'deepseek-account') return 1
  if (id === 'deepseek-official') return 2
  return 3
}

/**
 * Group models for a picker without dropping provider-advertised effort choices.
 * @param groups - Host catalog with each model's advertised reasoning levels.
 * @param accountName - Localized account label in the current UI language.
 * @returns Account and API-key models first, retaining other providers' order and each model's effort order.
 */
export function pickerGroups(groups: readonly ModelProviderGroup[], accountName: string): ModelProviderGroup[] {
  return groups.toSorted((a, b) => priority(a.id) - priority(b.id))
    .map(group => group.id === 'deepseek-account' ? { ...group, name: accountName } : group)
}

/**
 * Put BirdCoder, the account, and the official provider first, preserving every
 * other relative order. BirdCoder is this fork's default model provider, so it
 * leads the picker before the account and official DeepSeek routes.
 * @param groups - Provider groups in catalog order.
 * @returns a sorted copy; model order within each group is unchanged.
 */
export function orderModelProviders<T extends { readonly id: string }>(groups: readonly T[]): T[] {
  return groups.toSorted((left, right) => priority(left.id) - priority(right.id))
}
