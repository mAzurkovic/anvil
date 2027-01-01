import { open, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pictureType } from '../shared/files'
import { unixLines } from './agents/changes'

const MAX_TEXT_BYTES = 1_000_000
const MAX_PICTURE_BYTES = 20_000_000

const cannotShow = { problem: 'Anvil cannot show this file.' }
const tooLarge = { problem: 'This file is too large to show.' }

function decode(data: Uint8Array) {
  return new TextDecoder('utf-8', { fatal: true }).decode(data, { stream: true })
}

// The path of a file that a message names, for example "src/a.ts:12" or "src/a.ts#L12".
export function namedPath(text: string, name: string, folder: string) {
  // The address of a link can have codes such as %20 in the message.
  if (!name || ![name, encodeURI(name)].some((written) => text.includes(written))) return
  return resolve(folder, name.replace(/(:\d+([:-]\d+)*|#L\d+(-L?\d+)?)$/, ''))
}

export async function isFile(path: string) {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

export async function readContent(path: string): Promise<FileContent> {
  try {
    if (!(await stat(path)).isFile()) return cannotShow
    const file = await open(path)
    try {
      const { size } = await file.stat()
      const { buffer, bytesRead } = await file.read(Buffer.alloc(MAX_TEXT_BYTES), { position: 0 })
      const start = buffer.subarray(0, bytesRead)
      const type = pictureType(start)
      if (type) {
        if (size > MAX_PICTURE_BYTES) return tooLarge
        return { picture: `data:${type};base64,${await file.readFile('base64')}` }
      }
      const text = decode(start)
      if (text.includes('\0')) return cannotShow
      return size > MAX_TEXT_BYTES ? tooLarge : { text: unixLines(text) }
    } finally {
      await file.close()
    }
  } catch (error) {
    const missing = ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code!)
    return missing ? { problem: 'This file does not exist.' } : cannotShow
  }
}
