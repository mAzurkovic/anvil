import { capitalize } from '../../../shared/text'
import { dataFolder } from '../../environment'
import { noPlan, type AgentModel } from '../agent'
import { rememberCommands, warmCommands } from './completions'
import { AntigravitySignedOut, ask, AUTH_REQUIRED, Refusal, runCommand, type Connection } from './connection'
import type { ConfigOption, ConfigSelectOption, Message, SessionReply, SessionUpdate, UsageBucket, UsageData } from './protocol'

function selectOptions(option?: ConfigOption): ConfigSelectOption[] {
  if (!option || option.type !== 'select' || !option.options) return []
  return option.options.flatMap((entry) => ('options' in entry ? entry.options : [entry]))
}

function configOf(options: ConfigOption[] | null | undefined, id: string) {
  return options?.find((option) => option.id === id || option.category === id)
}

export function extractSnapshot(reply: SessionReply) {
  const modelOption = configOf(reply.configOptions, 'model')
  const effortOption = configOf(reply.configOptions, 'thought_level')
  const modeOption = configOf(reply.configOptions, 'mode')
  const models = modelOption
    ? selectOptions(modelOption)
    : (reply.models?.availableModels ?? []).map(({ modelId, name }) => ({ value: modelId, name }))
  const efforts = selectOptions(effortOption).map(({ value }) => value)
  const modes =
    reply.modes?.availableModes?.map(({ id }) => id) ?? selectOptions(modeOption).map(({ value }) => value)
  return {
    model: (typeof modelOption?.currentValue === 'string' ? modelOption.currentValue : null) ?? reply.models?.currentModelId ?? null,
    effort: typeof effortOption?.currentValue === 'string' ? effortOption.currentValue : null,
    mode: reply.modes?.currentModeId ?? (typeof modeOption?.currentValue === 'string' ? modeOption.currentValue : null),
    models,
    efforts,
    modes
  }
}

const cachedOptions = new Map<string, Options>()

export function forgetSettings() {
  cachedOptions.clear()
}

async function withTempSession<T>(cwd: string, run: (antigravity: Connection, reply: SessionReply) => Promise<T>) {
  const onMessage = (message: Message) => {
    if (message.method !== 'session/update') return
    const update = (message.params as { update?: SessionUpdate } | undefined)?.update
    if (update?.sessionUpdate === 'available_commands_update') {
      rememberCommands(cwd, update.availableCommands ?? [])
    }
  }
  return ask(async (antigravity) => {
    let reply: SessionReply
    try {
      reply = await antigravity.request<SessionReply>('session/new', { cwd, mcpServers: [] })
    } catch (error) {
      if (error instanceof Refusal && error.code === AUTH_REQUIRED) throw new AntigravitySignedOut()
      throw error
    }
    try {
      return await run(antigravity, reply)
    } finally {
      if (reply.sessionId) await antigravity.request('session/close', { sessionId: reply.sessionId }).catch(() => {})
    }
  }, onMessage)
}

export function loadModels(): Promise<AgentModel[]> {
  return withTempSession(dataFolder, async (antigravity, reply) => {
    const initial = extractSnapshot(reply)
    const supportsAutoMode = initial.modes.length ? initial.modes.includes('auto') : true
    const byModel = new Map<string, string[]>()
    if (initial.model) {
      byModel.set(initial.model, initial.efforts)
      const base: Options = { agent: 'antigravity', model: initial.model, effort: initial.effort, mode: initial.mode }
      cachedOptions.set(JSON.stringify([null, null]), base)
      cachedOptions.set(JSON.stringify([null, initial.model]), base)
    }
    if (reply.sessionId && initial.models.length > 1) {
      for (const { value } of initial.models) {
        if (byModel.has(value)) continue
        const updated = await antigravity
          .request<{ configOptions?: ConfigOption[] }>('session/set_config_option', {
            sessionId: reply.sessionId,
            configId: 'model',
            value
          })
          .catch(() => null)
        if (!updated?.configOptions) continue
        const snap = extractSnapshot({ configOptions: updated.configOptions, modes: reply.modes })
        byModel.set(value, snap.efforts)
        cachedOptions.set(JSON.stringify([null, value]), {
          agent: 'antigravity',
          model: value,
          effort: snap.effort,
          mode: initial.mode
        })
      }
    }
    return initial.models.map(({ value, name }) => ({
      value,
      displayName: name,
      supportsAutoMode,
      supportedEffortLevels: byModel.get(value)?.length ? byModel.get(value) : undefined
    }))
  })
}

export async function loadOptions(folder: string | null, model: string | null): Promise<Options | null> {
  warmCommands(folder ?? undefined)
  const key = JSON.stringify([folder, model])
  const cached = cachedOptions.get(key) ?? (folder ? cachedOptions.get(JSON.stringify([null, model])) : undefined)
  if (cached) return cached
  return withTempSession(folder ?? dataFolder, async (antigravity, reply) => {
    let snap = extractSnapshot(reply)
    if (reply.sessionId && model && model !== snap.model) {
      const updated = await antigravity
        .request<{ configOptions?: ConfigOption[] }>('session/set_config_option', {
          sessionId: reply.sessionId,
          configId: 'model',
          value: model
        })
        .catch(() => null)
      if (updated?.configOptions) snap = extractSnapshot({ configOptions: updated.configOptions, modes: reply.modes })
    }
    const loaded: Options = { agent: 'antigravity', model: model ?? snap.model, effort: snap.effort, mode: snap.mode }
    cachedOptions.set(key, loaded)
    return loaded
  })
}

function windowName(bucket: UsageBucket) {
  const raw = (bucket.window ?? bucket.name ?? bucket.id ?? '').toLowerCase()
  if (/5h|five_hour|5_hour|5-hour|session/.test(raw)) return '5 hours'
  if (/week|7d|seven_day|7_day/.test(raw)) return 'Week'
  if (/daily|day|24h/.test(raw)) return 'Day'
  return bucket.name ?? (bucket.window ? capitalize(bucket.window.replaceAll('_', ' ')) : 'Limit')
}

export async function loadUsage(): Promise<PlanUsage> {
  const parsed = JSON.parse(await runCommand(['usage', '--json'])) as {
    command?: { data?: UsageData }
    data?: UsageData
  } & UsageData
  const data = parsed.command?.data ?? parsed.data ?? parsed
  const groups = data.groups ?? []
  const rank = (name: string) => ['5 hours', 'Day', 'Week'].indexOf(name) + 1 || 4
  const limits = groups.flatMap((group) =>
    [...(group.buckets ?? [])]
      .sort((a, b) => rank(windowName(a)) - rank(windowName(b)))
      .flatMap((bucket) => {
        if (typeof bucket.remaining_fraction !== 'number') return []
        const period = windowName(bucket)
        const percent = Math.round(Math.min(100, Math.max(0, (1 - bucket.remaining_fraction) * 100)))
        return [{
          name: groups.length > 1 && group.name ? `${period}, ${group.name}` : period,
          percent,
          resetsAt: bucket.reset_time ?? null
        }]
      })
  )
  if (!limits.length && !data.extra) return noPlan
  return {
    plan: data.plan ? capitalize(data.plan.replaceAll('_', ' ')) : null,
    session: limits[0]?.percent ?? null,
    limits,
    extra: data.extra ?? null
  }
}
