import { compare, markLines, shortPath, unixLines } from '../changes'
import type { ToolCall, ToolCallContent, ToolCallDiff } from './protocol'

const states: Record<string, ToolItem['state']> = {
  pending: 'running',
  in_progress: 'running',
  completed: 'done',
  failed: 'failed'
}

const kindNames: Record<string, string> = {
  read: 'Read',
  edit: 'Edit',
  delete: 'Edit',
  move: 'Edit',
  search: 'Grep',
  execute: 'Bash',
  fetch: 'WebFetch'
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

export function diffChanges(diffs: ToolCallDiff[], folder: string): Change[] {
  return diffs.flatMap(({ path, oldText, newText }) => {
    const file = diffs.length > 1 ? shortPath(path, folder) : undefined
    const parts =
      oldText === null || oldText === undefined
        ? [{ lines: markLines('+', newText) }]
        : compare(unixLines(oldText), newText)
    const nonEmpty = parts.filter(({ lines }) => lines.length)
    if (!nonEmpty.length) return []
    return file ? [{ ...nonEmpty[0], file }, ...nonEmpty.slice(1)] : nonEmpty
  })
}

export function toolDiffs(content?: ToolCallContent[] | null): ToolCallDiff[] {
  return (content ?? []).filter((part): part is ToolCallDiff => part.type === 'diff')
}

export function toolName(call: ToolCall): string {
  const diffs = toolDiffs(call.content)
  if (call.kind === 'edit' && diffs.length === 1 && diffs[0].oldText == null) return 'Write'
  if (call.kind && kindNames[call.kind]) return kindNames[call.kind]
  const raw = call.name?.trim()
  if (raw) {
    if (raw.startsWith('mcp__')) return raw
    if (/^(read_file|view_file)$/i.test(raw)) return 'Read'
    if (/^(write_file|write_to_file)$/i.test(raw)) return 'Write'
    if (/^(edit_file|replace_file_content|multi_replace_file_content)$/i.test(raw)) return 'Edit'
    if (/^(run_command|bash|shell)$/i.test(raw)) return 'Bash'
    if (/^(grep_search|grep)$/i.test(raw)) return 'Grep'
    if (/^(find_by_name|glob)$/i.test(raw)) return 'Glob'
    if (/^(search_web|web_search)$/i.test(raw)) return 'WebSearch'
    return raw
  }
  return call.title?.trim() || 'Tool'
}

export function toolSummary(call: ToolCall, folder: string): string {
  const diffs = toolDiffs(call.content)
  if (diffs.length) return shortPath(diffs[0].path, folder)
  if (call.locations?.length) return shortPath(call.locations[0].path, folder)
  const input = asRecord(call.rawInput)
  const path = input?.path ?? input?.file_path ?? input?.Path ?? input?.TargetFile
  if (typeof path === 'string' && path) return shortPath(path, folder)
  const command = input?.command ?? input?.CommandLine
  if (typeof command === 'string' && command) return command
  const query = input?.query ?? input?.pattern ?? input?.Query
  if (typeof query === 'string' && query) return query
  const name = toolName(call)
  return call.title && call.title !== name ? call.title : ''
}

function toolOutput(call: ToolCall): string | undefined {
  const texts = (call.content ?? [])
    .filter((part): part is { type: 'content'; content: { type: string; text?: string } } => part.type === 'content')
    .flatMap(({ content }) => (content.type === 'text' && content.text ? content.text : []))
  if (texts.length) return texts.join('\n')
  if (typeof call.rawOutput === 'string' && call.rawOutput) return call.rawOutput
  const out = asRecord(call.rawOutput)
  if (typeof out?.output === 'string') return out.output
  if (typeof out?.error === 'string') return out.error
  return undefined
}

export function mergeToolCall(previous: ToolCall | undefined, update: ToolCall): ToolCall {
  return {
    ...previous,
    ...update,
    title: update.title ?? previous?.title,
    name: update.name ?? previous?.name,
    kind: update.kind ?? previous?.kind,
    status: update.status ?? previous?.status,
    content: update.content !== undefined && update.content !== null ? update.content : previous?.content,
    locations:
      update.locations !== undefined && update.locations !== null
        ? update.locations
        : previous?.locations,
    rawInput: update.rawInput !== undefined ? update.rawInput : previous?.rawInput,
    rawOutput: update.rawOutput !== undefined ? update.rawOutput : previous?.rawOutput
  }
}

export function toToolItem(call: ToolCall, folder: string, denied = false): ToolItem {
  const state = denied ? 'denied' : (states[call.status ?? 'in_progress'] ?? 'running')
  const diffs = toolDiffs(call.content)
  const changes = diffs.length ? diffChanges(diffs, folder) : undefined
  const input = asRecord(call.rawInput)
  const description = typeof input?.description === 'string' ? input.description : undefined
  return {
    id: call.toolCallId,
    kind: 'tool',
    name: toolName(call),
    summary: toolSummary(call, folder),
    description,
    state,
    changes: changes?.length ? changes : undefined,
    output: toolOutput(call)
  }
}
