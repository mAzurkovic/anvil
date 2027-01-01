import type { SDKAssistantMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type {
  AskUserQuestionInput,
  AskUserQuestionOutput,
  BashInput,
  FileEditOutput,
  FileReadOutput,
  FileWriteOutput,
  NotebookEditOutput
} from '@anthropic-ai/claude-agent-sdk/sdk-tools'
import { structuredPatch } from 'diff'
import { relative, resolve } from 'node:path'

const COMPARE_TIMEOUT_MS = 1000

type ToolUse = Extract<SDKAssistantMessage['message']['content'][number], { type: 'tool_use' }>
type ToolResult = Extract<
  Exclude<SDKUserMessage['message']['content'], string>[number],
  { type: 'tool_result' }
>

const summaryFields: Record<string, string> = {
  Read: 'file_path',
  Edit: 'file_path',
  Write: 'file_path',
  NotebookEdit: 'notebook_path',
  Grep: 'pattern',
  Glob: 'pattern',
  WebSearch: 'query',
  Bash: 'command'
}

export function shortPath(path: string, folder: string) {
  const full = resolve(folder, path)
  const short = relative(folder, full)
  return !short || `${short}/`.startsWith('../') ? full : short
}

export function summarize(name: string, input: Record<string, unknown>, folder: string) {
  if (name === 'AskUserQuestion') {
    const { questions } = input as unknown as AskUserQuestionInput
    return questions.map(({ question }) => question).join(' ')
  }
  const field = summaryFields[name]
  const value = String(input[field] ?? '')
  return value && field.endsWith('_path') ? shortPath(value, folder) : value
}

export function startAction({ id, name, input }: ToolUse, folder: string): ToolItem {
  const summary = summarize(name, input as Record<string, unknown>, folder)
  const description = name === 'Bash' ? (input as Partial<BashInput>).description : undefined
  return { id, kind: 'tool', name, summary, description, state: 'running' }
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

function outputText({ content = '', is_error }: ToolResult) {
  const text =
    typeof content === 'string'
      ? content
      : content.flatMap((block) => (block.type === 'text' ? block.text : [])).join('\n')
  return is_error ? text.replace(/^<tool_use_error>(.*)<\/tool_use_error>$/s, '$1') : text
}

function fileChanges(result?: Partial<FileEditOutput & FileWriteOutput>): Change[] {
  if (result?.type === 'create' && result.content) {
    return [{ lines: markLines('+', result.content) }]
  }
  return (result?.structuredPatch ?? []).flatMap(({ lines }) => (lines ? { lines } : []))
}

function notebookChanges(result?: NotebookEditOutput) {
  if (!result) return []
  const { old_source = '', new_source, edit_mode } = result
  return compare(unixLines(old_source), edit_mode === 'delete' ? '' : new_source)
}

export function completeAction(action: ToolItem, block: ToolResult, result: unknown): ToolItem {
  const output = outputText(block)
  if (block.is_error) return { ...action, state: 'failed', output }
  const done: ToolItem = { ...action, state: 'done', output }
  if (action.name === 'AskUserQuestion') {
    const { answers = {} } = (result ?? {}) as Partial<AskUserQuestionOutput>
    const lines = Object.entries(answers).map(([question, answer]) => `${question} ${answer}`)
    if (lines.length) return { ...done, summary: lines.join('\n'), output: undefined }
  } else if (action.name === 'Read') {
    const read = result as FileReadOutput | undefined
    if (read?.type === 'text') done.lines = read.file.numLines
  } else if (action.name === 'Edit' || action.name === 'Write') {
    done.changes = fileChanges(result as FileEditOutput & FileWriteOutput)
  } else if (action.name === 'NotebookEdit') {
    done.changes = notebookChanges(result as NotebookEditOutput | undefined)
  }
  return done
}
