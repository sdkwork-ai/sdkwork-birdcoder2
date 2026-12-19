/**
 * Stage one published GitHub Release as a model-hub dataset mirror (ModelScope or
 * Hugging Face).
 *
 * The download catalog and the Desktop docs link version-free installer names at
 * the dataset root (`BirdCoder-win-x64.exe`), while the GitHub Release publishes
 * versioned assets (`BirdCoder-0.2.3-win-x64.exe`). This step turns the verified
 * release asset set into the upload tree the dataset stores:
 *
 *   releases/<version>/            every Desktop release asset, verbatim
 *   <published>                    stable only: the download-catalog names
 *   nightly/<published>            prerelease builds, kept off the catalog names
 *   SHA256SUMS                     checksums of the files this run published
 *   mirror.json / latest-*.json    provenance: version, channel, source run
 *   README.md                      the dataset card
 *
 * Only a stable version may overwrite the version-free names: a release candidate
 * that reached them would hand an RC build to every download link. The channel
 * therefore follows the version's prerelease suffix, and `--channel` can only
 * confirm it.
 *
 * The tree is identical for both providers; only the download links, the
 * dataset card wording and the hosting URL in the manifest differ.
 *
 * Usage:
 *   tsx scripts/release/stage-release-mirror.ts \
 *     --source release-assets --output mirror --version 0.2.3 \
 *     --targets all --dataset sdkwork/birdcoder [--provider modelscope|huggingface]
 */

import { createHash } from 'node:crypto'
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { valid } from 'semver'
import { expectedReleaseAssetNames } from './assemble-github-release.ts'
import { isEntry } from './process.ts'

type DesktopOs = 'win' | 'mac' | 'linux'
type DesktopArch = 'x64' | 'arm64'

/** Which dataset area a version may write to. */
export type MirrorChannel = 'nightly' | 'stable'

/** The model hubs a release mirror can be uploaded to. */
export type MirrorProvider = 'modelscope' | 'huggingface'

/** One packaged Desktop target and the name the download catalog links. */
export interface MirrorTarget {
  readonly target: string
  readonly os: DesktopOs
  readonly arch: DesktopArch
  /** Installer extension the catalog links; the other formats are archived only. */
  readonly extension: string
  /** Human label for the dataset card. */
  readonly label: string
}

/** Every Desktop target, in the order the dataset card lists them. */
export const MIRROR_TARGETS: readonly MirrorTarget[] = [
  { target: 'win-x64', os: 'win', arch: 'x64', extension: 'exe', label: 'Windows x64' },
  { target: 'win-arm64', os: 'win', arch: 'arm64', extension: 'exe', label: 'Windows ARM64' },
  { target: 'mac-x64', os: 'mac', arch: 'x64', extension: 'dmg', label: 'macOS Intel' },
  { target: 'mac-arm64', os: 'mac', arch: 'arm64', extension: 'dmg', label: 'macOS Apple Silicon' },
  { target: 'linux-x64', os: 'linux', arch: 'x64', extension: 'AppImage', label: 'Linux x64' },
  { target: 'linux-arm64', os: 'linux', arch: 'arm64', extension: 'AppImage', label: 'Linux ARM64' },
]

/**
 * Architecture tokens electron-builder writes into Linux artifact names, mapped
 * to the `x64`/`arm64` spelling the catalog and the target table use.
 */
const ARCH_TOKENS: Readonly<Record<string, DesktopArch>> = {
  x64: 'x64',
  x86_64: 'x64',
  amd64: 'x64',
  arm64: 'arm64',
  aarch64: 'arm64',
}

/** Artifact extensions the release publishes, matched longest first. */
const EXTENSIONS: readonly string[] = [
  'dmg.blockmap',
  'zip.blockmap',
  'AppImage',
  'tar.gz',
  'blockmap',
  'dmg',
  'exe',
  'zip',
  'deb',
  'rpm',
  'yml',
]

/**
 * Stable download links add a query so a browser downloads instead of previewing
 * the file inline. Each hub spells that query differently.
 */
const DOWNLOAD_QUERY: Readonly<Record<MirrorProvider, string>> = {
  modelscope: '?view=false',
  huggingface: '?download=true',
}

const HASH_BUFFER_SIZE = 1024 * 1024

/** A release asset name split into the parts the mirror rewrites. */
export interface ReleaseAssetName {
  readonly name: string
  /** Brand prefix, for example `BirdCoder`. */
  readonly prefix: string
  readonly os: DesktopOs
  readonly arch: DesktopArch
  /** Extension without a dot; `dmg.blockmap` for a blockmap. */
  readonly extension: string
}

