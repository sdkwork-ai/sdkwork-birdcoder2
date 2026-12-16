/**
 * Client-safe skill event declarations.
 *
 * The runtime registry owns the event, while browser and Remote consumers need
 * only the signature to subscribe through the forwarded-event carrier.
 */

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * A skill provider, runtime contribution, or provider-backed catalog may
     * have changed. Consumers refetch the catalog for their own lookup options.
     * @mode emit
     */
    'skills/change'(): void
  }
}

export {}
