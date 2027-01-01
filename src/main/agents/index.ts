import type { AgentEvent, AgentModel, AgentProcess, StartOptions } from './agent'
import { complete as completeAntigravity } from './antigravity/completions'
import { AntigravityMissing, AntigravitySignedOut } from './antigravity/connection'
import * as antigravity from './antigravity/info'
import { start as startAntigravity } from './antigravity/session'
import { complete as completeClaude } from './claude/completions'
import * as claude from './claude/info'
import { start as startClaude } from './claude/session'
import { complete as completeCodex } from './codex/completions'
import { CodexMissing } from './codex/connection'
import * as codex from './codex/info'
import { start as startCodex } from './codex/session'

interface Provider {
  name: string
  defaultAutoMode: boolean
  supportsSideQuestions?: boolean
  reportEmptyModels?: boolean
  start(options: StartOptions, onEvent: (event: AgentEvent) => void): AgentProcess
  loadModels(): Promise<AgentModel[]>
  loadOptions(folder: string | null, model: string | null): Promise<Options | null>
  forgetSettings?(): void
  classifyProblem?(error: unknown): AgentProblem | null
  loadUsage(): Promise<PlanUsage>
  complete(folder: string | undefined, word: string, canAskSideQuestion: boolean): Promise<Completion[]>
}

export const agents: Record<Agent, Provider> = {
  claude: {
    name: 'Claude',
    defaultAutoMode: false,
    supportsSideQuestions: true,
    start: startClaude,
    complete: completeClaude,
    classifyProblem: (error) =>
      error instanceof Error && error.message.includes('cannot find Claude Code') ? 'missing' : null,
    ...claude
  },
  codex: {
    name: 'ChatGPT',
    defaultAutoMode: true,
    reportEmptyModels: true,
    start: startCodex,
    complete: completeCodex,
    classifyProblem: (error) => (error instanceof CodexMissing ? 'missing' : 'failed'),
    ...codex
  },
  antigravity: {
    name: 'Antigravity',
    defaultAutoMode: true,
    reportEmptyModels: true,
    start: startAntigravity,
    complete: completeAntigravity,
    classifyProblem: (error) =>
      error instanceof AntigravityMissing
        ? 'missing'
        : error instanceof AntigravitySignedOut
          ? 'signedOut'
          : 'failed',
    ...antigravity
  }
}
