import { offeredModes, providerModes } from '../shared/providers'
import { agents } from './agents'
import type { AgentModel } from './agents/agent'
import { forgetSettings as forgetAntigravitySettings } from './agents/antigravity/info'
import { forgetSettings as forgetClaudeSettings } from './agents/claude/info'
import type { SavedSession } from './storage'

const FIRST_MODELS = 4

export type ReportedOptions = Options &
  Partial<Pick<SavedSession, 'folder' | 'reportedModel' | 'reportedMode'>>

export const noOptions: Options = { agent: 'claude', model: null, effort: null, mode: null }
export const defaults = { ...noOptions }

export const models: Record<Agent, AgentModel[]> = { claude: [], codex: [], antigravity: [] }

// What each agent uses without a selection, for a folder and a model.
const agentOptions = new Map<string, Options | null>()
const loading = new Set<string>()

function optionsKey({ agent, folder, model, reportedModel }: ReportedOptions) {
  return JSON.stringify([agent, folder ?? null, reportedModel ?? model])
}

function modelOf(options: ReportedOptions) {
  const { model } = options
  const reportedModel =
    options.reportedModel ?? (model === null ? agentOptions.get(optionsKey(options))?.model : null)
  const matches = models[options.agent].filter(({ value, resolvedModel }) =>
    reportedModel
      ? [value, resolvedModel].includes(reportedModel)
      : value === (model ?? 'default')
  )
  return (
    matches.find(({ value }) => value === model) ??
    matches.find(({ value }) => value !== 'default') ??
    matches[0]
  )
}

export function listedModel(options: ReportedOptions) {
  const info = modelOf(options)
  return info?.value === 'default' ? undefined : info
}

export function lacksEffort(options: ReportedOptions) {
  const info = modelOf(options)
  const levels = info?.supportedEffortLevels ?? []
  return info !== undefined && options.effort !== null && !levels.includes(options.effort)
}

function supportsAuto(agent: Agent, info?: AgentModel) {
  if (agent === 'codex') return true
  if (agent === 'antigravity') return info?.supportsAutoMode ?? true
  return info?.supportsAutoMode ?? false
}

export function modesOf(options: ReportedOptions) {
  return offeredModes(options.agent, supportsAuto(options.agent, modelOf(options)))
}

export function lacksMode(options: ReportedOptions) {
  return options.mode !== null && !modesOf(options).includes(options.mode)
}

export function shownOptions(options: ReportedOptions): ShownOptions {
  const { agent, model, effort, mode, reportedModel, reportedMode } = options
  const info = modelOf(options)
  const listed = listedModel(options)
  const own = agentOptions.get(optionsKey(options))
  const modes = offeredModes(agent, supportsAuto(agent, info))
  return {
    own,
    agent,
    model: listed?.value ?? model,
    modelName: listed?.displayName ?? reportedModel ?? model ?? own?.model ?? null,
    effort: (lacksEffort(options) ? null : effort) ?? own?.effort ?? null,
    efforts: info ? (info.supportedEffortLevels ?? null) : effort ? [effort] : [],
    mode: reportedMode ?? (lacksMode(options) ? null : mode) ?? own?.mode ?? null,
    modes
  }
}

export function listModels(agent: Agent) {
  const listed = models[agent].filter(({ value }) => value !== 'default')
  const marked = listed.some(({ overflow }) => overflow)
  return listed.map(({ value, displayName, overflow = false }, index) => ({
    value,
    name: displayName,
    extra: marked ? overflow : index >= FIRST_MODELS
  }))
}

export function offeredMode(agent: Agent, mode: string) {
  return providerModes[agent].some(({ value }) => value === mode) ? mode : null
}

export function loadAgentOptions(wanted: ReportedOptions[], onLoaded: () => void, again = false) {
  if (again) {
    forgetClaudeSettings()
    forgetAntigravitySettings()
  }
  for (const options of wanted) {
    const key = optionsKey(options)
    if (loading.has(key) || (agentOptions.has(key) && !again)) continue
    loading.add(key)
    const { agent, folder = null, model, reportedModel } = options
    agents[agent]
      .loadOptions(folder, reportedModel ?? model)
      .catch((error) => {
        console.error(error)
        return null
      })
      .then((loaded) => {
        loading.delete(key)
        agentOptions.set(key, loaded)
        onLoaded()
      })
  }
}
