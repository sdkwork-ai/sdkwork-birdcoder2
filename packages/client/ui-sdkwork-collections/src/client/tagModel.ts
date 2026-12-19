/**
 * Tag limits and normalization shared by the collections surfaces.
 *
 * These mirror the service boundary so a tag created in the picker lands in
 * the same group the API would store: trimmed, lower-cased, and de-duplicated
 * without changing first-seen order. The limits match the published App API.
 */

/** Largest number of tags one item may carry. */
export const MAX_TAGS_PER_ITEM = 20

/** Largest accepted tag token, in Unicode code points. */
export const MAX_TAG_LENGTH = 32

/**
 * Normalize one tag token for display and storage.
 * @param token - raw user input.
 * @returns the trimmed lower-case token.
 */
export function normalizeTagToken(token: string): string {
  return token.trim().toLowerCase()
}

/**
 * Number of Unicode code points in a tag token.
 * @param token - normalized or raw token.
 * @returns the character count the service applies.
 */
export function tagLength(token: string): number {
  return Array.from(token).length
}

/**
 * Normalize a complete tag set, dropping blanks and duplicates.
 * @param tokens - caller-supplied tags.
 * @returns normalized tags in first-seen order.
 */
export function normalizeTagTokens(tokens: readonly string[]): string[] {
  const normalized: string[] = []
  for (const raw of tokens) {
    const token = normalizeTagToken(raw)
    if (token !== '' && !normalized.includes(token)) normalized.push(token)
  }
  return normalized
}
