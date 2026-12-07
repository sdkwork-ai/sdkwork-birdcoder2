/**
 * The cloud skill-publish contract: one archive in, one package out.
 *
 * The market's upload route is newer than the generated Skills SDK this build
 * links, so the shape is stated here rather than taken from a generated type —
 * the same arrangement the featured-shelves route already uses. Keeping it in
 * its own module means the page, the host adapter, and the dialog share one
 * statement of the contract instead of three structural guesses.
 */

/** One archive handed to the cloud market. */
export interface SkillUploadRequest {
  /** Original file name, the fallback name when the archive has no frontmatter name. */
  fileName: string
  /** The archive as base64, carried inside one bounded JSON body. */
  archive: string
  /** Override for the package name; omitted reads the archive's `SKILL.md`. */
  displayName?: string
  /** One-line summary; omitted reads the archive's `SKILL.md`. */
  summary?: string
  categories?: readonly string[]
  tags?: readonly string[]
}

/** What the cloud market answers for one published archive. */
export interface SkillUploadResult {
  /** The created package, as the catalog addresses it. */
  package: { id: string; packageKey: string; displayName: string }
  /** The package's first published artifact. */
  artifact: { id: string; versionLabel: string }
}

/**
 * A publish the gateway refused, carrying its coded reason.
 *
 * The dialog words `invalid-package` itself (the archive is still in the
 * reader's hands, so the fix is on their side) and shows every other code's
 * message verbatim, because only the Host knows what it rejected.
 */
export class SkillUploadError extends Error {
  constructor(
    /** Stable code from the gateway (`invalid-package`, `payload-too-large`, …). */
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'SkillUploadError'
  }
}