/** One published installer as the dataset and the catalog see it. */
export interface MirrorFile {
  /** Dataset-relative path the download link uses. */
  readonly path: string
  /** GitHub Release asset the bytes came from. */
  readonly release: string
  readonly target: string
  readonly label: string
  readonly sha256: string
  readonly size: number
  readonly url: string
}

/** Provenance for one mirrored release, stored beside it and at the dataset root. */
export interface MirrorManifest {
  readonly provider: MirrorProvider
  readonly dataset: string
  readonly version: string
  readonly channel: MirrorChannel
  readonly baseUrl: string
  readonly tag: string
  readonly repository: string
  readonly runId: string
  readonly publishedAt: string
  /** Dataset-relative path of this manifest, so a copy states where it lives. */
  readonly manifestPath: string
  /** Dataset-relative directory holding every Desktop release asset for this version. */
  readonly archive: string
  readonly files: readonly MirrorFile[]
}

/** Inputs of one staging run. */
export interface StageMirrorOptions {
  /** Directory holding the downloaded GitHub Release assets and its SHA256SUMS. */
  readonly source: string
  /** Clean destination for the upload tree. */
  readonly output: string
  /** Release version without the `birdcoder-v` prefix. */
  readonly version: string
  /** Target names, or `all`. */
  readonly targets: readonly string[] | 'all'
  /** Destination hub; defaults to `modelscope`. */
  readonly provider?: MirrorProvider
  /** Dataset repo id on the destination hub, for example `sdkwork/birdcoder`. */
  readonly dataset: string
  /** GitHub repository the release came from. */
  readonly repository?: string
  /** Actions run id that produced the release. */
  readonly runId?: string
  /** Release tag; defaults to `birdcoder-v<version>`. */
  readonly tag?: string
  /** Dataset raw base URL; defaults to the provider's `resolve` branch. */
  readonly baseUrl?: string
  /** Channel to confirm against the version; the version decides it. */
  readonly channel?: MirrorChannel
  /** ISO timestamp recorded as the publication time. */
  readonly publishedAt?: string
}

/** What one staging run wrote. */
export interface StagedMirror {
  readonly manifest: MirrorManifest
  /** Bytes copied into the upload tree, published copies and archive together. */
  readonly bytes: number
}

function fail(message: string): never {
  throw new Error(`release mirror: ${message}`)
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) fail(message)
}

/**
 * Decide a version's channel from its prerelease suffix.
 * @param version - release version without the tag prefix.
 * @returns `nightly` for a prerelease, `stable` otherwise.
 */
export function channelForVersion(version: string): MirrorChannel {
  return version.includes('-') ? 'nightly' : 'stable'
}

/**
 * The hub a mirror manifest names, defaulting for manifests written before the
 * mirror supported more than ModelScope.
 * @param manifest - parsed mirror manifest.
 * @returns The provider the manifest belongs to.
 */
export function manifestProvider(manifest: { readonly provider?: MirrorProvider }): MirrorProvider {
  return manifest.provider === 'huggingface' ? 'huggingface' : 'modelscope'
}

/** Human label for one provider, used in the dataset card and run summaries. */
export function providerLabel(provider: MirrorProvider): string {
  return provider === 'huggingface' ? 'Hugging Face' : 'ModelScope'
}

/**
 * The raw download base URL of a provider's dataset.
 * @param provider - destination hub.
 * @param dataset - dataset repo id (`owner/name`).
 * @returns Base URL that resolves files in the dataset.
 */
export function providerBaseUrl(provider: MirrorProvider, dataset: string): string {
  return provider === 'huggingface'
    ? `https://huggingface.co/datasets/${dataset}/resolve/main`
    : `https://www.modelscope.cn/datasets/${dataset}/resolve/master`
}

/** The page a person opens to browse the dataset files. */
export function providerFilesUrl(provider: MirrorProvider, dataset: string): string {
  return provider === 'huggingface'
    ? `https://huggingface.co/datasets/${dataset}/tree/main`
    : `https://www.modelscope.cn/datasets/${dataset}/files`
}

/**
 * Split a release asset name into the parts the mirror rewrites.
 *
 * Linux artifacts carry the distributor's architecture spelling (`x86_64`,
 * `amd64`, `aarch64`), so the token is translated instead of assumed.
 * @param name - release asset basename.
 * @param version - version the asset belongs to.
 * @returns The parsed name.
 */
