#!/usr/bin/env node
/** Materialize the owner's progressive skill and the bundled snapshot together. */
import { createHash } from 'node:crypto'
import { closeSync, cpSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const IS_CLI = pathToFileURL(resolve(process.argv[1] ?? '')).href === import.meta.url
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** Build the standard product manifest from the exact files being distributed. */
export function multimodalManifest(root) {
  const skillName = 'multimodal-generations'
  const skillRoot = path.join(root, skillName)
  const files = []
  const walk = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile() && entry.name !== 'skill.manifest.json') {
        if (!path.resolve(directory).startsWith(`${path.resolve(skillRoot)}${path.sep}`) && path.resolve(directory) !== path.resolve(skillRoot)) {
          throw new Error(`Skill asset outside ${skillName}: ${file}`)
        }
        files.push(path.relative(skillRoot, file).replaceAll('\\', '/'))
      }
    }
  }
  walk(skillRoot)
  const manifest = {
    name: skillName,
    version: '0.1.0',
    scope: 'product',
    requires: [
      'references/request-contract.md',
      'references/operations.md',
      'scripts/run.mjs',
      'scripts/retrieve.mjs',
      'scripts/manage.mjs',
    ],
    files: files.map(file => ({
      path: file,
      sha256: createHash('sha256').update(readFileSync(path.join(skillRoot, file))).digest('hex'),
    })).sort((left, right) => left.path.localeCompare(right.path)),
  }
  return { ...manifest, files: manifest.files.filter(file => file.path !== 'skill.manifest.json') }
}

/** Copy, validate, and update hashes only when the owner snapshot is portable. */
export function syncMultimodalSkill(root = ROOT, { write = true } = {}) {
  const owner = path.resolve(root, '../sdkwork-generations')
  const family = path.join(owner, 'skills')
  const skillName = 'multimodal-generations'
  const packageRoot = path.join(root, 'packages/skill/sdkwork-builtin-skills')
  const snapshot = path.join(packageRoot, 'assets/skills')
  const lockPath = path.join(packageRoot, 'assets/builtin-skills.lock.json')
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  const binding = lock.bindings.find(entry => entry.name === skillName)
  if (!binding) throw new Error('multimodal-generations is not a locked built-in')
  if (write) {
    if (!statSync(path.join(family, skillName)).isDirectory()) throw new Error('The owning sdkwork-generations skill is missing')
    const destination = path.join(snapshot, skillName)
    mkdirSync(path.dirname(destination), { recursive: true })
    rmSync(destination, { recursive: true, force: true })
    mkdirSync(destination, { recursive: true })
    cpSync(path.join(family, skillName), destination, { recursive: true, force: true, errorOnExist: false })
    // Clear files removed from the owner so the non-owner snapshot has no stale guidance.
    const wanted = new Set(multimodalManifest(family).files.map(entry => `${skillName}/${entry.path}`))
    const prune = dir => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name)
        if (entry.isDirectory()) prune(file)
        else if (!wanted.has(path.relative(snapshot, file).replaceAll('\\', '/'))) rmSync(file, { force: true })
      }
    }
    prune(path.join(snapshot, skillName))
  }
  const manifest = multimodalManifest(family)
  const canonical = `${JSON.stringify({ requires: manifest.requires, ...manifest, files: [...manifest.files].sort((a, b) => a.path.localeCompare(b.path)) }, null, 2)}\n`
  const shipped = path.join(snapshot, skillName, 'skill.manifest.json')
  const source = path.join(family, skillName, 'skill.manifest.json')
  for (const file of [source, shipped]) {
    if (write) writeFileSync(file, canonical, 'utf8')
  else if (!existsSync(file) || readFileSync(file, 'utf8') !== canonical) throw new Error(`${path.relative(root, file)} is out of date`)
  }
  if (!write) {
    for (const file of manifest.files) {
      for (const rootDir of [family, snapshot]) {
        const current = createHash('sha256').update(readFileSync(path.join(rootDir, skillName, file.path))).digest('hex')
        if (current !== file.sha256) throw new Error(`${path.relative(root, path.join(rootDir, file.path))} differs from the owner`)
      }
    }
    const expected = new Set(['skill.manifest.json', ...manifest.files.map(entry => entry.path)])
    const actual = readdirSync(path.join(snapshot, skillName), { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile()).map(entry => path.relative(path.join(snapshot, skillName), path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort()
    if (JSON.stringify(actual) !== JSON.stringify([...expected].sort())) throw new Error('multimodal snapshot file set differs from the owner')
  }
  const files = [{ path: 'skill.manifest.json', content: canonical }, ...manifest.files.map(entry => ({
    path: entry.path,
    content: readFileSync(path.join(snapshot, skillName, entry.path)),
  }))]
  const digest = createHash('sha256')
  const updated = {
    ...binding,
    source: { repository: 'sdkwork-generations', path: `skills/${skillName}` },
    snapshotPath: `assets/skills/${skillName}`,
    files: files.map(file => ({ path: file.path, sha256: createHash('sha256').update(file.content).digest('hex') })).sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0),
    digest: '',
  }
  updated.digest = createHash('sha256').update(updated.files.map(file => `${file.sha256}  ${file.path}\n`).join('')).digest('hex')
  lock.bindings = lock.bindings.map(entry => entry.name === skillName ? updated : entry)
  const updatedLock = `${JSON.stringify(lock, null, 2)}\n`
  if (write) {
    // Preserve the binding as a single replace operation. Validate the exact
    // written bytes while the handle is still open, on Windows as well as Unix.
    const fd = openSync(lockPath, 'w')
    try {
      writeFileSync(fd, updatedLock, 'utf8')
      fsyncSync(fd)
    } finally { closeSync(fd) }
    const verified = JSON.parse(readFileSync(lockPath, 'utf8')).bindings.find(entry => entry.name === skillName)
    if (verified?.digest !== updated.digest) throw new Error('builtin-skills.lock.json did not retain the new digest')
  }
  else if (readFileSync(lockPath, 'utf8') !== updatedLock) throw new Error('builtin-skills.lock.json is out of date')
  return { count: files.length, digest: updated.digest }
}

if (IS_CLI) {
  const write = !process.argv.includes('--check')
  const result = syncMultimodalSkill(ROOT, { write })
  process.stdout.write(`Multimodal skill ${write ? 'synced' : 'verified'}: ${result.count} files (${result.digest.slice(0, 12)}).\n`)
}
