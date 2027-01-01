import { capitalize } from '../../../shared/text'
import { dataFolder } from '../../environment'
import { noPlan, type AgentModel } from '../agent'
import {
  AntigravitySignedOut,
  ask,
  AUTH_REQUIRED,
  Refusal,
  runCommand,
  type Connection
} from './connection'
import type {
  ConfigOption,
  ConfigSelectOption,
  SessionReply,
  UsageBucket,
  UsageData
} from './protocol'

export interface SessionSnapshot {
  model: string | null
  effort: string | null
  mode: string | null
  models: ConfigSelectOption[]
  efforts: ConfigSelectOption[]
  modes: string[]
}

export function flattenSelectOptions(option?: ConfigOption): ConfigSelectOption[] {
  if (!option || option.type !== 'select' || !option.options) return []
  return option.options.flatMap((entry) => ('options' in entry ? entry.options : [entry]))
}

export function findConfig(options: ConfigOption[] | null | undefined, id: string) {
  return options?.find((option) => option.id === id || option.category === id)
}

export function extractSnapshot(reply: SessionReply): SessionSnapshot {
  const modelOption = findConfig(reply.configOptions, 'model')
  const effortOption = findConfig(reply.configOptions, 'thought_level')
  const modeOption = findConfig(reply.configOptions, 'mode')
  const models = modelOption
    ? flattenSelectOptions(modelOption)
    : (reply.models?.availableModels ?? []).map(({ modelId, name, description }) => ({
        value: modelId,
        name,
        description
      }))
  const efforts = flattenSelectOptions(effortOption)
  const modeIds = reply.modes?.availableModes?.map(({ id }) => id) ??
    flattenSelectOptions(modeOption).map(({ value }) => value)
  const model =
    (typeof modelOption?.currentValue === 'string' ? modelOption.currentValue : null) ??
    reply.models?.currentModelId ??
    null
  const effort =
    typeof effortOption?.currentValue === 'string' ? effortOption.currentValue : null
  const mode =
    reply.modes?.currentModeId ??
    (typeof modeOption?.currentValue === 'string' ? modeOption.currentValue : null)
  return { model, effort, mode, models, efforts, modes: modeIds }
}

const cachedOptions = new Map<string, Options>()

export function forgetSettings() {
  cachedOptions.clear()
}

function cacheKey(folder: string | null, model: string | null) {
  return JSON.stringify([folder, model])
}

async function openTempSession(antigravity: Connection, cwd: string) {
  try {
    return await antigravity.request<SessionReply>('session/new', { cwd, mcpServers: [] })
  } catch (error) {
    if (error instanceof Refusal && error.code === AUTH_REQUIRED) {
      throw new AntigravitySignedOut()
    }
    throw error
  }
}

async function closeTempSession(antigravity: Connection, sessionId?: string) {
  if (!sessionId) return
  await antigravity.request('session/close', { sessionId }).catch(() => {})
}

export function loadModels(): Promise<AgentModel[]> {
  return ask(async (antigravity) => {
    const reply = await openTempSession(antigravity, dataFolder)
    const { sessionId } = reply
    try {
      const initial = extractSnapshot(reply)
      const supportsAutoMode = initial.modes.length ? initial.modes.includes('auto') : true
      const byModel = new Map<string, { efforts: string[]; defaultEffort: string | null }>()
      if (initial.model) {
        byModel.set(initial.model, {
          efforts: initial.efforts.map(({ value }) => value),
          defaultEffort: initial.effort
        })
        cachedOptions.set(cacheKey(null, null), {
          agent: 'antigravity',
          model: initial.model,
          effort: initial.effort,
          mode: initial.mode
        })
        cachedOptions.set(cacheKey(null, initial.model), {
          agent: 'antigravity',
          model: initial.model,
          effort: initial.effort,
          mode: initial.mode
        })
      }
      if (sessionId && initial.models.length > 1) {
        for (const entry of initial.models) {
          if (byModel.has(entry.value)) continue
          try {
            const updated = await antigravity.request<{ configOptions?: ConfigOption[] }>(
              'session/set_config_option',
              { sessionId, configId: 'model', value: entry.value }
            )
            const snap = extractSnapshot({ configOptions: updated.configOptions, modes: reply.modes })
            byModel.set(entry.value, {
              efforts: snap.efforts.map(({ value }) => value),
              defaultEffort: snap.effort
            })
            cachedOptions.set(cacheKey(null, entry.value), {
              agent: 'antigravity',
              model: entry.value,
              effort: snap.effort,
              mode: initial.mode
            })
          } catch {
            // Keep loading remaining models if one cannot be selected.
          }
        }
      }
      return initial.models.map(({ value, name }) => {
        const info = byModel.get(value)
        const levels = info?.efforts
        return {
          value,
          displayName: name,
          supportsAutoMode,
          supportedEffortLevels: levels?.length ? levels : undefined
        }
      })
    } finally {
      await closeTempSession(antigravity, sessionId)
    }
  })
}

