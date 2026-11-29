/** Fail fast when workspace-linked generated TypeScript SDKs use pre-1.0.11 generator output. */
import { readFileSync } from 'node:fs'
import { globSync } from 'node:fs'
import { relative, resolve } from 'node:path'

const STALE_OPTIONAL_REQUEST_PATTERN = /signal:\s*requestOptions\?\./
const STALE_BASE_REQUEST_PATTERN = /\{\s*method:\s*method as any,\s*body,\s*params,\s*headers,\s*contentType\s*\}/
const STALE_HTTP_OVERRIDE_PATTERN = /^\s*protected buildHeaders\(/m

const CLIENT_TEST_FACE = /\.(client|host)\.spec\.(?:ts|tsx)$/
const HOST_CLIENT_IMPORT_PATTERN = /from\s+['"]@deepseek-ai\/dsh-client-ui-[^'"]+\/client['"]/
const HOST_TMP_SCRIPT_PATTERN = /^scripts\/tmp-.*\.(?:ts|tsx)$/
// External-consumer fixtures deliberately import the `/client` subpath to type-check
// built package declarations. tsconfig.host.json excludes this directory, so these
// probes never enter the host aggregate the rule below protects.
const HOST_EXCLUDED_FIXTURE_PATTERN = /^scripts\/fixtures\/client-package-consumer\//

/**
 * Upstream-owned client tests that arrived without the fork's face-split
 * naming infix. Upstream has no host/client face split, so its tests carry a
 * plain `*.spec.ts` name that is correct in the upstream tree; the fork must
 * not patch (or rename) upstream-owned paths — a rename reads as a deletion
 * in the merge-fidelity audit and collides on the next sync — so the two
 * files are named here instead. Neither reaches the host aggregate the rule
 * protects: `ui-primitives` compiles only `src/`, so its `tests/` directory
 * is in no solution at all.
 */
const UPSTREAM_CLIENT_TEST_EXEMPTIONS: ReadonlySet<string> = new Set([
  'packages/client/ui-primitives/tests/quote-text.spec.ts',
  'packages/client/ui-primitives/tests/tooltip-placement.spec.ts',
])

const root = resolve(import.meta.dirname, '..')
const WORKSPACE_FILE = 'pnpm-workspace.yaml'

/**
 * Validate generated SDK TypeScript and client test placement under the harness root.
 * @param harnessRoot - repository root.
 * @returns diagnostics; an empty array means the checks passed.
 */
export function verifyGeneratedSdkTypescript(harnessRoot: string): string[] {
  const errors: string[] = []
  errors.push(...verifyStaleGeneratedSdkSources(harnessRoot))
  errors.push(...verifyClientTestPlacement(harnessRoot))
  errors.push(...verifyHostScriptImports(harnessRoot))
  return errors
}

function loadWorkspaceGeneratedSdkRoots(harnessRoot: string): string[] {
  const workspaceSource = readFileSync(resolve(harnessRoot, WORKSPACE_FILE), 'utf8')
  return workspaceSource
    .split('\n')
    .map(line => line.trim().replace(/^-\s+"(.+)"$/, '$1').replace(/^-\s+'(.+)'$/, '$1'))
    .filter(member => member.startsWith('../sdkwork-') && member.includes('/sdks/') && member.endsWith('-typescript'))
    .map(member => resolve(harnessRoot, member))
}

function verifyStaleGeneratedSdkSources(harnessRoot: string): string[] {
  const errors: string[] = []
  const workspaceRoot = resolve(harnessRoot, '..')
  const generatedFiles = loadWorkspaceGeneratedSdkRoots(harnessRoot).flatMap(sdkRoot => globSync(
    'generated/server-openapi/src/**/*.ts',
    { cwd: sdkRoot },
  ).map(filePath => resolve(sdkRoot, filePath)))

  for (const filePath of generatedFiles) {
    const source = readFileSync(filePath, 'utf8')
    const relativePath = relative(workspaceRoot, filePath).replaceAll('\\', '/')
    if (STALE_OPTIONAL_REQUEST_PATTERN.test(source)) {
      errors.push(
        `${relativePath}: stale generator output assigns optional request fields as \`prop: value | undefined\`; regenerate with @sdkwork/sdk-generator >= 1.0.11`,
      )
      continue
    }
    if (relativePath.endsWith('/generated/server-openapi/src/api/base.ts')
      && STALE_BASE_REQUEST_PATTERN.test(source)) {
      errors.push(
        `${relativePath}: stale BaseApi.request() passes undefined optional fields literally; regenerate with @sdkwork/sdk-generator >= 1.0.11`,
      )
      continue
    }
    if (relativePath.endsWith('/generated/server-openapi/src/http/client.ts')
      && STALE_HTTP_OVERRIDE_PATTERN.test(source)
      && !source.includes('protected override buildHeaders(')) {
      errors.push(
        `${relativePath}: HttpClient is missing override modifiers required under strict TypeScript; regenerate with @sdkwork/sdk-generator >= 1.0.11`,
      )
    }
  }

  return errors
}

function verifyClientTestPlacement(harnessRoot: string): string[] {
  const errors: string[] = []
  const testFiles = globSync('packages/client/*/tests/**/*.{ts,tsx}', {
    cwd: harnessRoot,
  }).map(filePath => resolve(harnessRoot, filePath))

  for (const filePath of testFiles) {
    const relativePath = relative(harnessRoot, filePath).replaceAll('\\', '/')
    if (!relativePath.endsWith('.spec.ts') && !relativePath.endsWith('.spec.tsx')) {
      continue
    }
    if (CLIENT_TEST_FACE.test(relativePath)) {
      continue
    }
    if (UPSTREAM_CLIENT_TEST_EXEMPTIONS.has(relativePath)) {
      continue
    }
    errors.push(
      `${relativePath}: client package tests must use *.client.spec.* or *.host.spec.* so tsconfig.host.json does not type-check browser source through the host aggregate`,
    )
  }

  return errors
}

function verifyHostScriptImports(harnessRoot: string): string[] {
  const errors: string[] = []
  const scriptFiles = globSync('scripts/**/*.{ts,tsx}', { cwd: harnessRoot })
    .map(filePath => resolve(harnessRoot, filePath))

  for (const filePath of scriptFiles) {
    const relativePath = relative(harnessRoot, filePath).replaceAll('\\', '/')
    if (HOST_EXCLUDED_FIXTURE_PATTERN.test(relativePath)) {
      continue
    }
    if (HOST_TMP_SCRIPT_PATTERN.test(relativePath)) {
      errors.push(
        `${relativePath}: temporary debug scripts must not live under scripts/; tsconfig.host.json includes scripts/**/*.ts and will pull their imports into the host aggregate`,
      )
      continue
    }
    const source = readFileSync(filePath, 'utf8')
    if (HOST_CLIENT_IMPORT_PATTERN.test(source)) {
      errors.push(
        `${relativePath}: host scripts must not import @deepseek-ai/dsh-client-ui-*/client; move the probe to a *.client.spec.* test or a standalone tsx entry excluded from tsconfig.host.json`,
      )
    }
  }

  return errors
}

const errors = verifyGeneratedSdkTypescript(root)
if (import.meta.main) {
  if (errors.length > 0) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  } else {
    console.log('verify-generated-sdk-typescript: generated SDK TypeScript and client test placement are valid.')
  }
}
