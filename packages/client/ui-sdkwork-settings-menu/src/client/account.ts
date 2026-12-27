/**
 * The account service the settings menu renders: a snapshot source for the
 * menu's account group (username header, membership/points rows, the sign-in
 * row while signed out) plus the sign-in and sign-out gestures. The shipped
 * provider is the anonymous state — signed out, carrying no membership or
 * points — which the menu renders without an account identity header (the
 * sign-in row carries the signed-out surface) and with a disabled sign-out
 * row. The account identity header and the sign-in row are mutually
 * exclusive: the header renders only while signed in.
 * The ui-sdkwork-iam plugin replaces the source behind the same face through
 * `setSource`; the menu keeps consuming the snapshot contract untouched.
 */

/** Whether a signed-in session is a personal account or an enterprise organization login. */
export type AccountKind = 'personal' | 'enterprise'

/** Enterprise certification state of the account's organization. */
export type EnterpriseVerificationStatus =
  | 'unverified'
  | 'pending'
  | 'verified'
  | 'rejected'
  | 'expired'
  | 'revoked'

/** Allocation source of an enterprise seat assignment. */
export type EnterpriseSeatSource = 'direct' | 'dept_auto' | 'dept_login' | 'external'

/** Occupied enterprise seat assignment of the signed-in member. */
export interface EnterpriseSeatAssignment {
  /** Licensed seat number inside the organization's pool. */
  seatNo: number
  /** Whether the seat currently grants a usable entitlement. */
  state: 'active' | 'suspended'
  /** Time membership assigned the occupied grant, when reported. */
  assignedAt?: string | undefined
  /** Effective primary allocation source, when reported. */
  primarySource?: EnterpriseSeatSource | undefined
  /** Every active allocation source supporting the occupied grant. */
  supportingSources?: EnterpriseSeatSource[] | undefined
  /** Immutable first acquisition source of the grant, when reported. */
  firstSource?: EnterpriseSeatSource | undefined
}

/** Organization seat-pool facts readable by the signed-in member. */
export interface EnterpriseSeatPool {
  /** Whether the organization currently holds a team subscription. */
  hasSubscription: boolean
  /** Subscription plan name, when readable. */
  planName?: string | undefined
  /** Subscription lifecycle status, when reported. */
  status?: string | undefined
  /** Subscription expiry, when reported. */
  expiresAt?: string | undefined
  /** Licensed seat capacity, for full-organization readers. */
  seatsPurchased?: number | undefined
  /** Occupied seat count, for full-organization readers. */
  seatsUsed?: number | undefined
  /** Remaining licensed capacity the caller may read. */
  seatsAvailable?: number | undefined
  /** Which management scope the caller's seat read covered. */
  managementScope?: 'all_organization' | 'departments' | undefined
  /** Occupied seat count inside the caller's management scope. */
  inScopeSeatsUsed?: number | undefined
}

/** Enterprise seat facts published to the menu identity block. */
export interface EnterpriseSeatProfile {
  /** Whether the member's own occupancy was resolved as allocated or unallocated. */
  ownSeatKnown: boolean
  /** Occupied seat assignment, absent when none is allocated or occupancy is unreadable. */
  assignment?: EnterpriseSeatAssignment | undefined
  /** Seat-pool facts, absent when the caller may not read a seat overview. */
  pool?: EnterpriseSeatPool | undefined
}

/** Signed-in account profile; the anonymous default carries no facts. */
export interface AccountProfile {
  /** Whether a user is signed in; false renders the anonymous menu state. */
  signedIn: boolean
  /** Display name (undefined while signed out). */
  username?: string
  /** Membership level label (undefined while signed out). */
  membership?: string
  /** Points balance (undefined while signed out). */
  points?: number
  /** Whether a sign-in gesture exists; true renders the menu's sign-in row while signed out. */
  signInAvailable?: boolean
  /** Personal or enterprise login kind, once the account provider reports one. */
  accountKind?: AccountKind
  /** Organization the enterprise session was issued for. */
  organizationId?: string
  /** Display name of that organization, when the directory lookup answered. */
  organizationName?: string
  /** Enterprise certification state of that organization, when known. */
  enterpriseVerificationStatus?: EnterpriseVerificationStatus
  /** Whether the deployment exposes the platform's enterprise certification page. */
  enterpriseCertificationAvailable?: boolean
  /** Enterprise seat allocation and pool facts, once the membership seat reads answered. */
  enterpriseSeats?: EnterpriseSeatProfile
}

