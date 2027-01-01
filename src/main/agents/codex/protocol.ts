// The parts of the Codex app-server protocol that Anvil uses.

export interface Model {
  model: string
  displayName: string
  supportedReasoningEfforts: { reasoningEffort: string }[]
  defaultReasoningEffort: string
}

export interface Config {
  approval_policy: unknown
  approvals_reviewer: string | null
  sandbox_mode: 'read-only' | 'workspace-write' | 'danger-full-access' | null
  sandbox_workspace_write: { writable_roots?: string[]; network_access?: boolean } | null
  model_reasoning_effort: string | null
}

export interface Sandbox {
  type: string
  networkAccess?: unknown
  writableRoots?: string[]
}

export interface Permissions {
  approvalPolicy: unknown
  approvalsReviewer: string
  cwd: string
  collaborationMode?: { mode: string } | null
}

export interface OpenThread extends Permissions {
  thread: { id: string }
  model: string
  reasoningEffort: string | null
  sandbox: Sandbox
}

interface ThreadSettings extends Permissions {
  model: string
  sandboxPolicy: Sandbox
}

export interface Failure {
  message: string
  additionalDetails?: string | null
  codexErrorInfo?: unknown
}

export interface UserInputQuestion {
  id: string
  header: string
  question: string
  isOther: boolean
  isSecret: boolean
  options: { label: string; description: string }[] | null
}

export interface FileChange {
  path: string
  kind: { type: 'add' | 'delete' | 'update'; move_path?: string | null }
  diff: string
}

export type ThreadItem = { id: string } & (
  | {
      type: 'agentMessage'
      text: string
      questions?: { title: string; options: string[] | null }[] | null
    }
  | { type: 'plan'; text: string }
  | { type: 'commandExecution'; command: string; status: string; aggregatedOutput: string | null }
  | { type: 'fileChange'; changes: FileChange[]; status: string }
  | { type: 'webSearch'; query: string }
  | { type: 'contextCompaction' | 'collabAgentToolCall' }
  | {
      type: 'mcpToolCall'
      server: string
      tool: string
      status: string
      result: { content: { type: string; text?: string }[] } | null
      error: { message: string } | null
    }
)

export type Message = { id: number | string; params: { threadId: string; itemId: string } } & (
  | { method: 'item/started' | 'item/completed'; params: { item: ThreadItem } }
  | { method: 'item/agentMessage/delta' | 'item/plan/delta'; params: { delta: string } }
  | { method: 'error'; params: { willRetry: boolean } }
  | { method: 'turn/started'; params: { turn: { id: string } } }
  | { method: 'turn/completed'; params: { turn: { id: string; error: Failure | null } } }
  | { method: 'thread/settings/updated'; params: { threadSettings: ThreadSettings } }
  | { method: 'serverRequest/resolved'; params: { requestId: number | string } }
  | {
      method: 'item/autoApprovalReview/completed'
      params: {
        reviewId: string
        targetItemId: string | null
        review: { status: string; rationale: string | null }
        action: { type: string; target?: string; stdin?: string; permissions?: object }
      }
    }
  | {
      method: 'item/commandExecution/requestApproval'
      params: {
        kind?: string
        command?: string | null
        reason?: string | null
        networkApprovalContext?: { host: string; protocol: string } | null
        additionalPermissions?: object | null
      }
    }
  | { method: 'item/fileChange/requestApproval'; params: { reason?: string | null } }
  | {
      method: 'item/tool/requestUserInput'
      params: { questions: UserInputQuestion[]; isBlocking?: boolean }
    }
  | {
      method: 'item/permissions/requestApproval'
      params: { reason: string | null; permissions: object }
    }
  | {
      method: 'mcpServer/elicitation/request'
      params: {
        serverName: string
        message: string
        url?: string
        _meta: { codex_approval_kind?: string; tool_name?: string; tool_params?: unknown } | null
      }
    }
)

interface LimitWindow {
  usedPercent: number
  windowDurationMins: number | null
  resetsAt: number | null
}

export interface RateLimits {
  limitId: string | null
  limitName: string | null
  primary: LimitWindow | null
  secondary: LimitWindow | null
}

export interface AccountReply {
  account: { type: string; planType?: string } | null
  requiresOpenaiAuth: boolean
}

export interface SkillMetadata {
  name: string
  description?: string
  shortDescription?: string
  interface?: { shortDescription?: string }
  enabled?: boolean
}

export interface SkillsListReply {
  data: { cwd: string; skills: SkillMetadata[] }[]
}
