import type {
  AskUserQuestionInput,
  FileEditInput,
  FileWriteInput,
  NotebookEditInput
} from '@anthropic-ai/claude-agent-sdk/sdk-tools'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanReason, compare, replaceAllLines, unixLines } from '../changes'
import { summarize } from './actions'

function readText(path: string) {
  try {
    return unixLines(readFileSync(path, 'utf8'))
  } catch {
    return ''
  }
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
  const allInput = JSON.stringify(input, null, 2)
  const changes = fileChanges(name, input, folder)
  if (changes) {
    const title = `Edit ${summarize(name, input, folder)}?`
    return changes.length ? { title, detail: '', changes } : { title, detail: allInput }
  }
  if (name === 'Bash') return { title: 'Run this command?', detail: String(input.command) }
  if (name === 'AskUserQuestion') {
    const { questions } = input as unknown as AskUserQuestionInput
    return { title: 'Claude asks a question', detail: '', questions }
  }
  if (name === 'ExitPlanMode' && input.plan) {
    return { title: 'Start this plan?', detail: String(input.plan) }
  }
  return { title: `Allow ${name}?`, detail: allInput }
}

const NO_ANSWER = '[No preference]'

export function formatAnswers(questions: Question[], given: QuestionAnswer[]) {
  return Object.fromEntries(
    questions.map(({ question }, index) => {
      const answer = given[index]
      const text =
        answer && !answer.skipped
          ? [...answer.selected, answer.other.trim()].filter(Boolean).join(', ')
          : NO_ANSWER
      return [question, text || NO_ANSWER]
    })
  )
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
    reason: cleanReason(reason),
    answer: null
  }
}
