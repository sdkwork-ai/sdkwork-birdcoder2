#!/usr/bin/env node
/**
 * Build one portable Agent Skill bundle from a domain-owned skill plus the
 * standalone capability runtime. The resulting skill folder is complete when
 * copied by itself into WorkBuddy, Codex, or another Agent Skills host.
 */
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const options = {}
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index]
  if (arg === '--force') options.force = true
  else if (arg.startsWith('--')) options[arg.slice(2)] = args[++index] ?? ''
}
if (!options.skill || !options.out) {
  throw new Error('Usage: node scripts/build-portable.mjs --skill <skill-directory> --out <bundle-directory> [--force]')
}
const skill = resolve(options.skill)
const out = resolve(options.out)
if (!existsSync(join(skill, 'SKILL.md'))) throw new Error(`Not a skill directory: ${skill}`)
if (existsSync(out)) {
  if (!options.force) throw new Error(`Output already exists: ${out}. Pass --force to rebuild this bundle.`)
  rmSync(out, { recursive: true, force: true })
}
const runtime = resolve(options.runtime ?? join(packageRoot, 'dist', 'sdkwork-capability.mjs'))
if (!existsSync(runtime)) throw new Error(`Capability runtime has not been built: ${runtime}`)
const skillName = skill.split(/[\\/]/u).at(-1)
if (!/^[a-z0-9][a-z0-9-]*$/u.test(skillName)) throw new Error(`Invalid skill directory name: ${skillName}`)

mkdirSync(out, { recursive: true })
cpSync(skill, join(out, skillName), {
  recursive: true,
  filter: source => !/[\\/](?:tests?|node_modules|\.git)(?:[\\/]|$)/u.test(source.slice(skill.length)),
})
const runtimeDirectory = join(out, skillName, 'scripts', 'runtime')
mkdirSync(runtimeDirectory, { recursive: true })
cpSync(runtime, join(runtimeDirectory, 'sdkwork-capability.mjs'))
cpSync(join(packageRoot, 'install', 'install.mjs'), join(out, 'install.mjs'))
cpSync(join(packageRoot, 'install', 'INSTALL.md'), join(out, 'INSTALL.md'))

function files(root, base = root) {
  const values = []
  for (const entry of readdirSync(root)) {
    const absolute = join(root, entry)
    if (statSync(absolute).isDirectory()) values.push(...files(absolute, base))
    else values.push(absolute.slice(base.length + 1).replaceAll('\\', '/'))
  }
  return values.sort()
}
const hashes = files(out).map(path => ({
  path,
  sha256: createHash('sha256').update(readFileSync(join(out, path))).digest('hex'),
}))
writeFileSync(join(out, 'manifest.json'), `${JSON.stringify({
  schemaVersion: 1,
  kind: 'sdkwork.portable-agent-skill',
  skill: skillName,
  runtime: { path: `${skillName}/scripts/runtime/sdkwork-capability.mjs`, protocolVersion: '1.0' },
  hosts: ['codex', 'workbuddy', 'claude', 'opencode', 'agents'],
  files: hashes.filter(file => file.path !== 'manifest.json'),
}, null, 2)}\n`, 'utf8')
process.stdout.write(`${JSON.stringify({ bundle: out, skill: skillName, files: hashes.length })}\n`)
