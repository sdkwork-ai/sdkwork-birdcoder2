/** Verify the extracted contents of a packaged container deployment archive. */

import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import process from 'node:process'
import { isDeepStrictEqual } from 'node:util'
import { parseArgs } from 'node:util'
import yaml from 'js-yaml'
import { isEntry } from './process.ts'

interface ContainerManifestFile {
  path: string
  sha256: string
}

interface ContainerManifest {
  version: string
  image: string
  files: ContainerManifestFile[]
  oem?: ContainerOemMetadata
}

interface ContainerOemMetadata {
  key: string
  domain: string
  bindingSha256: string
  metadataFile: string
  metadataSha256: string
  releaseEnvironmentFile: string
  releaseEnvironmentSha256: string
}

function fail(message: string): never {
  throw new Error(`container bundle verify: ${message}`)
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) fail(message)
}

function objectValue(value: unknown, path: string): Record<string, unknown> {
  assert(value !== null && typeof value === 'object' && !Array.isArray(value), `${path} is not an object`)
  return value as Record<string, unknown>
}

function filesUnder(root: string): string[] {
  const output: string[] = []
  const visit = (path: string): void => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) visit(child)
      else {
        assert(entry.isFile(), `${relative(root, child)} is not a regular file`)
        output.push(relative(root, child).replaceAll('\\', '/'))
      }
    }
  }
  visit(root)
  return output.sort()
}

function readManifest(root: string): ContainerManifest {
  const raw = objectValue(JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as unknown, 'manifest.json')
  assert(typeof raw.version === 'string' && raw.version !== '', 'manifest version is missing')
  assert(typeof raw.image === 'string' && raw.image !== '', 'manifest image is missing')
  assert(Array.isArray(raw.files), 'manifest files is not an array')
  const files = raw.files.map((value, index) => {
    const entry = objectValue(value, `manifest.files[${String(index)}]`)
    assert(typeof entry.path === 'string' && entry.path !== '', `manifest.files[${String(index)}].path is missing`)
    assert(!entry.path.startsWith('/') && !entry.path.includes('\\') && !entry.path.split('/').includes('..'), `manifest path is unsafe: ${entry.path}`)
    assert(typeof entry.sha256 === 'string' && /^[a-f0-9]{64}$/.test(entry.sha256), `manifest hash is invalid for ${entry.path}`)
    return { path: entry.path, sha256: entry.sha256 }
  })
  const oem = raw.oem === undefined ? undefined : readOemMetadata(raw.oem)
  return { version: raw.version, image: raw.image, files, ...(oem === undefined ? {} : { oem }) }
}

function readOemMetadata(value: unknown): ContainerOemMetadata {
  const raw = objectValue(value, 'manifest.oem')
  for (const field of ['key', 'domain', 'bindingSha256', 'metadataFile', 'metadataSha256', 'releaseEnvironmentFile', 'releaseEnvironmentSha256']) {
    assert(typeof raw[field] === 'string' && (raw[field] as string) !== '', `manifest.oem.${field} is missing`)
  }
  assert(/^[a-f0-9]{64}$/.test(raw.bindingSha256 as string), 'manifest.oem.bindingSha256 is invalid')
  assert(/^[a-f0-9]{64}$/.test(raw.metadataSha256 as string), 'manifest.oem.metadataSha256 is invalid')
  assert(/^[a-f0-9]{64}$/.test(raw.releaseEnvironmentSha256 as string), 'manifest.oem.releaseEnvironmentSha256 is invalid')
  return {
    key: raw.key as string,
    domain: raw.domain as string,
    bindingSha256: raw.bindingSha256 as string,
    metadataFile: raw.metadataFile as string,
    metadataSha256: raw.metadataSha256 as string,
    releaseEnvironmentFile: raw.releaseEnvironmentFile as string,
    releaseEnvironmentSha256: raw.releaseEnvironmentSha256 as string,
  }
}

function verifyFiles(root: string, manifest: ContainerManifest): void {
  const paths = manifest.files.map(entry => entry.path)
  assert(new Set(paths).size === paths.length, 'manifest contains duplicate paths')
  const actualPaths = filesUnder(root).filter(path => path !== 'manifest.json')
  assert(JSON.stringify(actualPaths) === JSON.stringify([...paths].sort()), 'manifest file list does not match the extracted archive')
  for (const entry of manifest.files) {
    const actual = createHash('sha256').update(readFileSync(join(root, entry.path))).digest('hex')
    assert(actual === entry.sha256, `manifest hash does not match ${entry.path}`)
  }
}