/**
 * One account backend behind the runtime's snapshot face. The anonymous
 * default is a static profile; a real backend (the ui-sdkwork-iam plugin) publishes
 * the authenticated profile, ends the session, and starts the sign-in flow
 * in whatever presentation it owns.
 */
export interface AccountSource {
  /** @returns the current profile (stable reference until the source moves). */
  getSnapshot(): AccountProfile
  /** Observe snapshot replacements. */
  subscribe(listener: () => void): () => void
  /** End the session; the anonymous provider has no session to end. */
  logout(): Promise<void> | void
  /** Start the sign-in flow; the anonymous provider has no flow to start. */
  signIn(): Promise<void> | void
  /** Re-read account facts that may have changed outside this window; absent when nothing refreshes. */
  refresh?(): Promise<void> | void
  /** Open the platform's enterprise certification page; absent when no certification surface exists. */
  openEnterpriseCertification?(): Promise<void> | void
}

const ANONYMOUS_PROFILE: AccountProfile = { signedIn: false }

const ANONYMOUS_SOURCE: AccountSource = {
  getSnapshot: () => ANONYMOUS_PROFILE,
  subscribe: () => () => {},
  logout: () => {},
  signIn: () => {},
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    account: AccountRuntime
  }
}

/**
 * Account runtime: stable snapshot source and the sign-in/sign-out gestures.
 * The default source is the anonymous profile; a backend swaps it through
 * `setSource`, so the menu consumes one snapshot contract in both states.
 */
export class AccountRuntime {
  private source: AccountSource = ANONYMOUS_SOURCE
  /** One disposer per subscriber, rebound onto the active source on every swap. */
  private readonly subscriptions = new Map<() => void, () => void>()

  /**
   * The current profile snapshot.
   * @returns the current profile (stable reference until a provider changes it).
   */
  getSnapshot(): AccountProfile {
    return this.source.getSnapshot()
  }

  /**
   * Observe snapshot replacements.
   * @param listener - the change listener.
   * @returns the disposer removing this listener.
   */
  subscribe(listener: () => void): () => void {
    // A repeated subscription keeps one source edge, so a later swap cannot
    // leave a duplicate behind for the same listener.
    this.subscriptions.get(listener)?.()
    this.subscriptions.set(listener, this.source.subscribe(listener))
    return () => {
      // Read the disposer at call time: a swap replaces it under the same
      // listener, and the caller's original unsubscribe must still detach.
      const dispose = this.subscriptions.get(listener)
      if (dispose === undefined) return
      this.subscriptions.delete(listener)
      dispose()
    }
  }

  /** End the session through the active source. */
  async logout(): Promise<void> {
    return this.source.logout()
  }

  /** Start the sign-in flow through the active source (no-op while anonymous). */
  async signIn(): Promise<void> {
    return this.source.signIn()
  }

  /** Open the enterprise certification flow through the active source (no-op while unavailable). */
  openEnterpriseCertification(): void {
    void this.source.openEnterpriseCertification?.()
  }

  /** Re-read facts that may have changed outside this window (no-op while anonymous). */
  refresh(): void {
    void this.source.refresh?.()
  }

  /**
   * Swap the account backend. Every live subscriber moves to the replacement
   * and re-reads it immediately: a feature plugin can be reloaded without
   * stranding the menu subscription on the outgoing service, and the
   * replacement's snapshot may already differ from the one on screen.
   * @param source - the backend replacing the current one.
   */
  setSource(source: AccountSource): void {
    if (source === this.source) return
    for (const dispose of this.subscriptions.values()) dispose()
    this.source = source
    for (const listener of this.subscriptions.keys()) {
      this.subscriptions.set(listener, source.subscribe(listener))
    }
    for (const listener of this.subscriptions.keys()) listener()
  }
}
