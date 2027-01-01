import { relative, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

export function shortPath(path: string, folder: string) {
  const full = resolve(folder, path)
  const short = relative(folder, full)
  return !short || `${short}/`.startsWith('../') ? full : short
}

export function markLines(mark: '+' | '-', text: string) {
  if (!text) return []
  return text.replace(/\r?\n$/, '').split(/\r?\n/).map((line) => mark + line)
}

export function unixLines(text: string) {
  return text.replaceAll('\r\n', '\n')
}

export function cleanReason(reason: string) {
  return stripVTControlCharacters(reason).replace(/\s+/g, ' ').trim()
}
