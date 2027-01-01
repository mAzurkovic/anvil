import { randomUUID } from 'node:crypto'
import { shortPath } from '../changes'
import { diffChanges, toolDiffs, toolName, toolSummary } from './items'
import type { PermissionOption, ToolCall } from './protocol'

export interface PermissionDecision {
  item: ApprovalItem
  deniedLine: ToolItem
  allow: object
  deny: object
  cancelled: object
}

export function pickOption(
  options: PermissionOption[],
  preferred: PermissionOption['kind'][]
): PermissionOption | undefined {
  for (const kind of preferred) {
    const found = options.find((option) => option.kind === kind)
    if (found) return found
  }
  return undefined
}

export function allowResponse(options: PermissionOption[]) {
  const option = pickOption(options, ['allow_once', 'allow_always']) ?? options[0]
  return option
    ? { outcome: { outcome: 'selected', optionId: option.optionId } }
    : { outcome: { outcome: 'cancelled' } }
}

export function denyResponse(options: PermissionOption[]) {
  const option = pickOption(options, ['reject_once', 'reject_always']) ?? options.at(-1)
  return option
    ? { outcome: { outcome: 'selected', optionId: option.optionId } }
    : { outcome: { outcome: 'cancelled' } }
}

function describeApproval(call: ToolCall, folder: string) {
  const diffs = toolDiffs(call.content)
  if (diffs.length) {
    const changes = diffChanges(diffs, folder)
    const title =
      diffs.length === 1
        ? `${diffs[0].oldText == null ? 'Create' : 'Edit'} ${shortPath(diffs[0].path, folder)}?`
        : `Change ${diffs.length} files?`
    return { title, detail: '', changes: changes.length ? changes : undefined }
  }
  const name = toolName(call)
  const summary = toolSummary(call, folder)
  if (name === 'Bash' || call.kind === 'execute') {
    return { title: 'Run this command?', detail: summary || call.title || '' }
  }
  const detail =
    call.rawInput !== undefined
      ? typeof call.rawInput === 'string'
        ? call.rawInput
        : JSON.stringify(call.rawInput, null, 2)
      : summary
  return { title: call.title ? `${call.title.replace(/\?$/, '')}?` : `Allow ${name}?`, detail }
}

export function createPermission(
  call: ToolCall,
  options: PermissionOption[],
  folder: string
): PermissionDecision {
  const { title, detail, changes } = describeApproval(call, folder)
  const actionId = call.toolCallId || randomUUID()
  return {
    item: {
      id: randomUUID(),
      kind: 'approval',
      actionId,
      title,
      detail,
      changes,
      answer: null
    },
    deniedLine: {
      id: actionId,
      kind: 'tool',
      name: toolName(call),
      summary: toolSummary(call, folder),
      state: 'denied'
    },
    allow: allowResponse(options),
    deny: denyResponse(options),
    cancelled: { outcome: { outcome: 'cancelled' } }
  }
}
