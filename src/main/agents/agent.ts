import type { UUID } from 'node:crypto'

export type AgentEvent =
  | { type: 'started'; resumeId: string; model: string; mode: string }
  | { type: 'mode'; mode: string }
  | { type: 'refused'; model: string; effort: string | null; mode: string }
  | { type: 'item'; item: Item }
  | { type: 'turnEnd'; more: boolean }
  | { type: 'suggestion'; text: string }
  | { type: 'activity'; text: string | null }
  | { type: 'background'; tasks: string[] }
  | { type: 'closed'; takenBack?: string[] }

export interface StartOptions {
  folder: string
  resumeId: string | null
  options: Pick<Options, 'model' | 'effort' | 'mode'>
}

// The conversation of one session with its agent.
export interface AgentProcess {
  send(id: UUID, text: string, pictures: Uint8Array[]): void
  askSideQuestion?(question: string): Promise<string>
  answer(itemId: string, allow: boolean, answers?: Record<string, string>): void
  // Returns what the agent uses in place of the patch, if the agent says it.
  change(patch: Partial<Options>): Promise<Partial<Options>>
  stop(): void
  close(): void
}

export interface AgentModel {
  value: string
  displayName: string
  resolvedModel?: string
  supportsAutoMode?: boolean
  supportedEffortLevels?: string[]
  overflow?: boolean
}

export const noPlan: PlanUsage = { plan: null, session: null, limits: [], extra: null }
