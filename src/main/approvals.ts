import type {
  FileEditInput,
  FileWriteInput,
  NotebookEditInput
} from '@anthropic-ai/claude-agent-sdk/sdk-tools'
import { structuredPatch } from 'diff'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { markLines, summarize } from './actions'

const COMPARE_TIMEOUT_MS = 1000

function unixLines(text: string) {
  return text.replaceAll('\r\n', '\n')
}

function readText(path: string) {
  try {
    return unixLines(readFileSync(path, 'utf8'))
  } catch {
    return ''
  }
}

function replaceAllLines(before: string, after: string): Change[] {
  return [{ lines: [...markLines('-', before), ...markLines('+', after)] }]
}

function compare(before: string, after: string): Change[] {
  const patch = structuredPatch('', '', before, unixLines(after), '', '', {
    context: 0,
    timeout: COMPARE_TIMEOUT_MS
  })
  if (!patch) return replaceAllLines(before, after)
  return patch.hunks.map(({ lines }) => ({ lines: lines.filter((line) => line[0] !== '\\') }))
}

function editChanges(text: string, { old_string, new_string, replace_all }: FileEditInput) {
  if (!text.includes(old_string)) return replaceAllLines(old_string, new_string)
  const wholeLine = `${old_string}\n`
  const removesLineEnd = !new_string && !old_string.endsWith('\n') && text.includes(wholeLine)
  const removed = removesLineEnd ? wholeLine : old_string
  const after = replace_all
    ? text.replaceAll(removed, () => new_string)
    : text.replace(removed, () => new_string)
  return compare(text, after)
}

function cellSource(notebook: string, cellId = '') {
  try {
    const cells: { id?: string; source: string | string[] }[] = JSON.parse(notebook).cells
    const index = Number(/^cell-(\d+)$/.exec(cellId)?.[1])
    const cell = cells.find(({ id }) => id === cellId) ?? cells[index]
    return [cell.source].flat().join('')
  } catch {
    return ''
  }
}

function notebookChanges(text: string, { cell_id, new_source, edit_mode }: NotebookEditInput) {
  const before = edit_mode === 'insert' ? '' : cellSource(text, cell_id)
  return compare(before, edit_mode === 'delete' ? '' : new_source)
}

function fileChanges(name: string, input: unknown, folder: string) {
  if (name === 'Edit') {
    const edit = input as FileEditInput
    return editChanges(readText(resolve(folder, edit.file_path)), edit)
  }
  if (name === 'Write') {
    const { file_path, content } = input as FileWriteInput
    return compare(readText(resolve(folder, file_path)), content)
  }
  if (name === 'NotebookEdit') {
    const edit = input as NotebookEditInput
    return notebookChanges(readText(resolve(folder, edit.notebook_path)), edit)
  }
}

function describe(name: string, input: Record<string, unknown>, folder: string) {
  const changes = fileChanges(name, input, folder)
  if (changes) return { title: `Edit ${summarize(name, input, folder)}?`, detail: '', changes }
  if (name === 'Bash') return { title: 'Run this command?', detail: String(input.command) }
  if (name === 'ExitPlanMode' && input.plan) {
    return { title: 'Start this plan?', detail: String(input.plan) }
  }
  return { title: `Allow ${name}?`, detail: JSON.stringify(input, null, 2) }
}

export function createApproval(
  name: string,
  input: Record<string, unknown>,
  folder: string,
  actionId: string,
  reason = ''
): ApprovalItem {
  return {
    id: randomUUID(),
    kind: 'approval',
    actionId,
    ...describe(name, input, folder),
    reason: stripVTControlCharacters(reason).replace(/\s+/g, ' ').trim(),
    answer: null
  }
}
