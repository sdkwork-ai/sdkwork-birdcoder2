/**
 * The membership purchase entry other plugins open by service name.
 *
 * The frame-wide account balance notice and the Chat quota failure row used to
 * leave the app for a hosted billing page. The Token Plan mode is this
 * product's purchase surface, so those gestures ask for it here instead and the
 * purchase stays inside the window.
 *
 * What the page shows depends on the account: a signed-in account that already
 * holds an active membership does not need a second subscription, so it is
 * offered the points purchase dialog on top of the catalog; every other account
 * lands on the subscription catalog, which is the page's own content.
 *
 * The dialog request travels through this store rather than an argument,
 * because the membership read that decides it settles after the page is already
 * on screen. The page consumes the request, so closing the dialog or leaving
 * the mode can never reopen it on a later visit.
 */

/** In-app membership purchase surface exposed through the client context. */
export interface MembershipPurchaseService {
  /**
   * Show the membership purchase page. An account with an active membership is
   * also offered the points purchase dialog.
   */
  open(): void
}

/** One-shot "offer the points purchase dialog" request the page consumes. */
export interface PointsPurchaseRequest {
  /** @returns whether the page still owes the user the points purchase dialog. */
  getSnapshot(): boolean
  /** @param listener - called after every request change. @returns unsubscribes. */
  subscribe(listener: () => void): () => void
  /** Ask the page to show the points purchase dialog. */
  request(): void
  /** The page answered the request: the dialog is open, or it was dismissed. */
  clear(): void
}

/** What the purchase entry needs from the Token Plan plugin. */
export interface MembershipPurchaseOptions {
  /** Show the in-app membership page. */
  openPage(this: void): void
  /** @returns whether the signed-in account already holds an active membership. */
  readActiveMembership(this: void): Promise<boolean>
  /** Ask the page for its points purchase dialog. */
  requestPoints(this: void): void
}

/**
 * Create the request store the purchase entry writes and the page reads.
 * @returns the request store.
 */
export function createPointsPurchaseRequest(): PointsPurchaseRequest {
  let pending = false
  const listeners = new Set<() => void>()
  const publish = (next: boolean): void => {
    if (pending === next) return
    pending = next
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: () => pending,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    request() { publish(true) },
    clear() { publish(false) },
  }
}

/**
 * Create the cross-plugin purchase entry. The page opens on the gesture itself,
 * and the membership read only decides whether the points dialog follows: a
 * failed or signed-out read leaves the catalog as the page's content, and a
 * member never pays for a second subscription to repair a spent balance.
 * @param options - page navigation, the membership read, and the points request.
 * @returns the service other plugins reach through `ctx.membershipPurchase`.
 */
export function createMembershipPurchase(options: MembershipPurchaseOptions): MembershipPurchaseService {
  return {
    open() {
      options.openPage()
      void options.readActiveMembership().then(
        (active) => { if (active) options.requestPoints() },
        () => undefined,
      )
    },
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** In-app membership purchase surface (provided by this plugin while it is loaded). */
    membershipPurchase: MembershipPurchaseService
  }
}
