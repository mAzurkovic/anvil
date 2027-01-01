import { capitalize } from './text'

export interface ModeChoice {
  value: string
  name: string
  description: string
}

export const providerModes: Record<Agent, ModeChoice[]> = {
  claude: [
    { value: 'default', name: 'Ask', description: 'Ask before edits and commands.' },
    { value: 'acceptEdits', name: 'Accept edits', description: 'Allow file edits without asking.' },
    { value: 'plan', name: 'Plan', description: 'Plan before making changes.' },
    { value: 'auto', name: 'Auto', description: 'Automatically decide if actions run.' }
  ],
  codex: [
    {
      value: 'default',
      name: 'Ask',
      description: 'Run in read-only sandbox; ask before edits and commands.'
    },
    {
      value: 'acceptEdits',
      name: 'Accept edits',
      description: 'Allow edits and commands in the folder.'
    },
    { value: 'plan', name: 'Plan', description: 'Plan before making changes.' },
    { value: 'auto', name: 'Auto', description: 'Automatically decide if actions run.' },
    {
      value: 'fullAccess',
      name: 'Full access',
      description: 'Run all commands without restrictions.'
    }
  ],
  antigravity: [
    {
      value: 'default',
      name: 'Request Review',
      description: 'Run commands in sandbox; ask before sensitive operations.'
    },
    { value: 'auto', name: 'Auto', description: 'Automatically decide if commands run.' },
    { value: 'turbo', name: 'Turbo', description: 'Run all commands without restrictions.' }
  ]
}

const reportedModes: Record<Agent, Record<string, string>> = {
  claude: { bypassPermissions: 'Bypass permissions' },
  codex: { custom: 'Custom' },
  antigravity: { 'accept-edits': 'Accept edits', plan: 'Plan', custom: 'Custom' }
}

const effortNames: Record<Agent, Record<string, string>> = {
  claude: { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' },
  codex: {
    none: 'None',
    minimal: 'Minimal',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'Extra high'
  },
  antigravity: {
    none: 'None',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'Extra',
    extra: 'Extra',
    max: 'Max'
  }
}

export function offeredModes(agent: Agent, supportsAutoMode: boolean) {
  return providerModes[agent]
    .filter(({ value }) => value !== 'auto' || supportsAutoMode)
    .map(({ value }) => value)
}

export function modeInfo(agent: Agent, mode: string) {
  return providerModes[agent].find(({ value }) => value === mode)
}

export function modeName(agent: Agent, mode: string) {
  return modeInfo(agent, mode)?.name ?? reportedModes[agent][mode] ?? mode
}

export function effortName(agent: Agent, effort: string) {
  return effortNames[agent][effort] ?? capitalize(effort)
}
