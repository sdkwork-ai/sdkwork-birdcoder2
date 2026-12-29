/** Package the deployment assets and their hashes for a tagged container release. */

import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import yaml from 'js-yaml'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const ASSETS = ['docker-compose.yml', 'deployments/kubernetes', 'etc/topology', 'docs/user/guide/deployment.md', 'docs/user/guide/deployment.zh.md', 'docs/user/guide/deployment.i18n.yaml']

function objectValue(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`pack container: ${path} is not an object`)
  return value as Record<string, unknown>
}

function onlyObject(value: unknown, path: string): Record<string, unknown> {
  if (!Array.isArray(value) || value.length !== 1) throw new Error(`pack container: ${path} must contain exactly one entry`)
  return objectValue(value[0], `${path}[0]`)
}

function imageRepository(value: string): string {
  const leaf = value.slice(value.lastIndexOf('/') + 1)
  if (value === '' || value.trim() !== value || /\s|@/.test(value) || value.endsWith('/') || leaf.includes(':')) {
    throw new Error(`pack container: --image-repository must be an untagged image repository, got ${JSON.stringify(value)}`)
  }
  return value
}

function writeYaml(path: string, document: Record<string, unknown>): void {
  writeFileSync(path, yaml.dump(document, { lineWidth: -1, noRefs: true }))
}

function prepareReleaseAssets(staging: string, releaseVersion: string, requestedRepository: string | undefined): string {
  const composePath = join(staging, 'docker-compose.yml')
  const compose = objectValue(yaml.load(readFileSync(composePath, 'utf8')), 'docker-compose.yml')
  const composeService = objectValue(objectValue(compose.services, 'docker-compose.services').dsh, 'docker-compose.services.dsh')
  delete composeService.build

  const kustomizationPath = join(staging, 'deployments/kubernetes/kustomization.yaml')
  const kustomization = objectValue(yaml.load(readFileSync(kustomizationPath, 'utf8')), 'deployments/kubernetes/kustomization.yaml')
  const image = onlyObject(kustomization.images, 'kustomization.images')
  if (typeof image.name !== 'string') throw new Error('pack container: kustomization image name must be a string')
  const sourceRepository = imageRepository(image.name)
  const repository = requestedRepository === undefined ? sourceRepository : imageRepository(requestedRepository)
  const releaseImage = `${repository}:${releaseVersion}`

  composeService.image = `\${DSH_IMAGE:-${releaseImage}}`
  writeYaml(composePath, compose)

  const deploymentPath = join(staging, 'deployments/kubernetes/deployment.yaml')
  const deployment = objectValue(yaml.load(readFileSync(deploymentPath, 'utf8')), 'deployments/kubernetes/deployment.yaml')
  const containers = objectValue(objectValue(objectValue(deployment.spec, 'deployment.spec').template, 'deployment.spec.template').spec, 'deployment.spec.template.spec').containers
  const container = onlyObject(containers, 'deployment.spec.template.spec.containers')
  container.image = releaseImage
  writeYaml(deploymentPath, deployment)

  image.name = repository
  image.newTag = releaseVersion
  writeYaml(kustomizationPath, kustomization)
  return releaseImage
}

function version(): string {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version?: unknown }
  if (typeof manifest.version !== 'string' || manifest.version === '') throw new Error('pack container: package.json has no version')
  return manifest.version
}

function filesUnder(root: string): string[] {
  const output: string[] = []
  const visit = (path: string): void => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) visit(child)
      else output.push(relative(root, child).replaceAll('\\', '/'))
    }
  }
  visit(root)
  return output.sort()
}

interface OemSelection {
  key: string
  domain: string
  bindingPath: string
  bindingSha256: string
  releaseEnvironment: {
    schemaVersion: number
    kind: string
    oem: { key: string; domain: string; bindingPath: string; bindingSha256: string }
    profiles: Record<string, Record<string, string>>
  }
}

interface OemBinding {
  key?: unknown
  brand?: { primaryDomain?: unknown }
  release?: { enabled?: unknown }
}

