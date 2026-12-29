/**
 * Declaration facade for `@sdkwork/iam-app-sdk` — the generated client
 * surface the ui-sdkwork-iam runtime adapter consumes. The EMIT project resolves
 * this facade instead of the generated source; the TESTS project checks the
 * adapter against the real generated client. Keep the two in step.
 */

/** Loose operation command (most auth endpoints take one). */
export type AppbaseOperationCommand = Record<string, unknown>

/** Credential command for session create endpoints. */
export interface AppbaseSessionCreateCommand {
  email?: string
  username?: string
  phone?: string
  password?: string
  [key: string]: unknown
}

/** Client configuration. */
export interface SdkworkAppConfig {
  baseUrl: string
  authToken?: string
  accessToken?: string
  tenantId?: string
  organizationId?: string
  platform?: string
  tokenManager?: import('./sdk-common').AuthTokenManager
  timeout?: number
  authMode?: 'apikey' | 'dual-token'
  headers?: Record<string, string>
}

/** One selectable persona role. */
export interface IamPersonaRole {
  code: string
  iamRoleCode?: string | null
  sortOrder: number
  labels: Record<string, string>
  descriptions: Record<string, string>
}

/** One selectable interest direction. */
export interface IamPersonaInterest {
  code: string
  sortOrder: number
  labels: Record<string, string>
}

/** The account persona taxonomy. */
export interface IamPersonaCatalog {
  version: string
  roles: IamPersonaRole[]
  interests: IamPersonaInterest[]
}

/** The caller's stored persona. */
export interface IamUserPersona {
  role: string | null
  interests: string[]
  promptDismissed: boolean
  hasSelection: boolean
  catalogVersion: string | null
  updatedAt: string | null
}

/** Full-replace payload of `PUT /iam/users/current/persona`. */
export interface IamUserPersonaUpdateCommand {
  role?: string | null
  interests?: string[]
  promptDismissed?: boolean
}

/** Request options accepted by generated operations. */
export interface SdkworkAppOperationRequestOptions {
  signal?: AbortSignal
  timeout?: number
}

/** Page envelope returned by generated list operations. */
export interface SdkworkAppPage<TItem> {
  items: TItem[]
  pageInfo?: Record<string, unknown>
}

/** Raw transport request the desktop login binds for its at-most-once legs. */
export interface SdkworkAppRequestOptions {
  method?: string
  contentType?: string
  skipAuth?: boolean
  sdkworkUnwrapKind?: 'item' | 'page' | 'command' | 'data' | 'void'
  retry?: { maxRetries: number }
  body?: unknown
}

/** The generated app client face (methods the runtime adapter uses). */
export interface SdkworkAppClient {
  setAuthToken(token: string): this
  setAccessToken(token: string): this
  setTokenManager(manager: import('./sdk-common').AuthTokenManager): this
  /**
   * Raw generated transport. The desktop browser login needs it for the two
   * anonymous legs that bypass the generated operation wrappers: the
   * at-most-once redeem (its retries must be disabled) and the diagnostics
   * probe of the authorization bootstrap.
   */
  http: {
    request<T>(path: string, options?: SdkworkAppRequestOptions): Promise<T>
  }
  auth: {
    passwordResetRequests: { create(body: AppbaseOperationCommand): Promise<Record<string, unknown>> }
    passwordResets: { create(body: AppbaseOperationCommand): Promise<Record<string, unknown>> }
    registrations: { create(body: AppbaseOperationCommand): Promise<Record<string, unknown>> }
    sessions: {
      create(body: AppbaseSessionCreateCommand): Promise<Record<string, unknown>>
      refresh(body: AppbaseOperationCommand): Promise<{ accepted: true; resourceId?: string; status?: string } & Record<string, unknown>>
      current: {
        delete(): Promise<void>
        retrieve(): Promise<Record<string, unknown>>
        update(body?: AppbaseOperationCommand): Promise<Record<string, unknown>>
      }
      loginContextSelection: { create(body: AppbaseOperationCommand): Promise<Record<string, unknown>> }
      organizationSelection: { create(body: AppbaseOperationCommand): Promise<Record<string, unknown>> }
    }
  }
  iam: {
    users: {
      current: {
        retrieve(): Promise<Record<string, unknown>>
        persona: {
          retrieve(): Promise<IamUserPersona>
          update(body: IamUserPersonaUpdateCommand): Promise<IamUserPersona>
          delete(): Promise<void>
        }
      }
    }
    personaCatalog: {
      retrieve(): Promise<IamPersonaCatalog>
    }
    organizations: {
      list(
        params?: { page?: number; pageSize?: number; cursor?: string; sort?: string; q?: string },
        requestOptions?: SdkworkAppOperationRequestOptions,
      ): Promise<SdkworkAppPage<Record<string, unknown>>>
      tree: {
        retrieve(requestOptions?: SdkworkAppOperationRequestOptions): Promise<Record<string, unknown>>
      }
      enterpriseCertification: {
        retrieve(organizationId: string, requestOptions?: SdkworkAppOperationRequestOptions): Promise<Record<string, unknown>>
      }
    }
  }
  oauth: {
    authorizationUrls: { create(body: AppbaseOperationCommand): Promise<Record<string, unknown>> }
    authorizations: {
      completions: {
        create(authorizationStateId: string, body?: AppbaseOperationCommand): Promise<Record<string, unknown>>
      }
    }
    deviceAuthorizations: {
      create(body?: AppbaseOperationCommand): Promise<Record<string, unknown>>
      passwordCompletions: {
        create(deviceAuthorizationId: string, body: AppbaseOperationCommand): Promise<Record<string, unknown>>
      }
      retrieve(deviceAuthorizationId: string): Promise<Record<string, unknown>>
      scans: {
        create(deviceAuthorizationId: string, body?: AppbaseOperationCommand): Promise<Record<string, unknown>>
      }
      sessionCompletions: {
        create(deviceAuthorizationId: string, body?: AppbaseOperationCommand): Promise<Record<string, unknown>>
      }
      sessionExchanges: {
        create(deviceAuthorizationId: string, body: AppbaseOperationCommand): Promise<Record<string, unknown>>
      }
    }
    providers: { list(params?: AppbaseOperationCommand): Promise<Record<string, unknown>> }
    scanLoginModes: { list(params?: AppbaseOperationCommand): Promise<Record<string, unknown>> }
    sessionExchanges: { create(body: AppbaseOperationCommand): Promise<Record<string, unknown>> }
    sessions: { create(body: AppbaseSessionCreateCommand): Promise<Record<string, unknown>> }
  }
  system: {
    iam: {
      runtime: { retrieve(): Promise<Record<string, unknown>> }
      verificationPolicy: { retrieve(): Promise<Record<string, unknown>> }
    }
  }
}

export function createClient(config: SdkworkAppConfig): SdkworkAppClient

/** Absolute app-api path for one generated operation path. */
export function appApiPath(path: string): string