function verifyDeployment(root: string, manifest: ContainerManifest): void {
  const tagIndex = manifest.image.lastIndexOf(':')
  assert(tagIndex > manifest.image.lastIndexOf('/'), `manifest image has no tag: ${manifest.image}`)
  const repository = manifest.image.slice(0, tagIndex)
  const tag = manifest.image.slice(tagIndex + 1)
  assert(tag === manifest.version, `manifest image tag ${tag} does not match version ${manifest.version}`)

  const compose = objectValue(yaml.load(readFileSync(join(root, 'docker-compose.yml'), 'utf8')), 'docker-compose.yml')
  const service = objectValue(objectValue(compose.services, 'docker-compose.services').dsh, 'docker-compose.services.dsh')
  assert(service.build === undefined, 'packaged Compose must not contain a source build')
  assert(service.image === `\${DSH_IMAGE:-${manifest.image}}`, 'packaged Compose image does not match the manifest')
  // Compose refuses to start when an `env_file` entry is missing, and the
  // release smoke test runs `docker compose up`, so every referenced
  // topology profile has to travel with the bundle.
  const envFiles = service.env_file
  assert(envFiles !== undefined, 'packaged Compose must declare the topology env_file')
  const entries = typeof envFiles === 'string' ? [envFiles] : envFiles
  assert(Array.isArray(entries) && entries.every(entry => typeof entry === 'string'), 'packaged Compose env_file must be a path list')
  for (const entry of entries) {
    const relativePath = entry.replace(/\$\{(\w+):-([^}]*)\}/g, (_match, _name, fallback: string) => fallback).replace(/^\.\//, '')
    assert(existsSync(join(root, relativePath)), `packaged Compose env_file is missing from the bundle: ${relativePath}`)
  }

  const deployment = objectValue(yaml.load(readFileSync(join(root, 'deployments/kubernetes/deployment.yaml'), 'utf8')), 'deployment.yaml')
  const podSpec = objectValue(objectValue(objectValue(deployment.spec, 'deployment.spec').template, 'deployment.spec.template').spec, 'deployment.spec.template.spec')
  assert(Array.isArray(podSpec.containers) && podSpec.containers.length === 1, 'Deployment must contain one container')
  assert(objectValue(podSpec.containers[0], 'deployment.container').image === manifest.image, 'Deployment image does not match the manifest')

  const kustomization = objectValue(yaml.load(readFileSync(join(root, 'deployments/kubernetes/kustomization.yaml'), 'utf8')), 'kustomization.yaml')
  assert(Array.isArray(kustomization.images) && kustomization.images.some((value) => {
    const image = objectValue(value, 'kustomization.image')
    return image.name === repository && image.newTag === manifest.version
  }), 'Kustomization image does not match the manifest')
}

function sha256Of(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function envFileMap(path: string): Map<string, string> {
  const values = new Map<string, string>()
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line)
    if (match !== null) values.set(match[1]!, match[2]!)
  }
  return values
}

