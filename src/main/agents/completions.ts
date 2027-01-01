import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { terminal } from '../environment'

const execFileAsync = promisify(execFile)

const COMMAND_TTL_MS = 60_000
const FILE_TTL_MS = 15_000
const GIT_TIMEOUT_MS = 5_000
const MAX_GIT_BUFFER = 20 * 1024 * 1024
const MAX_WALK_ENTRIES = 10_000
const MAX_WALK_DEPTH = 12
const MAX_FILE_RESULTS = 50
const SKIPPED_NAMES = new Set(['.git', 'node_modules', '.DS_Store'])

export interface Command {
  name: string
  description: string
  argumentHint?: string
  aliases?: string[]
}

export const sideQuestionCommand: Command = {
  name: 'btw',
  description: 'Ask a quick question while the work continues',
  argumentHint: '<question>'
}

export function findCommands(commands: Command[], typed: string, prefix = '/'): Completion[] {
  const text = typed.toLowerCase()
  const unique: Command[] = []
  const seen = new Set<string>()
  for (const command of commands) {
    const name = command.name.replace(/^[/$]/, '')
    if (!name || seen.has(name)) continue
    seen.add(name)
    unique.push({ ...command, name })
  }
  const starts = ({ name, aliases = [] }: Command) =>
    [name, ...aliases].some((alias) => alias.toLowerCase().startsWith(text))
  const includes = ({ name, aliases = [] }: Command) =>
    [name, ...aliases].some((alias) => alias.toLowerCase().includes(text))
  const first = unique.filter(starts)
  const others = unique.filter((command) => !starts(command) && includes(command))
  return [...first, ...others].map(({ name, description, argumentHint = '' }) => ({
    text: `${prefix}${name} `,
    name: `${prefix}${name} ${argumentHint}`.trim(),
    description
  }))
}

export function toFile(path: string): Completion {
  const quote = /\s/.test(path) ? '"' : ''
  const end = path.endsWith('/') ? '' : `${quote} `
  return { text: `@${quote}${path}${end}`, name: path, description: '' }
}

export function createCommandCache(load: (cwd: string) => Promise<Command[]>) {
  const cached = new Map<string, { commands: Command[]; expiresAt: number }>()
  const pending = new Map<string, Promise<Command[]>>()

  function remember(cwd: string, commands: Command[]) {
    cached.set(cwd, { commands, expiresAt: Date.now() + COMMAND_TTL_MS })
  }

  async function get(cwd: string) {
    const hit = cached.get(cwd)
    if (hit && hit.expiresAt > Date.now()) return hit.commands
    let run = pending.get(cwd)
    if (!run) {
      run = load(cwd)
        .then((commands) => {
          if (commands.length) remember(cwd, commands)
          return commands
        })
        .finally(() => {
          pending.delete(cwd)
        })
      pending.set(cwd, run)
    }
    return run
  }

  function peek(cwd: string) {
    const hit = cached.get(cwd)
    return hit && hit.expiresAt > Date.now() ? hit.commands : undefined
  }

  return { get, peek, remember }
}

function addParentDirs(files: string[]) {
  const entries = new Set<string>()
  for (const file of files) {
    const parts = file.split('/')
    let dir = ''
    for (let i = 0; i < parts.length - 1; i++) {
      dir += `${parts[i]}/`
      entries.add(dir)
    }
    entries.add(file)
  }
  return [...entries]
}

async function listGitFiles(folder: string) {
  const found = await terminal
  const { stdout } = await execFileAsync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: folder, env: found?.env ?? process.env, timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_GIT_BUFFER }
  )
  const files = stdout.split('\0').filter(Boolean)
  return addParentDirs(files)
}

async function walkFolder(folder: string) {
  const entries: string[] = []
  const queue: { dir: string; prefix: string; depth: number }[] = [{ dir: folder, prefix: '', depth: 0 }]
  while (queue.length && entries.length < MAX_WALK_ENTRIES) {
    const { dir, prefix, depth } = queue.shift()!
    if (depth > MAX_WALK_DEPTH) continue
    let items
    try {
      items = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const item of items) {
      if (entries.length >= MAX_WALK_ENTRIES) break
      if (SKIPPED_NAMES.has(item.name)) continue
      const rel = `${prefix}${item.name}`
      if (item.isDirectory()) {
        entries.push(`${rel}/`)
        if (depth < MAX_WALK_DEPTH) queue.push({ dir: join(dir, item.name), prefix: `${rel}/`, depth: depth + 1 })
      } else {
        entries.push(rel)
      }
    }
  }
  return entries
}

async function listFolderEntries(folder: string) {
  try {
    return await listGitFiles(folder)
  } catch {
    return walkFolder(folder)
  }
}

const fileCache = new Map<string, { entries: string[]; expiresAt: number }>()
const filePending = new Map<string, Promise<string[]>>()

async function entriesFor(folder: string) {
  const hit = fileCache.get(folder)
  if (hit && hit.expiresAt > Date.now()) return hit.entries
  let run = filePending.get(folder)
  if (!run) {
    run = listFolderEntries(folder)
      .then((entries) => {
        if (entries.length) fileCache.set(folder, { entries, expiresAt: Date.now() + FILE_TTL_MS })
        return entries
      })
      .finally(() => {
        filePending.delete(folder)
      })
    filePending.set(folder, run)
  }
  return run
}

function isSubsequence(text: string, query: string) {
  let i = 0
  for (let j = 0; j < text.length && i < query.length; j++) {
    if (text[j] === query[i]) i++
  }
  return i === query.length
}

function rankEntry(entry: string, query: string): [number, number, number, string] | null {
  const trimmed = entry.endsWith('/') ? entry.slice(0, -1) : entry
  const parts = trimmed.split('/')
  const depth = parts.length
  const lower = entry.toLowerCase()
  if (!query) return [0, depth, 0, lower]
  if (lower.startsWith(query)) return [0, depth, lower.length, lower]
  const base = parts[parts.length - 1].toLowerCase()
  if (base.startsWith(query)) return [1, depth, base.length, lower]
  if (lower.includes(query)) return [2, depth, lower.length, lower]
  if (isSubsequence(lower, query)) return [3, depth, lower.length, lower]
  return null
}

function compareRanks(a: [number, number, number, string], b: [number, number, number, string]) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3].localeCompare(b[3])
}

export async function completeFiles(folder: string | undefined, word: string): Promise<Completion[]> {
  if (!folder) return []
  const query = word.replace(/^@"?/, '').toLowerCase()
  try {
    const entries = await entriesFor(folder)
    const ranked: { entry: string; rank: [number, number, number, string] }[] = []
    for (const entry of entries) {
      const rank = rankEntry(entry, query)
      if (rank) ranked.push({ entry, rank })
    }
    ranked.sort((a, b) => compareRanks(a.rank, b.rank))
    return ranked.slice(0, MAX_FILE_RESULTS).map(({ entry }) => toFile(entry))
  } catch (error) {
    console.error(error)
    return []
  }
}