export function parseReleaseAssetName(name: string, version: string): ReleaseAssetName {
  const marker = `-${version}-`
  const markerIndex = name.indexOf(marker)
  assert(markerIndex > 0, `${name} does not carry the ${version} release version`)
  const rest = name.slice(markerIndex + marker.length)
  const os = (['win', 'mac', 'linux'] as const).find(candidate => rest.startsWith(`${candidate}-`))
  assert(os !== undefined, `${name} names no supported Desktop operating system`)
  const tail = rest.slice(os.length + 1)
  const extension = EXTENSIONS
    .filter(candidate => tail.endsWith(`.${candidate}`))
    .sort((left, right) => right.length - left.length)[0]
  assert(extension !== undefined, `${name} has no supported artifact extension`)
  const archToken = tail.slice(0, tail.length - extension.length - 1)
  const arch = ARCH_TOKENS[archToken]
  assert(arch !== undefined, `${name} has an unsupported architecture ${archToken}`)
  return { name, prefix: name.slice(0, markerIndex), os, arch, extension }
}

/**
 * Whether one release asset belongs to the Desktop family rather than the container one.
 * @param name - release asset basename.
 * @returns True for the Desktop installers, update metadata and blockmaps.
 */
export function isDesktopReleaseAsset(name: string): boolean {
  // Desktop assets are `BirdCoder-*`; the container archives are `birdcoder-container-*`.
  return !name.startsWith('birdcoder-') && name !== 'SHA256SUMS'
}

/** The dataset-relative path one published installer lands at. */
export function publishedPath(channel: MirrorChannel, name: string): string {
  return channel === 'stable' ? name : `nightly/${name}`
}

function hashFile(path: string, algorithm: 'sha256', encoding: 'hex'): string {
  const hash = createHash(algorithm)
  const buffer = Buffer.allocUnsafe(HASH_BUFFER_SIZE)
  const handle = openSync(path, 'r')
  try {
    for (;;) {
      const length = readSync(handle, buffer, 0, buffer.length, null)
      if (length === 0) break
      hash.update(buffer.subarray(0, length))
    }
  } finally {
    closeSync(handle)
  }
  return hash.digest(encoding)
}

/** Parse a `sha256sum` document into name → digest. */
function readChecksums(path: string): Map<string, string> {
  const text = readFileSync(path, 'utf8')
  const sums = new Map<string, string>()
  for (const line of text.split(/\r?\n/u)) {
    if (line.trim() === '') continue
    const match = /^([0-9a-f]{64}) {2}(.+)$/u.exec(line)
    assert(match !== null, `${path} has an unreadable checksum line: ${line}`)
    const digest = match[1]
    const name = match[2]
    assert(digest !== undefined && name !== undefined, `${path} has an unreadable checksum line: ${line}`)
    assert(!sums.has(name), `${path} lists ${name} twice`)
    sums.set(name, digest)
  }
  assert(sums.size > 0, `${path} lists no files`)
  return sums
}

/** Resolve the selected targets against the one target table. */
function selectTargets(targets: readonly string[] | 'all'): readonly MirrorTarget[] {
  if (targets === 'all') return MIRROR_TARGETS
  assert(targets.length > 0, 'the target selection is empty')
  return targets.map((name) => {
    const target = MIRROR_TARGETS.find(candidate => candidate.target === name)
    assert(target !== undefined, `unknown Desktop target ${name}`)
    return target
  })
}

function formatBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

/** Render the dataset card from the manifest this run publishes. */
export function datasetCard(manifest: MirrorManifest): string {
  const provider = manifestProvider(manifest)
  const rows = manifest.files.map(file =>
    `| ${file.label} | \`${file.path}\` | ${formatBytes(file.size)} | [下载](${file.url}) |`)
  const channelNote = manifest.channel === 'stable'
    ? '根目录的免版本名安装包已更新为本次发布。'
    : '本次是预发布版本：安装包位于 `nightly/`，根目录的正式版安装包保持不变。'
  return [
    `# BirdCoder 桌面端下载镜像（${providerLabel(provider)}）`,
    '',
    `本仓库镜像 BirdCoder 桌面端的 GitHub Release 产物，便于从 ${providerLabel(provider)} 直接下载。` +
      '文件由 CI 同步，请勿手工修改。',
    '',
    `- 托管平台：${providerLabel(provider)}`,
    `- 当前镜像版本：\`${manifest.version}\`（${manifest.channel}）`,
    `- 同步来源：\`${manifest.repository}\` 的 \`${manifest.tag}\`（run ${manifest.runId}）`,
    `- 历史版本：\`${manifest.archive}/\``,
    '- 校验清单：`SHA256SUMS`',
    `- 元数据：\`${manifest.manifestPath}\``,
    '',
    channelNote,
    '',
    '## 下载',
    '',
    '| 平台 | 文件 | 大小 | 链接 |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    '## 校验与安装提示',
    '',
    '```bash',
    'sha256sum -c SHA256SUMS',
    '```',
    '',
    'macOS 首次打开未签名安装包时，用「系统设置 → 隐私与安全性 → 仍要打开」放行。',
    '',
  ].join('\n')
}

