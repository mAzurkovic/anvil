import { capitalize } from './text'

export const agentIds: readonly Agent[] = ['claude', 'codex', 'antigravity']
export const defaultAgent: Agent = agentIds[0]

export const providerPrograms: Record<Agent, string> = {
  claude: 'claude',
  codex: 'codex',
  antigravity: 'agy'
}

export function perAgent<T>(create: (agent: Agent) => T): Record<Agent, T> {
  return Object.fromEntries(agentIds.map((agent) => [agent, create(agent)])) as Record<Agent, T>
}

export const inlineCommandPrefixes: Partial<Record<Agent, string>> = {
  codex: '$'
}

const defaultModelProviders = new Set<Agent>(['claude'])

export function hasDefaultModelRow(agent: Agent) {
  return defaultModelProviders.has(agent)
}

export const providerModes: Record<Agent, { value: string; name: string }[]> = {
  claude: [
    { value: 'default', name: 'Ask' },
    { value: 'acceptEdits', name: 'Accept edits' },
    { value: 'plan', name: 'Plan' },
    { value: 'auto', name: 'Auto' }
  ],
  codex: [
    { value: 'default', name: 'Ask' },
    { value: 'acceptEdits', name: 'Accept edits' },
    { value: 'plan', name: 'Plan' },
    { value: 'auto', name: 'Auto' },
    { value: 'fullAccess', name: 'Full access' }
  ],
  antigravity: [
    { value: 'default', name: 'Request Review' },
    { value: 'auto', name: 'Auto' },
    { value: 'turbo', name: 'Turbo' }
  ]
}

const reportedModes: Record<Agent, Record<string, string>> = {
  claude: { bypassPermissions: 'Bypass permissions' },
  codex: { custom: 'Custom' },
  antigravity: { 'accept-edits': 'Accept edits', plan: 'Plan', custom: 'Custom' }
}

const effortNames: Record<Agent, Record<string, string>> = {
  claude: { xhigh: 'Extra high' },
  codex: { xhigh: 'Extra high' },
  antigravity: { xhigh: 'Extra', extra: 'Extra' }
}

export function offeredModes(agent: Agent, supportsAutoMode: boolean) {
  return providerModes[agent]
    .filter(({ value }) => value !== 'auto' || supportsAutoMode)
    .map(({ value }) => value)
}

export function modeName(agent: Agent, mode: string) {
  return providerModes[agent].find(({ value }) => value === mode)?.name ?? reportedModes[agent][mode] ?? mode
}

export function effortName(agent: Agent, effort: string) {
  return effortNames[agent][effort] ?? capitalize(effort)
}
