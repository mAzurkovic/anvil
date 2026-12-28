import type { SDKAssistantMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type {
  FileEditOutput,
  FileReadOutput,
  FileWriteOutput
} from '@anthropic-ai/claude-agent-sdk/sdk-tools'
import { relative, resolve } from 'node:path'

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

function shortPath(path: string, folder: string) {
  const full = resolve(folder, path)
  const short = relative(folder, full)
  return !short || `${short}/`.startsWith('../') ? full : short
}

export function startAction({ id, name, input }: ToolUse, folder: string): ToolItem {
  const field = summaryFields[name]
  const value = String((input as Record<string, unknown>)[field] ?? '')
  const summary = value && field.endsWith('_path') ? shortPath(value, folder) : value
  return { id, kind: 'tool', name, summary, state: 'running' }
}

function outputText({ content = '', is_error }: ToolResult) {
  const text =
    typeof content === 'string'
      ? content
      : content.flatMap((block) => (block.type === 'text' ? block.text : [])).join('\n')
  return is_error ? text.replace(/^<tool_use_error>(.*)<\/tool_use_error>$/s, '$1') : text
}

function fileChanges(path: string, result?: Partial<FileEditOutput & FileWriteOutput>): Change[] {
  if (result?.type === 'create' && result.content) {
    const lines = result.content.replace(/\r?\n$/, '').split(/\r?\n/)
    return [{ path, lines: lines.map((line) => `+${line}`) }]
  }
  return (result?.structuredPatch ?? []).map(({ lines }) => ({ path, lines }))
}

export function completeAction(action: ToolItem, block: ToolResult, result: unknown): ToolItem {
  const output = outputText(block)
  if (block.is_error) return { ...action, state: 'failed', output }
  const done: ToolItem = { ...action, state: 'done', output }
  if (action.name === 'Read') {
    const read = result as FileReadOutput | undefined
    if (read?.type === 'text') done.lines = read.file.numLines
  } else if (action.name === 'Edit' || action.name === 'Write') {
    done.changes = fileChanges(action.summary, result as FileEditOutput & FileWriteOutput)
  }
  return done
}
