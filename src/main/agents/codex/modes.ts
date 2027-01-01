import { realpathSync } from 'node:fs'
import { relative } from 'node:path'
import type { Config, Permissions, Sandbox } from './protocol'

const readOnly = { type: 'readOnly', networkAccess: false }
const workspaceWrite = {
  type: 'workspaceWrite',
  writableRoots: [],
  networkAccess: false,
  excludeTmpdirEnvVar: false,
  excludeSlashTmp: false
}

const fullAccess = { type: 'dangerFullAccess' }

export const modes: Record<
  string,
  { approvalPolicy: string; sandboxPolicy: Sandbox; approvalsReviewer: string; mode: string }
> = {
  default: {
    approvalPolicy: 'on-request',
    sandboxPolicy: readOnly,
    approvalsReviewer: 'user',
    mode: 'default'
  },
  acceptEdits: {
    approvalPolicy: 'on-request',
    sandboxPolicy: workspaceWrite,
    approvalsReviewer: 'user',
    mode: 'default'
  },
  plan: {
    approvalPolicy: 'on-request',
    sandboxPolicy: readOnly,
    approvalsReviewer: 'user',
    mode: 'plan'
  },
  auto: {
    approvalPolicy: 'on-request',
    sandboxPolicy: workspaceWrite,
    approvalsReviewer: 'auto_review',
    mode: 'default'
  },
  fullAccess: {
    approvalPolicy: 'never',
    sandboxPolicy: fullAccess,
    approvalsReviewer: 'user',
    mode: 'default'
  }
}

const sandboxTypes = {
  'read-only': 'readOnly',
  'workspace-write': 'workspaceWrite',
  'danger-full-access': 'dangerFullAccess'
}

function realPath(path: string) {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

function isInside(path: string, folder: string) {
  return !`${relative(realPath(folder), realPath(path))}/`.startsWith('../')
}

export function modeOf(
  { approvalPolicy, approvalsReviewer, cwd, collaborationMode }: Permissions,
  { type, networkAccess, writableRoots = [] }: Sandbox
) {
  if (type === 'dangerFullAccess' && approvalPolicy === 'never') return 'fullAccess'
  if (approvalPolicy !== 'on-request' || networkAccess) return 'custom'
  if (writableRoots.some((path) => !isInside(path, cwd))) return 'custom'
  const reviewer = approvalsReviewer === 'user' ? 'user' : 'auto_review'
  const match = Object.entries(modes).find(
    ([, mode]) =>
      mode.sandboxPolicy.type === type &&
      mode.approvalsReviewer === reviewer &&
      mode.mode === (collaborationMode?.mode ?? 'default')
  )
  return match?.[0] ?? 'custom'
}

export function configuredMode(config: Config, cwd: string) {
  const { approval_policy, approvals_reviewer, sandbox_mode, sandbox_workspace_write } = config
  if (!approval_policy || !sandbox_mode) return null
  const writes = sandbox_mode === 'workspace-write' ? sandbox_workspace_write : null
  const mode = modeOf(
    { approvalPolicy: approval_policy, approvalsReviewer: approvals_reviewer ?? 'user', cwd },
    {
      type: sandboxTypes[sandbox_mode],
      networkAccess: writes?.network_access,
      writableRoots: writes?.writable_roots
    }
  )
  return approvals_reviewer || ['fullAccess', 'custom'].includes(mode) ? mode : null
}
