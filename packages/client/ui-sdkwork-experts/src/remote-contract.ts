import { teamInputSchema, teamSnapshotSchema } from './team-contract.js'
import type { InvocationDescriptor, InvocationParameterDescriptor, TypertCodec } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { CUSTOM_EXPERT_SLUG, catalogSnapshotSchema, customExpertInputSchema, expertEditSchema } from './expert-contract.js'
import { storedProposalSchema, latestProposalSchema } from './creation-tools.js'

const enabledArraySchema = z.array(z.string())
const enabledStateSchema = z.object({
  enabled: enabledArraySchema,
  revision: z.number().int().min(0),
})
const expertPromptSchema = z.object({
  prompt: z.string(),
})

type BoundarySchema = { parse(value: unknown): unknown }

/**
 * alpha.1 及更早宿主读 `codec.schema.parse`；alpha.2 只接受 `codec.create()`。
 * 两套字段一起带上，才能在同一 peer 范围内挂载 Remote。
 */
function strictCodec(typeSymbol: string, schema: BoundarySchema): TypertCodec {
  return { mode: 'strict', typeSymbol, create: () => schema, schema } as TypertCodec
}

function jsonParameter(name: string, typeSymbol: string, schema: BoundarySchema, acceptsUndefined?: true): InvocationParameterDescriptor {
  return {
    name,
    wire: name,
    source: 'json',
    codec: strictCodec(typeSymbol, schema),
    ...(acceptsUndefined ? { acceptsUndefined: true } : {}),
  }
}

/** 新接口仍沿用宿主 Typert 严格参数校验与既有鉴权入口。 */
function catalogMethod(method: string, parameters: InvocationDescriptor['parameters']): InvocationDescriptor {
  return {
    id: `@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/${method}`,
    service: 'sdkworkExperts', namespace: 'sdkworkExperts', method,
    invocation: { kind: 'direct' }, parameters,
    result: strictCodec('AgencyAgentsCatalog', catalogSnapshotSchema),
  }
}
const sdkworkCatalogPayloadSchema = z.object({
  // Row shapes are the overlay's decision, not the wire's: `ingestExperts` and
  // `ingestTeams` (`sdkwork-catalog-sync.ts`) validate each row against their
  // own row contracts, keep the rows the DSH contracts accept, and report what
  // they accepted. Re-checking the rows here as well
  // meant one catalog row with an over-long description or a fourth tag threw
  // away every expert and persona travelling in the same sync. The wire keeps
  // only what it can decide before dispatch: each row is an object and the
  // batch is bounded.
  experts: z.array(z.record(z.string(), z.unknown())).max(2000),
  teams: z.array(z.record(z.string(), z.unknown())).max(200),
}).strict()
const sdkworkCatalogSyncResultSchema = z.object({
  experts: z.number().int().min(0),
  teams: z.number().int().min(0),
})
const sdkworkPersonaPayloadSchema = z.object({
  locale: z.enum(['zh-CN', 'en-US']),
  personas: z.array(z.object({
    slug: z.string().min(1).max(128),
    text: z.string().min(1).max(65536),
  }).strict()).max(2000),
}).strict()
const sdkworkPersonaSyncResultSchema = z.object({
  count: z.number().int().min(0),
})
const summonedExpertSchema = z.object({
  // Experts omit kind for compatibility with pins written before teams could
  // be pinned; the Host resolves an omitted kind as an expert.
  kind: z.enum(['expert', 'team']).optional(),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,127}$/u),
  // Match the Host pin's code-point limit rather than UTF-16 code units so a
  // name with astral characters (emoji) is not rejected despite fitting the
  // Host's 64-code-point bound.
  name: z.string().trim().min(1).refine(value => Array.from(value).length <= 64, {
    message: 'expert pin name exceeds 64 characters',
  }),
  // Presentation only: the market card's avatar the composer chip draws.
  emoji: z.string().trim().max(64).optional(),
}).strict()
const summonBindingSnapshotSchema = z.object({
  sessionId: z.string(),
  experts: z.array(summonedExpertSchema).max(8),
})
const localExpertPackageDescriptorSchema = z.object({
  agentId: z.string().trim().min(1).max(192),
  slug: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/u),
  engine: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,95}$/u),
  version: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/u),
  entrypoint: z.string().trim().min(1).max(512),
  fileName: z.string().trim().min(1).max(255),
  archiveUrl: z.string().min(1).max(2048).regex(/^https?:\/\//u),
  checksum: z.string().regex(/^[a-f0-9]{64}$/iu).optional(),
  sizeBytes: z.number().int().min(1).max(512 * 1024 * 1024).optional(),
}).strict()
const localExpertInstalledVersionSchema = z.object({
  version: z.string().min(1),
  engine: z.string().min(1),
  entrypoint: z.string().min(1),
  installedAt: z.string().min(1),
  checksum: z.string().optional(),
  files: z.number().int().min(0),
  bytes: z.number().int().min(0),
})
const localExpertPackageActivationSchema = z.object({
  agentId: z.string().trim().min(1).max(192),
  slug: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/u),
  version: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/u),
}).strict()
const localExpertPackageStateSchema = z.object({
  agentId: z.string().min(1),
  slug: z.string().min(1),
  engine: z.string().min(1),
  activeVersion: z.string().nullable(),
  lastSyncedVersion: z.string().min(1).nullable().optional(),
  versions: z.array(localExpertInstalledVersionSchema).max(200),
})
const localExpertPackageListSchema = z.object({
  packages: z.array(localExpertPackageStateSchema).max(500),
})
const localExpertPackageInstallResultSchema = z.object({
  package: localExpertPackageStateSchema,
  installedVersion: z.string().min(1),
  reused: z.boolean(),
})
const revisionParameter = jsonParameter('expectedRevision', 'number', z.number().int().min(0))
const customSlugParameter = jsonParameter('slug', 'string', z.string().regex(CUSTOM_EXPERT_SLUG))