/**
 * Stage the upload tree for one release.
 * @param options - source assets, destination, version and provenance.
 * @returns The manifest and how many bytes the run wrote.
 */
export function stageReleaseMirror(options: StageMirrorOptions): StagedMirror {
  const version = options.version
  assert(valid(version) !== null, `version ${version} is not a semantic version`)
  const channel = channelForVersion(version)
  if (options.channel !== undefined) {
    assert(options.channel === channel, `version ${version} is ${channel}, not ${options.channel}`)
  }
  const provider = options.provider ?? 'modelscope'
  const baseUrl = (options.baseUrl?.trim() ?? providerBaseUrl(provider, options.dataset)).replace(/\/+$/u, '')
  const tag = options.tag?.trim() ?? `birdcoder-v${version}`
  const source = resolve(options.source)
  const output = resolve(options.output)
  assert(existsSync(source), `missing the downloaded release assets in ${source}`)

  const sums = readChecksums(join(source, 'SHA256SUMS'))
  const archiveNames = expectedReleaseAssetNames(version).filter(isDesktopReleaseAsset)
  const installNames = archiveNames.filter(name => !name.endsWith('.yml'))
  const parsed = installNames.map(name => parseReleaseAssetName(name, version))
  const available = archiveNames.filter(name => existsSync(join(source, name)))
  const selected = selectTargets(options.targets)

  if (options.targets === 'all') {
    const missing = archiveNames.filter(name => !available.includes(name))
    assert(missing.length === 0, `the release assets are incomplete: ${missing.join(', ')}`)
  }

  const installers = selected.map((target) => {
    const matches = parsed.filter(asset =>
      asset.os === target.os && asset.arch === target.arch && asset.extension === target.extension)
    assert(matches.length === 1, `expected one ${target.target} installer, found ${String(matches.length)}`)
    const asset = matches[0]
    assert(asset !== undefined, `missing the ${target.target} installer`)
    assert(existsSync(join(source, asset.name)), `missing ${asset.name} in ${source}`)
    return { target, asset, name: `${asset.prefix}-${target.os}-${target.arch}.${asset.extension}` }
  })

  rmSync(output, { recursive: true, force: true })
  const archiveDir = join(output, 'releases', version)
  mkdirSync(archiveDir, { recursive: true })

  let bytes = 0
  for (const name of available) {
    const to = join(archiveDir, name)
    copyFileSync(join(source, name), to)
    const expected = sums.get(name)
    assert(expected !== undefined, `SHA256SUMS does not list ${name}`)
    assert(hashFile(to, 'sha256', 'hex') === expected, `${name} does not match its SHA256SUMS digest`)
    bytes += statSync(to).size
  }
  // The release's own checksums also cover the container archives this mirror
  // leaves to GitHub, so they stay beside the archive as provenance for the set.
  writeFileSync(join(archiveDir, 'SHA256SUMS.github'), readFileSync(join(source, 'SHA256SUMS'), 'utf8'), 'utf8')

  const publishedDir = channel === 'stable' ? output : join(output, 'nightly')
  mkdirSync(publishedDir, { recursive: true })
  const files = installers.map(({ target, asset, name }): MirrorFile => {
    const to = join(publishedDir, name)
    copyFileSync(join(source, asset.name), to)
    const expected = sums.get(asset.name)
    assert(expected !== undefined, `SHA256SUMS does not list ${asset.name}`)
    const sha256 = hashFile(to, 'sha256', 'hex')
    assert(sha256 === expected, `${asset.name} does not match its SHA256SUMS digest`)
    const size = statSync(to).size
    bytes += size
    const path = publishedPath(channel, name)
    return {
      path,
      release: asset.name,
      target: target.target,
      label: target.label,
      sha256,
      size,
      url: `${baseUrl}/${path}${DOWNLOAD_QUERY[provider]}`,
    }
  })

  const publishedSums = files.map(file => `${file.sha256}  ${basename(file.path)}`)
  writeFileSync(join(publishedDir, 'SHA256SUMS'), `${publishedSums.join('\n')}\n`, 'utf8')

  const manifest: MirrorManifest = {
    provider,
    dataset: options.dataset,
    version,
    channel,
    baseUrl,
    tag,
    repository: options.repository?.trim() ?? '',
    runId: options.runId?.trim() ?? '',
    publishedAt: options.publishedAt ?? new Date().toISOString(),
    manifestPath: `releases/${version}/mirror.json`,
    archive: `releases/${version}`,
    files,
  }
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`
  writeFileSync(join(archiveDir, 'mirror.json'), manifestText, 'utf8')
  if (channel === 'stable') writeFileSync(join(output, 'mirror.json'), manifestText, 'utf8')
  writeFileSync(join(output, `latest-${channel}.json`), manifestText, 'utf8')
  writeFileSync(join(output, 'README.md'), datasetCard(manifest), 'utf8')

  console.log(`release mirror: staged ${version} (${channel}) for ${providerLabel(provider)} in ${output}`)
  console.log(`  published ${String(files.length)} installers under ${channel === 'stable' ? '/' : '/nightly'}, ` +
    `archived ${String(available.length)} assets in ${manifest.archive}`)
  for (const file of files) {
    console.log(`  ${file.path}  ${formatBytes(file.size)}  ${file.sha256}`)
  }
  console.log(`  ${formatBytes(bytes)} copied in total`)
  return { manifest, bytes }
}

function usage(): string {
  return [
    'Usage: stage-release-mirror.ts --source <release assets> --output <mirror dir> --version <x.y.z>',
    '    --dataset <owner/name> [--provider modelscope|huggingface] [--targets all|win-x64,mac-arm64,...]',
    '    [--repository <owner/repo>]',
    '    [--run-id <actions run id>] [--tag birdcoder-v<x.y.z>] [--base-url <dataset raw base>]',
    '    [--channel nightly|stable] [--published-at <ISO timestamp>]',
  ].join('\n')
}

function runCli(): void {
  const { values } = parseArgs({
    options: {
      source: { type: 'string' },
      output: { type: 'string' },
      version: { type: 'string' },
      targets: { type: 'string', default: 'all' },
      provider: { type: 'string', default: 'modelscope' },
      dataset: { type: 'string' },
      repository: { type: 'string', default: process.env.GITHUB_REPOSITORY ?? '' },
      'run-id': { type: 'string', default: process.env.GITHUB_RUN_ID ?? '' },
      tag: { type: 'string' },
      'base-url': { type: 'string' },
      channel: { type: 'string' },
      'published-at': { type: 'string' },
      help: { type: 'boolean', default: false },
    },
    allowPositionals: false,
  })
  if (values.help) {
    console.log(usage())
    return
  }
  const missing = (['source', 'output', 'version', 'dataset'] as const).filter(key => values[key] === undefined)
  assert(missing.length === 0, `missing ${missing.join(', ')}\n${usage()}`)
  const { source, output, version, dataset } = values
  assert(source !== undefined && output !== undefined && version !== undefined && dataset !== undefined, usage())
  const { channel } = values
  assert(channel === undefined || channel === 'nightly' || channel === 'stable', '--channel must be nightly or stable')
  const { provider } = values
  assert(provider === 'modelscope' || provider === 'huggingface', '--provider must be modelscope or huggingface')
  const selection = values.targets.trim()
  const targets = selection === 'all' ? 'all' : selection.split(',').map(name => name.trim()).filter(name => name !== '')
  stageReleaseMirror({
    source,
    output,
    version,
    provider,
    dataset,
    targets,
    ...(values.repository === '' ? {} : { repository: values.repository }),
    ...(values['run-id'] === '' ? {} : { runId: values['run-id'] }),
    ...(values.tag === undefined ? {} : { tag: values.tag }),
    ...(values['base-url'] === undefined ? {} : { baseUrl: values['base-url'] }),
    ...(channel === undefined ? {} : { channel }),
    ...(values['published-at'] === undefined ? {} : { publishedAt: values['published-at'] }),
  })
}

if (isEntry(import.meta.url)) {
  try {
    runCli()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
