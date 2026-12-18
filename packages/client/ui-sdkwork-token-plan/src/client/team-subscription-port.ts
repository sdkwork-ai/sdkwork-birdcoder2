/**
 * BirdCoder implementation of the shared organization (team) subscription port.
 *
 * The seat surface, the policy form, and the checkout hand-off live in
 * `@sdkwork/membership-pc-subscription`; this adapter is the only place that
 * resolves the generated membership and IAM app clients and the order-owned
 * membership checkout, so the desktop plugin never assembles a URL, a header,
 * or a problem body by hand.
 *
 * Ownership split: membership publishes the team subscription overview and the
 * seat assignment rows; the organization roster, the caller's role, and the
 * organization name are IAM-owned; the order service owns the seat payment.
 */
import {
  createClient as createIamAppClient,
  type SdkworkAppClient as IamAppClient,
} from '@sdkwork/iam-app-sdk'
import {
  createClient as createMembershipAppClient,
  type SdkworkAppClient as MembershipAppClient,
} from '@sdkwork/membership-app-sdk'
import type { AuthTokenManager } from '@sdkwork/sdk-common'
import {
  normalizeSdkworkTeamError,
  parseOwnMemberships,
  SdkworkTeamSubscriptionError,
  readSdkworkTeamPackageNumericId,
  type SdkworkTeamCheckoutInput,
  type SdkworkTeamCheckoutPayment,
  type SdkworkTeamOwnMembership,
  type SdkworkTeamPackage,
  type SdkworkTeamPackageGroup,
  type SdkworkTeamRosterPage,
  type SdkworkTeamRosterQuery,
  type SdkworkTeamSeatAssignment,
  type SdkworkTeamSeatAssignmentResult,
  type SdkworkTeamSeatPolicyInput,
  type SdkworkTeamSeatReconciliationResult,
  type SdkworkTeamSubscriptionOverview,
  type SdkworkTeamSubscriptionPort,
} from '@sdkwork/membership-pc-subscription/catalog'
import type { SdkworkMembershipCheckoutService } from '@sdkwork/order-service'

/** Cart page sizes; IAM caps an organization roster page at 200 rows. */
const TEAM_PACKAGE_PAGE_SIZE = 200
const TEAM_PACKAGE_MAX_PAGES = 5
const TEAM_ROSTER_PAGE_SIZE = 200
const TEAM_SEAT_PAGE_SIZE = 100
const TEAM_SEAT_MAX_PAGES = 20

/** Inputs the Token Plan service already owns for the active deployment. */
export interface TokenPlanTeamSubscriptionPortInput {
  /** Gateway origin without the app-API suffix. */
  baseUrl: string
  /** Shared browser token manager carrying the merged IAM credentials. */
  tokenManager: AuthTokenManager
  /** Order-owned membership checkout the personal catalog already uses. */
  checkout: Pick<SdkworkMembershipCheckoutService, 'createCheckout' | 'getCheckoutStatus'>
  /**
   * Re-publishes the host's IAM credentials after an organization switch.
   *
   * The organization selection issues a new session; the host mirrors it into
   * the shared token manager so the next membership read carries the new
   * organization claim.
   */
  refreshSession?: () => Promise<void> | void
  /**
   * Opens the host's enterprise certification flow.
   *
   * The purchase step calls this when the buyer owns no organization to bill.
   * The host returns the buyer to the plan cards after certification.
   */
  startEnterpriseCertification?: () => void
  /**
   * Whether the signed-in session carries an organization scope.
   *
   * Team endpoints resolve the organization from the verified credential, so a
   * personal-scope session cannot read them: the platform answers `403`. The
   * host knows the answer from the IAM profile projection, so the port asks
   * instead of provoking the rejection, and reports the organization-less state
   * the surface already understands.
   */
  hasOrganizationScope?: () => boolean
}

