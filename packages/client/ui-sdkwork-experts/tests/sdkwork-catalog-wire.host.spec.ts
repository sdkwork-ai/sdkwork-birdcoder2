// The `sdkworkExperts/syncSdkworkCatalog` wire contract: the batch bounds are
// the wire's decision, and the row shapes are the Host overlay's.

import { describe, expect, it } from 'vitest'
import type { InvocationDescriptor } from '@deepseek-ai/dsh-typert-protocol'
import { AGENCY_AGENTS_DESCRIPTORS } from '../src/remote-contract.ts'

const SYNC = AGENCY_AGENTS_DESCRIPTORS.find(entry => entry.method === 'syncSdkworkCatalog') as
  InvocationDescriptor | undefined

/** The strict boundary schema the Gateway parses the catalog payload with (`codec.create()` is the alpha.2 path). */
function payloadSchema(): { parse(value: unknown): unknown } {
  const parameter = SYNC?.parameters[0]
  if (parameter === undefined || !('codec' in parameter)) throw new Error('the catalog sync exposes no payload codec')
  return (parameter.codec as unknown as { create(): { parse(value: unknown): unknown } }).create()
}

/** One descriptor parameter's strict boundary schema. */
function parameterSchema(method: string, parameterName: string): { parse(value: unknown): unknown } {
  const descriptor = AGENCY_AGENTS_DESCRIPTORS.find(entry => entry.method === method)
  const parameter = descriptor?.parameters.find(entry =>
    (entry as { name?: string }).name === parameterName)
  if (parameter === undefined || !('codec' in parameter)) {
    throw new Error(`${method} exposes no ${parameterName} codec`)
  }
  return (parameter.codec as unknown as { create(): { parse(value: unknown): unknown } }).create()
}

/** One team row exactly as the SDKWork Agents catalog authors it: four tags, a long description. */
const CATALOG_TEAM = {
  id: 'team-company-digital-transformation',
  name: '企业数字化转型评审团',
  description: '适合企业数字化改造的整体评审。结合现状诊断、目标流程、组织能力和投入产出，明确阶段目标、优先级与落地责任。'.repeat(2),
  tags: ['数字化', '流程改造', '组织能力', '投入产出'],
  goal: '评估数字化转型路径。',
  constraints: '仅进行分析评审。',
  deliveryRequirements: '阶段目标与责任清单',
  members: [
    { expertSlug: 'product-manager', duty: '需求价值', instructions: '按需求项说明范围与价值。' },
    { expertSlug: 'engineering-software-architect', duty: '技术约束', instructions: '说明集成与改造成本。' },
  ],
  examples: ['评估这套数字化转型方案。'],
  coordinatorMode: 'custom',
  coordinatorTemplateId: 'general',
  coordinatorTemplateVersion: 1,
  coordinatorPrompt: '统筹各角色意见，输出阶段目标与责任清单。',
}

/** One expert row in the catalog's shape. */
const CATALOG_EXPERT = {
  slug: 'product-manager',
  name: '产品经理',
  nameEn: 'Product Manager',
  description: '需求价值与优先级。',
  descriptionEn: 'Requirement value and priority.',
  emoji: '🧭',
  division: 'product',
  divisionZh: '产品',
  custom: false,
}

describe('the catalog sync wire contract', () => {
  it('carries catalog rows that break the DSH team bounds to the overlay', () => {
    // The catalog is authored upstream and drifts from the DSH team bounds on its
    // own schedule. Rejecting here discarded every expert and persona in the same
    // sync; the overlay keeps what the contracts accept and reports the counts.
    const parsed = payloadSchema().parse({ experts: [CATALOG_EXPERT], teams: [CATALOG_TEAM] })
    expect(parsed).toEqual({ experts: [CATALOG_EXPERT], teams: [CATALOG_TEAM] })
  })

  it('still rejects a row that is not an object', () => {
    expect(() => payloadSchema().parse({ experts: ['not-a-row'], teams: [] })).toThrow()
    expect(() => payloadSchema().parse({ experts: [], teams: [null] })).toThrow()
  })

  it('still rejects an unknown payload key', () => {
    expect(() => payloadSchema().parse({ experts: [], teams: [], extra: true })).toThrow()
  })

  it('still bounds the batch size', () => {
    expect(() => payloadSchema().parse({ experts: [], teams: Array.from({ length: 201 }, () => CATALOG_TEAM) })).toThrow()
    expect(() => payloadSchema().parse({ experts: Array.from({ length: 2001 }, () => CATALOG_EXPERT), teams: [] })).toThrow()
  })

  it('accepts a summon pin name within the Host 64-code-point limit including astral characters', () => {
    const expertsSchema = parameterSchema('setSummoned', 'experts')
    const accepted = '😀'.repeat(64)
    expect(expertsSchema.parse([{ slug: 'expert-long', name: accepted }]))
      .toEqual([{ slug: 'expert-long', name: accepted }])
    expect(() => expertsSchema.parse([{ slug: 'expert-long', name: '😀'.repeat(65) }])).toThrow()
  })

  it('validates local expert package version activation payloads strictly', () => {
    const activationSchema = parameterSchema('activateLocalExpertPackage', 'activation')
    const activation = {
      agentId: 'agent.expert.local-reviewer',
      slug: 'local-reviewer',
      version: '1.2.0-beta.1',
    }
    expect(activationSchema.parse(activation)).toEqual(activation)
    expect(() => activationSchema.parse({ ...activation, version: '../1.2.0' })).toThrow()
    expect(() => activationSchema.parse({ ...activation, extra: true })).toThrow()
  })
})
