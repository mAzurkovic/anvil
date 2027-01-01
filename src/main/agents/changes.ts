import { structuredPatch } from 'diff'
import { relative, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

const COMPARE_TIMEOUT_MS = 1000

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

export function replaceAllLines(before: string, after: string): Change[] {
  return [{ lines: [...markLines('-', before), ...markLines('+', after)] }]
}

export function compare(before: string, after: string): Change[] {
  const patch = structuredPatch('', '', before, unixLines(after), '', '', {
    context: 0,
    timeout: COMPARE_TIMEOUT_MS
  })
  if (!patch) return replaceAllLines(before, after)
  return patch.hunks.map(({ lines }) => ({ lines: lines.filter((line) => line[0] !== '\\') }))
}

export function cleanReason(reason: string) {
  return stripVTControlCharacters(reason).replace(/\s+/g, ' ').trim()
}