/** Reads the `totalItems` page counter, falling back to the page length. */
function readTotalItems(
  pageInfo: { totalItems?: string } | undefined,
  fallback: number,
): number {
  const parsed = Number.parseInt(pageInfo?.totalItems ?? '', 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

/**
 * Reduces the caller's memberships to the one billing scope the purchase may
 * use.
 *
 * The page never asks which organization pays: an account with one current or
 * primary organization buys for it directly, and an account with none gets the
 * enterprise certification flow. Keeping the list to one entry also keeps the
 * shared purchase step from rendering an organization picker.
 * @param memberships - the caller's own IAM organization memberships.
 * @returns at most one membership, in preference order.
 */
function billingMemberships(
  memberships: readonly SdkworkTeamOwnMembership[],
): readonly SdkworkTeamOwnMembership[] {
  if (memberships.length <= 1) return memberships
  const primary = memberships.find(membership => membership.isPrimary)
  if (primary !== undefined) return [primary]
  const manager = memberships.find(
    membership => membership.role === 'owner' || membership.role === 'admin',
  )
  return [manager ?? memberships[0]]
}

/** Reads an organization name from one IAM organization row. */
function readOrganizationName(
  record: Record<string, unknown>,
  organizationId: string,
): string | undefined {
  const id = record.id ?? record.organizationId
  if (id !== organizationId) return undefined
  const name = [record.name, record.displayName]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
  return name?.trim()
}

/** Depth-bounded organization-name search over the IAM organization tree. */
function searchOrganizationName(
  value: unknown,
  organizationId: string,
  depth: number,
): string | undefined {
  if (depth > 6 || value === null || typeof value !== 'object') return undefined
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = searchOrganizationName(entry, organizationId, depth + 1)
      if (found) return found
    }
    return undefined
  }
  const record = value as Record<string, unknown>
  const direct = readOrganizationName(record, organizationId)
  if (direct) return direct
  for (const entry of Object.values(record)) {
    const found = searchOrganizationName(entry, organizationId, depth + 1)
    if (found) return found
  }
  return undefined
}

/** Maps the order-owned checkout payment onto the shared team payment. */
function toTeamCheckoutPayment(
  payment: Awaited<ReturnType<SdkworkMembershipCheckoutService['createCheckout']>>,
): SdkworkTeamCheckoutPayment {
  return {
    status: payment.status,
    ...(payment.orderId ? { orderId: payment.orderId } : {}),
    ...(payment.qrCode ? { qrCode: payment.qrCode } : {}),
    ...(payment.cashierUrl ? { cashierUrl: payment.cashierUrl } : {}),
    ...(payment.amountCny === null ? {} : { amountCny: payment.amountCny }),
    expiresAt: payment.expiresAt,
  }
}

/**
 * Builds the team subscription port over the active deployment's clients.
 *
 * @param input - gateway origin, shared token manager, and the order checkout.
 * @returns the port the shared team surface reads through.
 */
