import { randomUUID } from 'node:crypto'
import { describeChanges, fileLines } from './items'
import type { FileChange, Message } from './protocol'

export interface Request extends Pick<ApprovalItem, 'title' | 'detail' | 'changes' | 'actionId'> {
  reason?: string | null
  deniedLines: ToolItem[]
  allow: object
  deny: object
}

function deniedLine(id: string, name: string, summary: string): ToolItem {
  return { id, kind: 'tool', name, summary, state: 'denied' }
}

// What the message asks the user. Undefined if Anvil cannot ask it.
export function toRequest(
  message: Message,
  folder: string,
  fileChanges: Map<string, FileChange[]>,
  running: Map<string, ToolItem>
): Request | undefined {
  if (message.method === 'item/commandExecution/requestApproval') {
    const { kind, itemId, command, reason, networkApprovalContext: network, additionalPermissions } =
      message.params
    const isInput = kind === 'writeStdin'
    const actionId = isInput ? randomUUID() : itemId
    const name = isInput ? 'Input' : network ? 'Network' : 'Bash'
    const address = network && `${network.protocol}://${network.host}`
    const permissions =
      additionalPermissions && `Extra permissions: ${JSON.stringify(additionalPermissions, null, 2)}`
    return {
      title: isInput
        ? 'Send this input?'
        : address ? 'Allow internet access?' : 'Run this command?',
      detail: [address ?? command, permissions].filter(Boolean).join('\n\n'),
      actionId,
      reason,
      deniedLines: [deniedLine(actionId, name, address ?? command ?? '')],
      allow: { decision: 'accept' },
      deny: { decision: 'decline' }
    }
  }
  if (message.method === 'item/fileChange/requestApproval') {
    const { itemId, reason } = message.params
    const changes = fileChanges.get(itemId) ?? []
    return {
      ...describeChanges(changes, folder),
      actionId: itemId,
      reason,
      deniedLines: fileLines(itemId, changes, 'denied', folder),
      allow: { decision: 'accept' },
      deny: { decision: 'decline' }
    }
  }
  if (message.method === 'item/permissions/requestApproval') {
    const { itemId, reason, permissions } = message.params
    return {
      title: 'Allow these permissions?',
      detail: JSON.stringify(permissions, null, 2),
      actionId: itemId,
      reason,
      deniedLines: [deniedLine(itemId, 'Permissions', JSON.stringify(permissions))],
      allow: { permissions, scope: 'turn' },
      deny: { permissions: {}, scope: 'turn' }
    }
  }
  if (message.method !== 'mcpServer/elicitation/request') return
  const { serverName, message: title, _meta } = message.params
  if (_meta?.codex_approval_kind !== 'mcp_tool_call') return
  const name = `mcp__${serverName}__${_meta.tool_name}`
  const actionId =
    [...running.values()].findLast((action) => action.name === name)?.id ?? randomUUID()
  return {
    title,
    detail: JSON.stringify(_meta.tool_params ?? {}, null, 2),
    actionId,
    deniedLines: [deniedLine(actionId, name, '')],
    allow: { action: 'accept', content: null, _meta: null },
    deny: { action: 'decline', content: null, _meta: null }
  }
}
