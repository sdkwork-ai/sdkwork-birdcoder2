#!/usr/bin/env node
/**
 * Install the portable SDKWork Skill bundle into a supported Agent Skills host.
 * The bundle carries its own runtime; no BirdCoder2 installation is required.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const bundleRoot = dirname(here)

function parse(argv) {
  const options = {}
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`)
    const key = arg.slice(2)
    if (key === 'force' || key === 'help') options[key] = true
    else options[key] = argv[++index] ?? ''
  }
  return options
}

function help() {
  process.stdout.write([
    'Install a portable SDKWork Skill bundle.',
    '',
    'Usage:',
    '  node install.mjs --host codex|workbuddy|claude|opencode|agents [--scope user|project]',
    '                   [--destination DIR] [--force]',
    '',
    'The installed skill folder contains its runtime at scripts/runtime/.',
    'Existing skills are never replaced without --force.',
    '',
  ].join('\n'))
}

function hostRoot(host, scope, projectRoot) {
  const home = homedir()
  const roots = {
    codex: { user: join(home, '.codex', 'skills'), project: join(projectRoot, '.agents', 'skills') },
    workbuddy: { user: join(home, '.workbuddy', 'skills'), project: join(projectRoot, '.workbuddy', 'skills') },
    claude: { user: join(home, '.claude', 'skills'), project: join(projectRoot, '.claude', 'skills') },
    opencode: { user: join(home, '.opencode', 'skills'), project: join(projectRoot, '.opencode', 'skills') },
    agents: { user: join(home, '.agents', 'skills'), project: join(projectRoot, '.agents', 'skills') },
  }
  return roots[host]?.[scope]
}

function listFiles(root, base = root) {
  const files = []
  for (const entry of readdirSync(root)) {
    const absolute = join(root, entry)
    if (statSync(absolute).isDirectory()) files.push(...listFiles(absolute, base))
    else files.push(absolute.slice(base.length + 1).replaceAll('\\', '/'))
  }
  return files
}

function main() {
  const options = parse(process.argv.slice(2))
  if (options.help) return help()
  const manifestFile = join(bundleRoot, 'manifest.json')
  if (!existsSync(manifestFile)) throw new Error('The bundle manifest is missing. Install from a complete portable SDKWork Skill bundle.')
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  const skillName = manifest.skill
  if (typeof skillName !== 'string' || !/^[a-z0-9][a-z0-9-]*$/u.test(skillName)) throw new Error('The bundle manifest has an invalid skill name.')
  const source = join(bundleRoot, skillName)
  if (!existsSync(join(source, 'SKILL.md')) || !existsSync(join(source, 'scripts', 'runtime', 'sdkwork-capability.mjs'))) {
    throw new Error('The bundle is incomplete: the Skill or its embedded runtime is missing.')
  }
  const host = String(options.host ?? 'codex')
  const scope = String(options.scope ?? 'user')
  if (scope !== 'user' && scope !== 'project') throw new Error('scope must be user or project.')
  const root = options.destination ? resolve(String(options.destination)) : hostRoot(host, scope, process.cwd())
  if (!root) throw new Error('host must be codex, workbuddy, claude, opencode, or agents.')
  const target = join(root, skillName)
  if (existsSync(target) && options.force !== true) {
    throw new Error(`Target already exists: ${target}. Re-run with --force to replace this skill only.`)
  }
  mkdirSync(root, { recursive: true })
  if (existsSync(target)) rmSync(target, { recursive: true, force: true })
  cpSync(source, target, { recursive: true, force: true })
  process.stdout.write(`${JSON.stringify({
    installed: true,
    host: options.destination ? 'custom' : host,
    scope,
    skill: skillName,
    target,
    runtime: 'scripts/runtime/sdkwork-capability.mjs',
    files: manifest.files?.length ?? listFiles(source).length,
  })}\n`)
}

try { main() } catch (error) {
  process.stderr.write(`install: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
}