function verifyOem(root: string, manifest: ContainerManifest, repoRoot: string, expectedDomain: string): void {
  const oem = manifest.oem
  if (oem === undefined) {
    assert(expectedDomain === '', 'artifact has no OEM metadata; omit --oem-domain for a single-identity artifact')
    return
  }
  assert(expectedDomain !== '', 'OEM artifact requires --oem-domain <domain> to select the expected binding')
  assert(expectedDomain.trim().toLowerCase() === oem.domain, `artifact OEM domain ${oem.domain} does not match expected ${expectedDomain}`)
  const tool = resolve(repoRoot, '..', 'sdkwork-specs', 'tools', 'oem-release-env.mjs')
  assert(existsSync(tool), `missing OEM release-env tool ${tool}`)
  const renderedResult = spawnSync(process.execPath, [tool, '--root', repoRoot, '--oem-domain', expectedDomain], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  assert(renderedResult.error === undefined && renderedResult.status === 0,
    `OEM release-env render failed for ${expectedDomain}: ${renderedResult.error?.message ?? renderedResult.stderr ?? ''}`)
  const rendered = JSON.parse(renderedResult.stdout) as {
    oem: { key: string; domain: string; bindingSha256: string }
    profiles: Record<string, Record<string, string>>
  }
  assert(rendered.oem.key === oem.key, `artifact OEM key ${oem.key} does not match selected binding ${rendered.oem.key}`)
  assert(rendered.oem.domain === oem.domain, `artifact OEM domain ${oem.domain} does not match binding ${rendered.oem.domain}`)
  assert(rendered.oem.bindingSha256 === oem.bindingSha256, 'artifact OEM binding digest does not match the selected binding')

  const metadataPath = join(root, oem.metadataFile)
  const runtimeEnvPath = join(root, oem.releaseEnvironmentFile)
  assert(existsSync(metadataPath), `OEM metadata file is missing: ${oem.metadataFile}`)
  assert(existsSync(runtimeEnvPath), `OEM release environment is missing: ${oem.releaseEnvironmentFile}`)
  assert(sha256Of(metadataPath) === oem.metadataSha256, 'OEM metadata file hash does not match the manifest')
  assert(sha256Of(runtimeEnvPath) === oem.releaseEnvironmentSha256, 'OEM release environment hash does not match the manifest')
  const metadata = objectValue(JSON.parse(readFileSync(metadataPath, 'utf8')) as unknown, oem.metadataFile)
  assert(metadata.kind === 'sdkwork.oem.artifact-metadata', 'OEM metadata kind is invalid')
  const metadataOem = objectValue(metadata.oem, `${oem.metadataFile}.oem`)
  assert(metadataOem.key === oem.key && metadataOem.domain === oem.domain
    && metadataOem.bindingSha256 === oem.bindingSha256, 'OEM metadata does not match the manifest identity')
  assert(isDeepStrictEqual(JSON.parse(readFileSync(runtimeEnvPath, 'utf8')), rendered),
    'bundled OEM release environment does not match the selected binding')

  for (const [profileId, values] of Object.entries(rendered.profiles)) {
    const envPath = join(root, 'etc', 'topology', `${profileId}.env`)
    assert(existsSync(envPath), `bundled topology profile is missing: ${profileId}`)
    const actual = envFileMap(envPath)
    for (const [key, value] of Object.entries(values)) {
      assert(actual.get(key) === value, `bundled profile ${profileId} does not carry ${key} from the selected OEM binding`)
    }
  }
}

/**
 * Verify an extracted deployment bundle against its manifest and release identity.
 * @param root - Extracted deployment bundle root.
 * @param expectedVersion - Version selected by the release job.
 * @param expectedImage - Tagged image restored from the sibling image archive.
 * @param expectedOemDomain - Explicit OEM domain selected for the release; required when the bundle carries OEM metadata.
 * @param repoRoot - Repository root used to resolve the selected OEM binding; defaults to the current directory.
 * @returns Nothing; invalid or inconsistent bundles throw.
 */
export function verifyContainerBundle(root: string, expectedVersion: string, expectedImage: string, expectedOemDomain = '', repoRoot = process.cwd()): void {
  const resolvedRoot = resolve(root)
  const manifest = readManifest(resolvedRoot)
  assert(manifest.version === expectedVersion, `manifest version ${manifest.version} does not match ${expectedVersion}`)
  assert(manifest.image === expectedImage, `manifest image ${manifest.image} does not match ${expectedImage}`)
  verifyFiles(resolvedRoot, manifest)
  verifyDeployment(resolvedRoot, manifest)
  verifyOem(resolvedRoot, manifest, resolve(repoRoot), expectedOemDomain)
}

/** Parse command-line arguments and verify one extracted deployment bundle. */
function main(): void {
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      version: { type: 'string' },
      image: { type: 'string' },
      'oem-domain': { type: 'string' },
      'repo-root': { type: 'string' },
    },
    allowPositionals: false,
  })
  if (values.root === undefined || values.version === undefined || values.image === undefined) {
    fail('usage: verify-container-bundle.ts --root <directory> --version <version> --image <tagged image>')
  }
  const root = resolve(values.root)
  verifyContainerBundle(root, values.version, values.image, values['oem-domain'] ?? '', values['repo-root'] ?? process.cwd())
  console.log(`container bundle verify: ${root}`)
}

if (isEntry(import.meta.url)) main()