export async function loadOptions(
  folder: string | null,
  model: string | null
): Promise<Options | null> {
  const key = cacheKey(folder, model)
  const existing = cachedOptions.get(key)
  if (existing) return existing
  if (folder !== null) {
    const generic = cachedOptions.get(cacheKey(null, model))
    if (generic) return generic
  }
  return ask(async (antigravity) => {
    const reply = await openTempSession(antigravity, folder ?? dataFolder)
    const { sessionId } = reply
    try {
      let snap = extractSnapshot(reply)
      if (sessionId && model && model !== snap.model) {
        const updated = await antigravity
          .request<{ configOptions?: ConfigOption[] }>('session/set_config_option', {
            sessionId,
            configId: 'model',
            value: model
          })
          .catch(() => null)
        if (updated?.configOptions) {
          snap = extractSnapshot({ configOptions: updated.configOptions, modes: reply.modes })
        }
      }
      const loaded: Options = {
        agent: 'antigravity',
        model: model ?? snap.model,
        effort: snap.effort,
        mode: snap.mode
      }
      cachedOptions.set(key, loaded)
      return loaded
    } finally {
      await closeTempSession(antigravity, sessionId)
    }
  })
}

function windowName(bucket: UsageBucket) {
  const raw = (bucket.window ?? bucket.name ?? bucket.id ?? '').toLowerCase()
  if (/^(5h|five_hour|5_hour|5-hour|session)$/.test(raw) || raw.includes('5h') || raw.includes('5-hour')) {
    return '5 hours'
  }
  if (/^(weekly|week|7d|seven_day|7_day)$/.test(raw) || raw.includes('week')) return 'Week'
  if (/^(daily|day|24h)$/.test(raw) || raw.includes('day')) return 'Day'
  return bucket.name ?? (bucket.window ? capitalize(bucket.window.replaceAll('_', ' ')) : 'Limit')
}

function usedPercent(bucket: UsageBucket): number | null {
  const clamp = (value: number) => Math.round(Math.min(100, Math.max(0, value)))
  if (typeof bucket.remaining_fraction === 'number') return clamp((1 - bucket.remaining_fraction) * 100)
  if (typeof bucket.used_fraction === 'number') return clamp(bucket.used_fraction * 100)
  if (typeof bucket.used_percent === 'number') return clamp(bucket.used_percent)
  if (typeof bucket.remaining_percent === 'number') return clamp(100 - bucket.remaining_percent)
  return null
}

function windowOrder(name: string) {
  if (name === '5 hours') return 0
  if (name === 'Day') return 1
  if (name === 'Week') return 2
  return 3
}

export async function loadUsage(): Promise<PlanUsage> {
  const output = await runCommand(['usage', '--json'])
  const parsed = JSON.parse(output) as { command?: { data?: UsageData }; data?: UsageData } & UsageData
  const data = parsed.command?.data ?? parsed.data ?? parsed
  const groups = data.groups ?? []
  const multiple = groups.length > 1
  const limits: Limit[] = []
  let session: number | null = null

  for (const group of groups) {
    const sorted = [...(group.buckets ?? [])].sort(
      (a, b) => windowOrder(windowName(a)) - windowOrder(windowName(b))
    )
    for (const bucket of sorted) {
      const percent = usedPercent(bucket)
      if (percent === null) continue
      const period = windowName(bucket)
      if (session === null) session = percent
      const name = multiple && group.name ? `${period}, ${group.name}` : period
      limits.push({
        name,
        percent,
        resetsAt: bucket.reset_time ?? bucket.resets_at ?? bucket.resetsAt ?? null
      })
    }
  }

  const extra =
    data.extra ??
    (data.credits?.balance !== undefined
      ? [data.credits.label, String(data.credits.balance)].filter(Boolean).join(': ')
      : null)

  if (!limits.length && !extra) return noPlan
  return {
    plan: data.plan ? capitalize(data.plan.replaceAll('_', ' ')) : null,
    session,
    limits,
    extra
  }
}