export function createTokenPlanTeamSubscriptionPort(
  input: TokenPlanTeamSubscriptionPortInput,
): SdkworkTeamSubscriptionPort {
  let membershipClient: MembershipAppClient | undefined
  let iamClient: IamAppClient | undefined
  /**
   * Set once the platform answers `organization_scope_required`.
   *
   * The session's own profile can disagree with the credential it carries (a
   * personal-scope login token while the account belongs to an organization),
   * so the server's rejection — not a client-side guess — is the authority.
   * After the first rejection the port stops asking: organization-scoped reads
   * are answered from the organization-less state, and the page no longer
   * repeats a request the credential cannot satisfy.
   */
  let organizationScopeMissing = false

  /** Whether the caller's session can read organization-scoped team facts. */
  function organizationScope(): boolean {
    if (organizationScopeMissing) return false
    return input.hasOrganizationScope?.() !== false
  }

  function memberships(): MembershipAppClient['memberships'] {
    if (membershipClient === undefined) {
      membershipClient = createMembershipAppClient({
        authMode: 'dual-token',
        baseUrl: input.baseUrl,
        platform: 'pc',
        tokenManager: input.tokenManager,
      })
    }
    return membershipClient.memberships
  }

  function iam(): IamAppClient['iam'] {
    if (iamClient === undefined) {
      iamClient = createIamAppClient({
        authMode: 'dual-token',
        baseUrl: input.baseUrl,
        platform: 'pc',
        tokenManager: input.tokenManager,
      })
    }
    return iamClient.iam
  }

  return {
    async getOverview(): Promise<SdkworkTeamSubscriptionOverview> {
      if (!organizationScope()) {
        // No organization scope: there is no organization-held subscription to
        // read, and reading one would only earn a 403. Report the normal
        // organization-less state so the catalog offers its plans and the order
        // carries the billing scope decision.
        return {
          autoAssignSeat: false,
          hasSubscription: false,
          organizationId: '',
          seatPolicy: 'strict',
          seatsAvailable: 0,
          seatsPurchased: 0,
          seatsUsed: 0,
        }
      }
      try {
        return await memberships().teamSubscription.retrieve()
      } catch (error) {
        const normalized = normalizeSdkworkTeamError(error)
        if (normalized.reason === 'organization_scope_required') {
          organizationScopeMissing = true
          return {
            autoAssignSeat: false,
            hasSubscription: false,
            organizationId: '',
            seatPolicy: 'strict',
            seatsAvailable: 0,
            seatsPurchased: 0,
            seatsUsed: 0,
          }
        }
        throw normalized
      }
    },

    async listSeatAssignments(seatLimit: number): Promise<readonly SdkworkTeamSeatAssignment[]> {
      if (!organizationScope()) return []
      try {
        const api = memberships()
        const cap = Math.max(1, Math.trunc(seatLimit))
        const collected: SdkworkTeamSeatAssignment[] = []
        for (let page = 1; page <= TEAM_SEAT_MAX_PAGES; page += 1) {
          const result = await api.teamSeats.list({ page, pageSize: TEAM_SEAT_PAGE_SIZE })
          collected.push(...result.items)
          if (result.pageInfo.hasMore !== true || collected.length >= cap) break
        }
        return collected.slice(0, cap)
      } catch (error) {
        const normalized = normalizeSdkworkTeamError(error)
        if (normalized.reason === 'organization_scope_required') {
          organizationScopeMissing = true
          return []
        }
        throw normalized
      }
    },

    async listRosterPage(query: SdkworkTeamRosterQuery): Promise<SdkworkTeamRosterPage> {
      try {
        const result = await iam().organizations.members.list(query.organizationId, {
          page: query.page,
          pageSize: query.pageSize,
          ...(query.q?.trim() ? { q: query.q.trim() } : {}),
        })
        return {
          hasMore: result.pageInfo.hasMore === true,
          items: result.items,
          page: result.pageInfo.page ?? query.page,
          pageSize: result.pageInfo.pageSize ?? query.pageSize,
          total: readTotalItems(result.pageInfo, result.items.length),
        }
      } catch (error) {
        throw normalizeSdkworkTeamError(error)
      }
    },

    async listOwnMemberships(): Promise<readonly SdkworkTeamOwnMembership[]> {
      try {
        const result = await iam().organizationMemberships.list({
          pageSize: TEAM_ROSTER_PAGE_SIZE,
        })
        // The shared parser accepts loose wire records; the generated client
        // names the same fields through an interface without an index
        // signature, so project each row onto a plain record first.
        return billingMemberships(parseOwnMemberships(result.items.map(item => ({ ...item }))))
      } catch (error) {
        throw normalizeSdkworkTeamError(error)
      }
    },

    async listPackages(): Promise<readonly SdkworkTeamPackage[]> {
      try {
        const api = memberships()
        const packages: SdkworkTeamPackage[] = []
        for (let page = 1; page <= TEAM_PACKAGE_MAX_PAGES; page += 1) {
          const result = await api.packages.list({
            audience: 'team',
            category: 'token',
            page,
            pageSize: TEAM_PACKAGE_PAGE_SIZE,
          })
          packages.push(...result.items)
          if (!result.pageInfo.hasMore) break
        }
        return packages
      } catch (error) {
        throw normalizeSdkworkTeamError(error)
      }
    },

    async listPackageGroups(): Promise<readonly SdkworkTeamPackageGroup[]> {
      try {
        const api = memberships()
        const groups: SdkworkTeamPackageGroup[] = []
        for (let page = 1; page <= TEAM_PACKAGE_MAX_PAGES; page += 1) {
          const result = await api.packageGroups.list({
            audience: 'team',
            category: 'token',
            page,
            pageSize: TEAM_PACKAGE_PAGE_SIZE,
          })
          groups.push(...result.items)
          if (!result.pageInfo.hasMore) break
        }
        return groups
      } catch (error) {
        throw normalizeSdkworkTeamError(error)
      }
    },

    /**
     * Displays the organization name from the IAM directory when it is readable.
     *
     * Both IAM reads are permission-gated, so a failure here is not fatal: the
     * surface falls back to the organization id.
     */
    async loadOrganizationName(organizationId: string): Promise<string | undefined> {
      const directory = iam()
      try {
        const page = await directory.organizations.list({ pageSize: TEAM_ROSTER_PAGE_SIZE })
        for (const item of page.items) {
          const name = readOrganizationName(item, organizationId)
          if (name) return name
        }
      } catch {
        // Fall through to the tree read; the surface has a display fallback.
      }
      try {
        const tree = await directory.organizations.tree.retrieve()
        return searchOrganizationName(tree, organizationId, 0)
      } catch {
        return undefined
      }
    },

    async assignSeat(userId: string): Promise<SdkworkTeamSeatAssignmentResult> {
      try {
        return await memberships().teamSeats.create({ userId })
      } catch (error) {
        throw normalizeSdkworkTeamError(error)
      }
    },

    async revokeSeat(userId: string): Promise<void> {
      try {
        await memberships().teamSeats.delete(userId)
      } catch (error) {
        throw normalizeSdkworkTeamError(error)
      }
    },

    async updateSeatPolicy(
      policy: SdkworkTeamSeatPolicyInput,
    ): Promise<SdkworkTeamSubscriptionOverview> {
      // The update command accepts only `strict`. `flex_overflow` stays readable
      // on existing rows but may not be enabled again, so refuse it here rather
      // than send a request the membership service answers with
      // `invalid_seat_policy`.
      if (policy.seatPolicy !== 'strict') {
        throw new SdkworkTeamSubscriptionError(
          'unknown',
          `Team seat policy ${policy.seatPolicy} is read-only; only strict may be enabled`,
        )
      }
      try {
        return await memberships().teamSeats.policy.update({
          autoAssignSeat: policy.autoAssignSeat,
          seatPolicy: policy.seatPolicy,
        })
      } catch (error) {
        throw normalizeSdkworkTeamError(error)
      }
    },

    async reconcileSeats(): Promise<SdkworkTeamSeatReconciliationResult> {
      try {
        return await memberships().teamSeats.reconcile()
      } catch (error) {
        throw normalizeSdkworkTeamError(error)
      }
    },

    /**
     * Fills every free seat from the organization roster.
     *
     * This is the action `autoAssignSeat` promises: an over-bought subscription
     * hands its unused seats to active members who hold none. It stops exactly
     * at `seatsPurchased` and returns only the newly granted assignments, so an
     * idempotent call with no free seat answers an empty list.
     */
    async allocateSeats(): Promise<readonly SdkworkTeamSeatAssignmentResult[]> {
      try {
        const result = await memberships().teamSeats.allocate()
        return result.items
      } catch (error) {
        throw normalizeSdkworkTeamError(error)
      }
    },

    /**
     * Binds the caller's paid-but-unbound team subscription to an organization.
     *
     * Business rule: a team subscription can be bought before any organization
     * exists. The membership endpoint answers that unbound purchase
     * (`organizationBindingStatus: 'unbound'`, empty `organizationId`) and this
     * call consumes it after IAM authorizes the caller's `TEAM_SEAT_MANAGE`
     * capability in the target organization.
     */
    async bindOrganization(organizationId: string): Promise<SdkworkTeamSubscriptionOverview> {
      try {
        return await memberships().teamSubscription.bind({ organizationId })
      } catch (error) {
        throw normalizeSdkworkTeamError(error)
      }
    },

    /**
     * Starts the order-owned membership checkout for a team plan.
     *
     * `quantity` is the seat count of the requested action: the total seat
     * count for a first `purchase`, or the number of ADDITIONAL seats for
     * `add_seats`. A `purchase` needs no organization: the paid order is
     * fulfilled as an unbound team subscription and bound afterwards.
     */
    async startCheckout(teamCheckout: SdkworkTeamCheckoutInput): Promise<SdkworkTeamCheckoutPayment> {
      try {
        const payment = await input.checkout.createCheckout({
          action: teamCheckout.action,
          packageId: readSdkworkTeamPackageNumericId(teamCheckout.packageId),
          quantity: teamCheckout.seats,
          paymentMethod: 'WECHAT',
          paymentProduct: 'mobile_cashier_h5',
        })
        return toTeamCheckoutPayment(payment)
      } catch (error) {
        throw normalizeSdkworkTeamError(error)
      }
    },

    async getCheckoutStatus(orderId: string): Promise<SdkworkTeamCheckoutPayment> {
      try {
        return toTeamCheckoutPayment(await input.checkout.getCheckoutStatus(orderId))
      } catch (error) {
        throw normalizeSdkworkTeamError(error)
      }
    },

    /**
     * Acknowledges the organization the purchase will be billed to.
     *
     * The IAM organization is server-resolved from the verified credential
     * (`sdkwork-specs/API_SPEC.md` §10, `FRONTEND_SPEC.md` §6): a client never
     * chooses its own tenant or organization, and a signed-in session is already
     * scoped by the token it carries. Switching that scope is therefore not a
     * client decision, and the previous implementation's
     * `sessions.organizationSelection` call only worked while a sign-in
     * challenge was still open — for an ordinary signed-in session the platform
     * answers 400 and the buyer, who is already authenticated, was sent back to
     * a login button.
     *
     * The order call remains the check: an order placed by a session whose scope
     * cannot serve a team plan is rejected by the server, and that failure
     * reaches the buyer as the real reason instead of a login demand.
     * @param _organizationId - billing scope the surface preselected; the server
     * resolves the effective scope from the credential.
     */
    async switchOrganization(_organizationId: string): Promise<void> {
      // Re-publish the current credentials so the next request carries the
      // session's own scope; a token refresh may have rotated them meanwhile.
      await input.refreshSession?.()
    },

    ...(input.startEnterpriseCertification === undefined
      ? {}
      : { startEnterpriseCertification: input.startEnterpriseCertification }),
  }
}
