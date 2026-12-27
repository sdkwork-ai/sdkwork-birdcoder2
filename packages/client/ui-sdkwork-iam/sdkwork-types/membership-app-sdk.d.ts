/**
 * Declaration facade for the `@sdkwork/membership-app-sdk` subset the IAM
 * runtime consumes for enterprise seat reads. The emit project resolves this
 * facade instead of the generated source; the tests project checks it against
 * the real generated client.
 */

/** Client configuration accepted by the generated membership app client. */
export interface SdkworkAppConfig {
  baseUrl: string
  platform?: string
  tokenManager?: import('./sdk-common').AuthTokenManager
  authMode?: 'apikey' | 'dual-token'
  timeout?: number
}

/** Per-operation options accepted by generated membership operations. */
export interface SdkworkAppOperationRequestOptions {
  signal?: AbortSignal
  timeout?: number
}

/** Stable assignment source labels reported by membership. */
export type TeamSeatSource = 'direct' | 'dept_auto' | 'dept_login' | 'external'

/** One occupied organization seat assignment. */
export interface TeamSeatAssignment {
  assignmentId: string
  userId: string
  membershipId?: string
  seatNo: number
  assignedAt: string
  state?: 'active' | 'suspended'
  supportingSources?: TeamSeatSource[]
  supportingCount?: number
  primarySource?: TeamSeatSource | null
  firstSource?: TeamSeatSource | null
}

/** One member's seat history and current assignment. */
export interface TeamSeatDetail {
  userId: string
  firstSource: TeamSeatSource | null
  supportingSources: TeamSeatSource[]
  supportingCount: number
  primarySource: TeamSeatSource | null
  state: 'active' | 'suspended' | null
  currentAssignment: TeamSeatAssignment | null
}

/** Scoped organization seat overview. */
export interface TeamSeatOverview {
  organizationId: string
  hasSubscription: boolean
  managementScope: 'all_organization' | 'departments'
  inScopeSeatsUsed: number
  organizationSeatsAvailable: number
  hasOrganizationPolicy: boolean
  canManagePolicies: boolean
  canExport: boolean
  seatsPurchased: number
  seatsUsed: number
  utilization: number | null
  dataUpdatedAt: string | null
  subscriptionVersion: string
  subscriptionStatus: string | null
  subscriptionExpiresAt: string | null
  serviceAvailability: 'available' | 'byok' | 'unavailable' | 'unknown' | null
  serviceUnavailableReason: string | null
  allocationBlocked: boolean
  anomalyCode: 'seats_purchased_zero' | 'seats_over_capacity' | null
}

/** Organization team subscription overview. */
export interface TeamSubscriptionOverview {
  organizationId: string
  organizationBindingStatus?: 'bound' | 'unbound'
  hasSubscription: boolean
  subscriptionId?: string
  planId?: string
  planName?: string
  planRank?: string
  status?: string
  startsAt?: string
  expiresAt?: string
  seatsPurchased: number
  seatsUsed: number
  seatsAvailable: number
  seatPolicy: 'strict' | 'flex_overflow'
  autoAssignSeat: boolean
  utilization: number | null
  dataUpdatedAt: string | null
  subscriptionVersion: string
  subscriptionStatus: string | null
  subscriptionExpiresAt: string | null
  serviceAvailability: 'available' | 'byok' | 'unavailable' | 'unknown' | null
  serviceUnavailableReason: string | null
  allocationBlocked: boolean
  anomalyCode: 'seats_purchased_zero' | 'seats_over_capacity' | null
}

/** The generated membership app client face consumed by the IAM runtime. */
export interface SdkworkAppClient {
  memberships: {
    teamSeats: {
      retrieve(userId: string, requestOptions?: SdkworkAppOperationRequestOptions): Promise<TeamSeatDetail>
    }
    teamSeatOverview: {
      retrieve(requestOptions?: SdkworkAppOperationRequestOptions): Promise<TeamSeatOverview>
    }
    teamSubscription: {
      retrieve(requestOptions?: SdkworkAppOperationRequestOptions): Promise<TeamSubscriptionOverview>
    }
  }
}

export function createClient(config: SdkworkAppConfig): SdkworkAppClient