function resolveOem(root: string, requested: string): OemSelection | undefined {
  const catalogPath = join(root, 'etc', 'oem', 'oem.catalog.json')
  const hosting = existsSync(catalogPath)
  const domain = requested.trim().toLowerCase()
  if (!hosting) {
    if (domain !== '') throw new Error(`pack container: --oem-domain requires ${catalogPath}`)
    return undefined
  }
  if (domain === '') {
    throw new Error('pack container: this OEM-hosting repository requires --oem-domain <domain> or SDKWORK_OEM_DOMAIN; the catalog default is never a packaging input')
  }
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as { oems?: Record<string, { binding?: string }> }
  const matches: Array<{ key: string; bindingPath: string; binding: OemBinding }> = []
  for (const [key, entry] of Object.entries(catalog.oems ?? {})) {
    if (typeof entry?.binding !== 'string' || entry.binding === '') throw new Error(`pack container: OEM catalog entry ${key} has no binding path`)
    const bindingPath = resolve(root, 'etc', 'oem', entry.binding)
    const binding = JSON.parse(readFileSync(bindingPath, 'utf8')) as OemBinding
    if (binding.key !== key) throw new Error(`pack container: OEM binding ${bindingPath} declares key ${String(binding.key)} but is catalogued as ${key}`)
    if (String(binding.brand?.primaryDomain ?? '').trim().toLowerCase() === domain) matches.push({ key, bindingPath, binding })
  }
  if (matches.length !== 1) throw new Error(`pack container: OEM domain ${JSON.stringify(domain)} must match exactly one binding in ${catalogPath}`)
  const match = matches[0]!
  if (match.binding.release?.enabled === false) {
    throw new Error(`pack container: OEM binding ${match.key} is staged and cannot be packaged`)
  }
  const tool = resolve(root, '..', 'sdkwork-specs', 'tools', 'oem-release-env.mjs')
  if (!existsSync(tool)) throw new Error(`pack container: missing OEM release-env tool ${tool}`)
  const rendered = spawnSync(process.execPath, [tool, '--root', root, '--oem-domain', domain], {
    cwd: root,
    encoding: 'utf8',
  })
  if (rendered.error !== undefined || rendered.status !== 0) {
    throw new Error(`pack container: OEM release-env render failed for ${domain}: ${rendered.error?.message ?? rendered.stderr ?? ''}`)
  }
  const releaseEnvironment = JSON.parse(rendered.stdout) as OemSelection['releaseEnvironment']
  return {
    key: match.key,
    domain,
    bindingPath: match.bindingPath,
    bindingSha256: releaseEnvironment.oem.bindingSha256,
    releaseEnvironment,
  }
}

function overlayOemReleaseEnvironment(staging: string, oem: OemSelection): void {
  for (const [profileId, values] of Object.entries(oem.releaseEnvironment.profiles)) {
    const target = join(staging, 'etc', 'topology', `${profileId}.env`)
    const existing = existsSync(target) ? readFileSync(target, 'utf8').split(/\r?\n/) : []
    const remaining = new Set(Object.keys(values))
    const lines: string[] = []
    for (const line of existing) {
      if (line.startsWith('#   etc/oem/') && line.endsWith('/oem.json')) {
        lines.push(`#   etc/oem/${oem.key}/oem.json (OEM release env rendered for ${oem.domain})`)
        continue
      }
      const match = /^([A-Z0-9_]+)=/.exec(line)
      if (match !== null && remaining.has(match[1]!)) continue
      lines.push(line)
    }
    while (lines.length > 0 && lines.at(-1) === '') lines.pop()
    for (const key of Object.keys(values).sort()) lines.push(`${key}=${values[key]}`)
    writeFileSync(target, `${lines.join('\n')}\n`)
  }
}

