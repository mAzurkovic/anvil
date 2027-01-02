import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const byName = new Intl.Collator(undefined, { sensitivity: 'base' })

export function homeDir() {
  return resolve(homedir())
}

export function expandHome(input: string, home = homeDir()) {
  if (input === '~') return home
  if (input.startsWith('~/')) return join(home, input.slice(2))
  return input
}

export async function isDirectory(path: string) {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

function readError(error: unknown) {
  const code = (error as NodeJS.ErrnoException).code
  if (code === 'EACCES' || code === 'EPERM') {
    return 'Anvil cannot read this folder because permission was denied.'
  }
  return 'Anvil cannot read this folder.'
}

function openError(error: unknown) {
  const code = (error as NodeJS.ErrnoException).code
  if (code === 'ENOENT') return 'This folder does not exist.'
  if (code === 'ENOTDIR') return 'This path is not a folder.'
  if (code === 'EACCES' || code === 'EPERM') {
    return 'Anvil cannot open this folder because permission was denied.'
  }
  return 'Anvil cannot open this folder.'
}

async function readFolder(path: string, home: string): Promise<FolderListing> {
  try {
    const items = await readdir(path, { withFileTypes: true })
    const entries = await Promise.all(
      items.map(async (entry) => {
        const full = join(path, entry.name)
        const folder = entry.isDirectory() || (entry.isSymbolicLink() && (await isDirectory(full)))
        return { name: entry.name, path: full, folder }
      })
    )
    entries.sort((a, b) => {
      if (a.folder !== b.folder) return a.folder ? -1 : 1
      return byName.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    })
    return { path, home, entries }
  } catch (error) {
    return { path, home, entries: [], error: readError(error) }
  }
}

export async function listFolder(
  sessionFolder: string | null,
  input?: string,
  base?: string
): Promise<FolderResult> {
  const home = homeDir()
  if (input === undefined) {
    const start = sessionFolder && (await isDirectory(sessionFolder)) ? resolve(sessionFolder) : home
    return { listing: await readFolder(start, home) }
  }
  if (!input) return { error: 'Enter a folder path.' }
  const target = resolve(base || home, expandHome(input, home))
  try {
    if (!(await stat(target)).isDirectory()) return { error: 'This path is not a folder.' }
  } catch (error) {
    return { error: openError(error) }
  }
  return { listing: await readFolder(target, home) }
}
