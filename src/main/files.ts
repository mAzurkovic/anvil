import { open, stat } from 'node:fs/promises'
import { pictureType } from '../files'
import { unixLines } from './actions'

const MAX_TEXT_BYTES = 1_000_000
const MAX_PICTURE_BYTES = 20_000_000

const cannotShow = { problem: 'Anvil cannot show this file.' }
const tooLarge = { problem: 'This file is too large to show.' }

function decode(data: Uint8Array) {
  return new TextDecoder('utf-8', { fatal: true }).decode(data, { stream: true })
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
