import { parsePatch } from 'diff'
import { randomUUID } from 'node:crypto'
import { markLines, shortPath } from '../changes'
import type { FileChange, ThreadItem } from './protocol'

const states: Record<string, ToolItem['state']> = {
  inProgress: 'running',
  completed: 'done',
  failed: 'failed',
  declined: 'denied'
}

function changedLines({ kind, diff }: FileChange): Change[] {
  if (kind.type === 'add') return [{ lines: markLines('+', diff) }]
  if (kind.type === 'delete') return [{ lines: markLines('-', diff) }]
  const patch = diff.replace(/\n\nMoved to: .*$/s, '')
  try {
    return parsePatch(patch).flatMap(({ hunks }) =>
      hunks.map(({ lines }) => ({ lines: lines.filter((line) => line[0] !== '\\') }))
    )
  } catch {
    return [{ lines: patch.split('\n') }]
  }
}

function changeTitle({ path, kind: { type, move_path } }: FileChange, folder: string) {
  const name = shortPath(path, folder)
  if (move_path) return `Move ${name} to ${shortPath(move_path, folder)}`
  return `${{ add: 'Create', delete: 'Delete', update: 'Edit' }[type]} ${name}`
}

export function describeChanges(changes: FileChange[], folder: string) {
  const files = changes.map((change) => ({
    title: changeTitle(change, folder),
    parts: changedLines(change).filter(({ lines }) => lines.length)
  }))
  if (files.length === 1) {
    const [{ title, parts }] = files
    return { title: `${title}?`, detail: title, changes: parts.length ? parts : undefined }
  }
  return {
    title: files.length ? `Change ${files.length} files?` : 'Change files?',
    detail: 'ChatGPT did not say which files.',
    changes: files.length
      ? files.flatMap(({ title, parts: [first = { lines: [] }, ...rest] }) => [
          { ...first, file: title },
          ...rest
        ])
      : undefined
  }
}

export function fileLines(id: string, changes: FileChange[], state: ToolItem['state'], folder: string) {
  return changes.map(
    (change, index): ToolItem => ({
      id: `${id}-${index}`,
      kind: 'tool',
      name: change.kind.type === 'add' ? 'Write' : 'Edit',
      summary: shortPath(change.kind.move_path ?? change.path, folder),
      state,
      changes: state === 'done' ? changedLines(change) : undefined
    })
  )
}

export function toLines(item: ThreadItem, completed: boolean, folder: string): ToolItem[] {
  const { id } = item
  if (item.type === 'fileChange') return fileLines(id, item.changes, states[item.status], folder)
  if (item.type === 'commandExecution') {
    const output = item.aggregatedOutput ?? undefined
    return [{ id, kind: 'tool', name: 'Bash', summary: item.command, state: states[item.status], output }]
  }
  if (item.type === 'webSearch') {
    const state = completed ? 'done' : 'running'
    return [{ id, kind: 'tool', name: 'WebSearch', summary: item.query, state }]
  }
  if (item.type === 'mcpToolCall') {
    const text = item.result?.content.flatMap(({ text }) => text ?? []).join('\n')
    return [{
      id,
      kind: 'tool',
      name: `mcp__${item.server}__${item.tool}`,
      summary: '',
      state: states[item.status],
      output: item.error?.message ?? text
    }]
  }
  return []
}

export function messageText(item: ThreadItem) {
  return item.type === 'plan' || item.type === 'agentMessage' ? item.text : ''
}

export function suggestedQuestionItem(item: ThreadItem): ApprovalItem | undefined {
  if (item.type !== 'agentMessage' || !item.questions?.length) return
  return {
    id: randomUUID(),
    kind: 'approval',
    actionId: '',
    title: 'ChatGPT asks a question',
    detail: '',
    questions: item.questions.map(({ title, options }) => ({
      question: title,
      options: (options ?? []).map((label) => ({ label, description: '' })),
      multiSelect: false,
      allowOther: true
    })),
    blocking: false,
    answer: null
  }
}
