import { randomUUID } from 'node:crypto'
import { compare, markLines, shortPath, unixLines } from '../changes'
import type { PermissionOption, ToolCall, ToolCallContent, ToolCallDiff } from './protocol'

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

function asRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function toolDiffs(content?: ToolCallContent[] | null): ToolCallDiff[] {
  return (content ?? []).filter((part): part is ToolCallDiff => part.type === 'diff')
}

function diffChanges(diffs: ToolCallDiff[], folder: string): Change[] {
  return diffs.flatMap(({ path, oldText, newText }) => {
    const file = diffs.length > 1 ? shortPath(path, folder) : undefined
    const parts = (oldText == null ? [{ lines: markLines('+', newText) }] : compare(unixLines(oldText), newText))
      .filter(({ lines }) => lines.length)
    return file && parts.length ? [{ ...parts[0], file }, ...parts.slice(1)] : parts
  })
}

function toolName(call: ToolCall): string {
  const diffs = toolDiffs(call.content)
  if (call.kind === 'edit' && diffs.length === 1 && diffs[0].oldText == null) return 'Write'
  if (call.kind && kindNames[call.kind]) return kindNames[call.kind]
  return call.name?.trim() || call.title?.trim() || 'Tool'
}

function toolSummary(call: ToolCall, folder: string): string {
  const diffs = toolDiffs(call.content)
  if (diffs.length) return shortPath(diffs[0].path, folder)
  if (call.locations?.length) return shortPath(call.locations[0].path, folder)
  const input = asRecord(call.rawInput)
  const path = input?.path ?? input?.file_path
  if (typeof path === 'string' && path) return shortPath(path, folder)
  const command = input?.command ?? input?.query ?? input?.pattern
  if (typeof command === 'string' && command) return command
  const name = toolName(call)
  return call.title && call.title !== name ? call.title : ''
}

function toolOutput(call: ToolCall): string | undefined {
  const texts = (call.content ?? []).flatMap((part) =>
    part.type === 'content' && part.content.type === 'text' && part.content.text ? part.content.text : []
  )
  if (texts.length) return texts.join('\n')
  if (typeof call.rawOutput === 'string' && call.rawOutput) return call.rawOutput
  const out = asRecord(call.rawOutput)
  return typeof out?.output === 'string' ? out.output : typeof out?.error === 'string' ? out.error : undefined
}

export function mergeToolCall(previous: ToolCall | undefined, update: ToolCall): ToolCall {
  return {
    ...previous,
    ...update,
    title: update.title ?? previous?.title,
    name: update.name ?? previous?.name,
    kind: update.kind ?? previous?.kind,
    status: update.status ?? previous?.status,
    content: update.content ?? previous?.content,
    locations: update.locations ?? previous?.locations,
    rawInput: update.rawInput ?? previous?.rawInput,
    rawOutput: update.rawOutput ?? previous?.rawOutput
  }
}

export function toToolItem(call: ToolCall, folder: string, denied = false): ToolItem {
  const diffs = toolDiffs(call.content)
  const changes = diffs.length ? diffChanges(diffs, folder) : undefined
  const description = asRecord(call.rawInput)?.description
  return {
    id: call.toolCallId,
    kind: 'tool',
    name: toolName(call),
    summary: toolSummary(call, folder),
    description: typeof description === 'string' ? description : undefined,
    state: denied ? 'denied' : (states[call.status ?? 'in_progress'] ?? 'running'),
    changes: changes?.length ? changes : undefined,
    output: toolOutput(call)
  }
}

function optionOutcome(options: PermissionOption[], kinds: PermissionOption['kind'][], fallback?: PermissionOption) {
  const option = kinds.map((kind) => options.find((item) => item.kind === kind)).find(Boolean) ?? fallback
  return option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : { outcome: { outcome: 'cancelled' } }
}

export const allowOutcome = (options: PermissionOption[]) =>
  optionOutcome(options, ['allow_once', 'allow_always'], options[0])

export function createPermission(call: ToolCall, options: PermissionOption[], folder: string) {
  const diffs = toolDiffs(call.content)
  const name = toolName(call)
  const summary = toolSummary(call, folder)
  const actionId = call.toolCallId || randomUUID()
  const described = diffs.length
    ? {
        title:
          diffs.length === 1
            ? `${diffs[0].oldText == null ? 'Create' : 'Edit'} ${shortPath(diffs[0].path, folder)}?`
            : `Change ${diffs.length} files?`,
        detail: '',
        changes: diffChanges(diffs, folder)
      }
    : name === 'Bash' || call.kind === 'execute'
      ? { title: 'Run this command?', detail: summary || call.title || '' }
      : {
          title: call.title ? `${call.title.replace(/\?$/, '')}?` : `Allow ${name}?`,
          detail:
            call.rawInput === undefined
              ? summary
              : typeof call.rawInput === 'string'
                ? call.rawInput
                : JSON.stringify(call.rawInput, null, 2)
        }
  return {
    item: { id: randomUUID(), kind: 'approval' as const, actionId, ...described, answer: null },
    deniedLine: { id: actionId, kind: 'tool' as const, name, summary, state: 'denied' as const },
    allow: allowOutcome(options),
    deny: optionOutcome(options, ['reject_once', 'reject_always'], options.at(-1)),
    cancelled: { outcome: { outcome: 'cancelled' } }
  }
}

export type PermissionDecision = ReturnType<typeof createPermission>