function main(): void {
  const releaseVersion = version()
  const { values } = parseArgs({
    options: {
      out: { type: 'string', default: 'dist/container' },
      'image-repository': { type: 'string' },
      'oem-domain': { type: 'string' },
    },
    allowPositionals: false,
  })
  const out = resolve(ROOT, values.out)
  const oem = resolveOem(ROOT, values['oem-domain'] ?? process.env.SDKWORK_OEM_DOMAIN ?? '')
  const staging = join(out, `birdcoder-container-${releaseVersion}`)
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })

  for (const asset of ASSETS) {
    const source = join(ROOT, asset)
    if (!existsSync(source)) throw new Error(`pack container: missing ${asset}`)
    const target = join(staging, asset)
    if (asset.includes('/')) mkdirSync(resolve(target, '..'), { recursive: true })
    cpSync(source, target, { recursive: true })
  }
  if (oem !== undefined) {
    overlayOemReleaseEnvironment(staging, oem)
    const oemDir = join(staging, 'oem')
    mkdirSync(oemDir, { recursive: true })
    const runtimeEnvPath = join(oemDir, 'runtime-env.json')
    writeFileSync(runtimeEnvPath, `${JSON.stringify(oem.releaseEnvironment, null, 2)}\n`)
    const runtimeEnvSha256 = createHash('sha256').update(readFileSync(runtimeEnvPath)).digest('hex')
    const metadata = {
      schemaVersion: 1,
      kind: 'sdkwork.oem.artifact-metadata',
      oem: {
        key: oem.key,
        domain: oem.domain,
        bindingSha256: oem.bindingSha256,
        bindingPath: relative(ROOT, oem.bindingPath).replaceAll('\\', '/'),
      },
      releaseEnvironment: {
        file: 'oem/runtime-env.json',
        sha256: runtimeEnvSha256,
      },
    }
    writeFileSync(join(oemDir, 'oem-artifact.json'), `${JSON.stringify(metadata, null, 2)}\n`)
  }

  const releaseImage = prepareReleaseAssets(staging, releaseVersion, values['image-repository'])
  const releaseFiles = filesUnder(staging)
  if (!releaseFiles.includes('docker-compose.yml')) throw new Error('pack container: staged release is missing docker-compose.yml')
  if (!releaseFiles.includes('deployments/kubernetes/deployment.yaml')) throw new Error('pack container: staged release is missing the Kubernetes Deployment')
  const hashes = releaseFiles.map((path) => {
    const digest = createHash('sha256').update(readFileSync(join(staging, path))).digest('hex')
    return { path, sha256: digest }
  })
  const oemMetadata = oem === undefined ? undefined : {
    key: oem.key,
    domain: oem.domain,
    bindingSha256: oem.bindingSha256,
    metadataFile: 'oem/oem-artifact.json',
    metadataSha256: createHash('sha256').update(readFileSync(join(staging, 'oem', 'oem-artifact.json'))).digest('hex'),
    releaseEnvironmentFile: 'oem/runtime-env.json',
    releaseEnvironmentSha256: createHash('sha256').update(readFileSync(join(staging, 'oem', 'runtime-env.json'))).digest('hex'),
  }
  writeFileSync(join(staging, 'manifest.json'), `${JSON.stringify({ version: releaseVersion, image: releaseImage, files: hashes, ...(oemMetadata === undefined ? {} : { oem: oemMetadata }) }, null, 2)}\n`)

  const archive = join(out, `birdcoder-container-${releaseVersion}.tar.gz`)
  rmSync(archive, { force: true })
  // Both archive names are relative and the process runs inside `out`: GNU tar
  // parses an archive argument containing a colon as a `host:path` remote spec,
  // so an absolute Windows `--out` path would be read as host `E` (or `D`) and
  // the pack would fail with `Cannot connect to E: resolve failed`.
  const result = spawnSync('tar', ['-czf', basename(archive), basename(staging)], { cwd: out, stdio: 'inherit' })
  if (result.error !== undefined || result.status !== 0) {
    throw new Error(`pack container: tar failed${result.error === undefined ? '' : `: ${result.error.message}`}`)
  }
  const archiveHash = createHash('sha256').update(readFileSync(archive)).digest('hex')
  writeFileSync(`${archive}.sha256`, `${archiveHash}  ${basename(archive)}\n`)
  console.log(`container pack: ${archive}`)
}

main()