/** Host 与 Client 共用的专家启用状态 Remote 严格契约。 */
export const AGENCY_AGENTS_DESCRIPTORS = [
  ...[
    { method: 'getTeams', parameters: [] },
    { method: 'saveTeam', parameters: [jsonParameter('team', 'ExpertTeamInput', teamInputSchema), jsonParameter('enabled', 'boolean', z.boolean()), revisionParameter] },
    { method: 'setTeamEnabled', parameters: [jsonParameter('id', 'string', z.string().min(1).max(128)), jsonParameter('enabled', 'boolean', z.boolean()), revisionParameter] },
    { method: 'deleteTeam', parameters: [jsonParameter('id', 'string', z.string().min(1).max(128)), revisionParameter] },
  ].map(({ method, parameters }): InvocationDescriptor => ({
    id: `@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/${method}`, service: 'sdkworkExperts', namespace: 'sdkworkExperts', method,
    invocation: { kind: 'direct' }, parameters, result: strictCodec('AgencyTeamsSnapshot', teamSnapshotSchema),
  })),
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/syncSdkworkCatalog',
    service: 'sdkworkExperts', namespace: 'sdkworkExperts', method: 'syncSdkworkCatalog',
    invocation: { kind: 'direct' },
    parameters: [jsonParameter('payload', 'SdkworkCatalogPayload', sdkworkCatalogPayloadSchema)],
    result: strictCodec('SdkworkCatalogSyncResult', sdkworkCatalogSyncResultSchema),
  },
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/syncSdkworkPersonas',
    service: 'sdkworkExperts', namespace: 'sdkworkExperts', method: 'syncSdkworkPersonas',
    invocation: { kind: 'direct' },
    parameters: [jsonParameter('payload', 'SdkworkPersonaPayload', sdkworkPersonaPayloadSchema)],
    result: strictCodec('SdkworkPersonaSyncResult', sdkworkPersonaSyncResultSchema),
  },  catalogMethod('getCatalog', []),
  catalogMethod('saveCustomExpert', [
    jsonParameter('expert', 'CustomExpertInput', customExpertInputSchema),
    jsonParameter('enabled', 'boolean', z.boolean()),
    revisionParameter,
  ]),
  catalogMethod('deleteCustomExpert', [customSlugParameter, revisionParameter]),
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/getCustomExpert',
    service: 'sdkworkExperts', namespace: 'sdkworkExperts', method: 'getCustomExpert',
    invocation: { kind: 'direct' }, parameters: [customSlugParameter],
    result: strictCodec('CustomExpertInput', expertEditSchema),
  },
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/getEnabled',
    service: 'sdkworkExperts',
    namespace: 'sdkworkExperts',
    method: 'getEnabled',
    invocation: { kind: 'direct' },
    parameters: [],
    result: strictCodec('AgencyAgentsEnabledState', enabledStateSchema),
  },
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/setEnabled',
    service: 'sdkworkExperts',
    namespace: 'sdkworkExperts',
    method: 'setEnabled',
    invocation: { kind: 'direct' },
    parameters: [
      jsonParameter('enabled', 'string[]', enabledArraySchema),
      jsonParameter('expectedRevision', 'number', z.number().int().min(0)),
    ],
    result: strictCodec('AgencyAgentsEnabledState', enabledStateSchema),
  },
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/getPrompt',
    service: 'sdkworkExperts',
    namespace: 'sdkworkExperts',
    method: 'getPrompt',
    invocation: { kind: 'direct' },
    parameters: [
      jsonParameter('slug', 'string', z.string().min(1).max(128)),
      jsonParameter('division', 'string', z.string().min(1).max(64)),
    ],
    result: strictCodec('AgencyAgentsPrompt', expertPromptSchema),
  },
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/getPendingProposal',
    service: 'sdkworkExperts',
    namespace: 'sdkworkExperts',
    method: 'getPendingProposal',
    invocation: { kind: 'direct' },
    parameters: [jsonParameter('id', 'string', z.string().min(1).max(128))],
    result: strictCodec('PendingProposalResult', storedProposalSchema),
  },
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/getLatestProposal',
    service: 'sdkworkExperts',
    namespace: 'sdkworkExperts',
    method: 'getLatestProposal',
    invocation: { kind: 'direct' },
    parameters: [
      jsonParameter('afterTimestamp', 'number', z.number()),
      jsonParameter('sessionId', 'string?', z.string().optional(), true),
    ],
    result: strictCodec('LatestProposalResult', latestProposalSchema),
  },
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/setSummoned',
    service: 'sdkworkExperts',
    namespace: 'sdkworkExperts',
    method: 'setSummoned',
    invocation: { kind: 'direct' },
    parameters: [
      jsonParameter('sessionId', 'string', z.string().trim().min(1).max(128)),
      jsonParameter('experts', 'SummonedExpert[]', z.array(summonedExpertSchema).max(8)),
    ],
    result: strictCodec('SummonBindingSnapshot', summonBindingSnapshotSchema),
  },
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/getSummoned',
    service: 'sdkworkExperts',
    namespace: 'sdkworkExperts',
    method: 'getSummoned',
    invocation: { kind: 'direct' },
    parameters: [jsonParameter('sessionId', 'string', z.string().trim().min(1).max(128))],
    result: strictCodec('SummonBindingSnapshot', summonBindingSnapshotSchema),
  },
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/listLocalExpertPackages',
    service: 'sdkworkExperts',
    namespace: 'sdkworkExperts',
    method: 'listLocalExpertPackages',
    invocation: { kind: 'direct' },
    parameters: [],
    result: strictCodec('LocalExpertPackages', localExpertPackageListSchema),
  },
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/installLocalExpertPackage',
    service: 'sdkworkExperts',
    namespace: 'sdkworkExperts',
    method: 'installLocalExpertPackage',
    invocation: { kind: 'direct' },
    parameters: [jsonParameter('descriptor', 'LocalExpertPackageDescriptor', localExpertPackageDescriptorSchema)],
    result: strictCodec('LocalExpertPackageInstallResult', localExpertPackageInstallResultSchema),
  },
  {
    id: '@deepseek-ai/dsh-client-ui-sdkwork-experts#sdkworkExperts/activateLocalExpertPackage',
    service: 'sdkworkExperts',
    namespace: 'sdkworkExperts',
    method: 'activateLocalExpertPackage',
    invocation: { kind: 'direct' },
    parameters: [jsonParameter('activation', 'LocalExpertPackageActivation', localExpertPackageActivationSchema)],
    result: strictCodec('LocalExpertPackageState', localExpertPackageStateSchema),
  },
] as const satisfies readonly InvocationDescriptor[]
