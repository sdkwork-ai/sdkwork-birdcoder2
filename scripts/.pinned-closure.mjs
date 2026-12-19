import { readFileSync, readdirSync, existsSync, mkdirSync, rmSync, writeFileSync as fsWriteFileSync } from 'node:fs'
import { join, resolve, extname } from 'node:path'
import { execFileSync, execSync } from 'node:child_process'
import { tmpdir } from 'node:os'

const ROOT = process.cwd()
const SDKWORK_PREFIX = '@sdkwork/'
const EXTENSIONS = new Set(['.ts', '.tsx', '.mjs', '.cjs', '.js'])
const EXCLUDE_DIRS = new Set(['node_modules', 'dist', 'lib', 'coverage', 'vendor', 'package-manager-store', 'snapshots', 'target', 'target-test-fixtures'])

const manifest = JSON.parse(readFileSync(join(ROOT, 'scripts/sdkwork-sources.manifest.json'), 'utf8'))
const pins = new Map()
for (const r of [...manifest.repositories, ...manifest.rustRepositories]) pins.set(r.name, r.commit)
for (const arg of process.argv.slice(2)) {
  const [name, commit] = arg.split('=')
  if (name && commit) pins.set(name, commit)
}

const repoDir = (repo) => resolve(ROOT, '..', repo)
const extractRoot = join(tmpdir(), 'pinned-closure-sim')
const extracted = new Map()
const headCache = new Map()
function localHeadOf(repo) {
  if (!headCache.has(repo)) {
    let h = ''
    try { h = execFileSync('git', ['-C', repoDir(repo), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() } catch {}
    headCache.set(repo, h)
  }
  return headCache.get(repo)
}
function pinnedSubdir(repo, commit, sub) {
  const key = repo + '@' + commit + ':' + sub
  if (extracted.has(key)) return extracted.get(key)
  const localHead = localHeadOf(repo)
  if (localHead === commit) { const d = join(repoDir(repo), sub); extracted.set(key, d); return d }
  const repoRoot = join(extractRoot, repo + '-' + commit.slice(0, 10))
  if (!existsSync(join(repoRoot, '.ok'))) {
    rmSync(repoRoot, { recursive: true, force: true })
    mkdirSync(repoRoot, { recursive: true })
    console.error('[extract]', repo)
    try {
      execSync(`git -C "${repoDir(repo)}" archive --format=tar ${commit} | tar -x -C "${repoRoot}"`, { stdio: ['ignore', 'ignore', 'pipe'], shell: 'bash' })
      fsWriteFileSync(join(repoRoot, '.ok'), 'ok')
    } catch (e) { console.error('[extract failed]', repo, String(e).slice(0,120)) }
  }
  const target = join(repoRoot, sub)
  if (!existsSync(target)) {
    const local = join(repoDir(repo), sub)
    if (existsSync(local)) { console.error('[warn] pin missing path', repo, sub, 'using local'); extracted.set(key, local); return local }
    console.error('[warn] pin missing path', repo, sub, 'missing'); extracted.set(key, target); return target
  }
  extracted.set(key, target)
  return target
}

function readJsonc(path) {
  return JSON.parse(readFileSync(path, 'utf8').split('\n').map(l => l.replace(/\/\/.*$/u, '')).join('\n'))
}
const declared = new Map(Object.entries(readJsonc(join(ROOT, 'tsconfig.base.json')).compilerOptions.paths ?? {}).filter(([k]) => k.startsWith(SDKWORK_PREFIX)))

function sdkworkSpecifiers(source) {
  return [...source.matchAll(/(?:from|import)\s*\(?\s*["'](@sdkwork\/[^"']+)["']/gu)].map(m => m[1]).filter((s, i, a) => s !== undefined && a.indexOf(s) === i)
}
function isTestFile(p) { return /[._](spec|test)\.(ts|tsx|mjs|cjs|js)$/u.test(p) }
function sourceRoot(target) {
  const m = /(^|\/)src(\/|$)/u.exec(target)
  if (m === null) return undefined
  return target.slice(0, m.index + m[1].length + 3)
}

function walk(abs, out) {
  let entries; try { entries = readdirSync(abs, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    if (e.isDirectory()) { if (e.name.startsWith('.') || EXCLUDE_DIRS.has(e.name)) continue; walk(join(abs, e.name), out) }
    else if (EXTENSIONS.has(extname(e.name))) {
      const p = join(abs, e.name)
      if (isTestFile(p)) continue
      out.push(p)
    }
  }
}

function scanRoot(targetRel) {
  const m = /^\.\.\/(sdkwork-[a-z0-9-]+)\/(.*)$/u.exec(targetRel)
  if (m) {
    const repo = m[1]; const sub = m[2].replace(/\/+$/, '')
    const commit = pins.get(repo)
    if (!commit) return []
    const dir = pinnedSubdir(repo, commit, sub)
    const files = []
    walk(dir, files)
    return files.map(p => ({ path: p, content: readFileSync(p, 'utf8') }))
  }
  const files = []
  walk(resolve(ROOT, targetRel), files)
  return files.map(p => ({ path: p, content: readFileSync(p, 'utf8') }))
}

const wildcards = [...declared.keys()].filter(k => k.endsWith('/*'))
const packageRootOf = (s) => s.startsWith('@sdkwork/') ? s.split('/').slice(0, 2).join('/') : s
const resolveSpecifier = (s) => {
  if (declared.has(s)) return declared.get(s)[0]
  const w = wildcards.find(k => s.startsWith(k.slice(0, -1)))
  if (w) return declared.get(w)[0]
  return declared.get(packageRootOf(s))?.[0]
}

const used = new Set(), covering = new Set(), uncovered = [], scannedRoots = new Set()
const scanSpecifiers = (specifiers) => {
  for (const s of specifiers) {
    if (used.has(s)) continue
    used.add(s)
    const target = resolveSpecifier(s)
    if (target === undefined) { uncovered.push(s); continue }
    covering.add(declared.has(s) ? s : wildcards.find(k => s.startsWith(k.slice(0, -1))) ?? packageRootOf(s))
    const root = sourceRoot(target)
    if (root === undefined || scannedRoots.has(root)) continue
    scannedRoots.add(root)
    for (const file of scanRoot(root)) scanSpecifiers(sdkworkSpecifiers(file.content))
  }
}

const repoFiles = []
walk(ROOT, repoFiles)
for (const p of repoFiles) scanSpecifiers(sdkworkSpecifiers(readFileSync(p, 'utf8')))

const ws = readFileSync(join(ROOT, 'pnpm-workspace.yaml'), 'utf8')
for (const m of ws.matchAll(/^\s*-\s*["'](\.\.\/[^"']+)["']\s*$/gmu)) {
  const member = m[1]
  if (member.endsWith('/*')) continue
  const mm = /^\.\.\/(sdkwork-[a-z0-9-]+)\/(.*)$/u.exec(member)
  if (!mm) continue
  const commit = pins.get(mm[1])
  if (!commit) continue
  const memberDir = pinnedSubdir(mm[1], commit, mm[2])
  const pjPath = join(memberDir, 'package.json')
  if (existsSync(pjPath)) scanSpecifiers(sdkworkSpecifiers(readFileSync(pjPath, 'utf8')))
  const files = []
  walk(join(memberDir, 'src'), files)
  for (const p of files) scanSpecifiers(sdkworkSpecifiers(readFileSync(p, 'utf8')))
}

const kept = new Set([...covering])
const dropped = [...declared.keys()].filter(k => !kept.has(k)).sort()
console.log(`used=${used.size} declared=${declared.size} kept=${kept.size} dropped=${dropped.length} uncovered=${new Set(uncovered).size}`)
if (dropped.length) console.log('DROPPED:\n  ' + dropped.join('\n  '))
if (uncovered.length) console.log('UNCOVERED:\n  ' + [...new Set(uncovered)].sort().join('\n  '))
