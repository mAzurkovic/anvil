import type { AgentEvent, AgentModel, AgentProcess, StartOptions } from './agent'
import { complete as completeAntigravity } from './antigravity/completions'
import * as antigravity from './antigravity/info'
import { start as startAntigravity } from './antigravity/session'
import { complete as completeClaude } from './claude/completions'
import * as claude from './claude/info'
import { start as startClaude } from './claude/session'
import { complete as completeCodex } from './codex/completions'
import * as codex from './codex/info'
import { start as startCodex } from './codex/session'

interface Provider {
  name: string
  start(options: StartOptions, onEvent: (event: AgentEvent) => void): AgentProcess
  loadModels(): Promise<AgentModel[]>
  // What the agent uses without a selection. Null if the agent does not say it.
  loadOptions(folder: string | null, model: string | null): Promise<Options | null>
  loadUsage(): Promise<PlanUsage>
  complete(folder: string | undefined, word: string, canAskSideQuestion: boolean): Promise<Completion[]>
}

export const agents: Record<Agent, Provider> = {
  claude: { name: 'Claude', start: startClaude, complete: completeClaude, ...claude },
  codex: { name: 'ChatGPT', start: startCodex, complete: completeCodex, ...codex },
  antigravity: { name: 'Antigravity', start: startAntigravity, complete: completeAntigravity, ...antigravity }
}
