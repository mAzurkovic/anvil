import { capitalize } from '../../../shared/text'
import { dataFolder } from '../../environment'
import { noPlan } from '../agent'
import { ask, type Connection } from './connection'
import { configuredMode } from './modes'
import type { AccountReply, Config, Model, RateLimits } from './protocol'

export async function listModels(codex: Connection) {
  const models: Model[] = []
  let cursor: string | null = null
  do {
    const page: { data: Model[]; nextCursor: string | null } =
      await codex.request('model/list', { cursor })
    models.push(...page.data)
    cursor = page.nextCursor
  } while (cursor)
  return models
}

export async function readConfig(codex: Connection, folder: string) {
  return (await codex.request<{ config: Config }>('config/read', { cwd: folder })).config
}

function effortLevels({ supportedReasoningEfforts }: Model) {
  return supportedReasoningEfforts.map(({ reasoningEffort }) => reasoningEffort)
}

export function supportedEffort(models: Model[], name: string | null, wanted: (string | null)[]) {
  const model = models.find(({ model }) => model === name)
  const effort = wanted.find((level) => level && (!model || effortLevels(model).includes(level)))
  return effort ?? model?.defaultReasoningEffort ?? null
}

export function loadModels() {
  return ask(async (codex) =>
    (await listModels(codex)).map((model) => ({
      value: model.model,
      displayName: model.displayName,
      supportedEffortLevels: effortLevels(model).length ? effortLevels(model) : undefined
    }))
  )
}

export function loadOptions(folder: string | null, model: string | null): Promise<Options> {
  const cwd = folder ?? dataFolder
  return ask(async (codex) => {
    const config = await readConfig(codex, cwd)
    const effort = supportedEffort(await listModels(codex), model, [config.model_reasoning_effort])
    return { agent: 'codex', model, effort, mode: configuredMode(config, cwd) }
  })
}

function periodName(minutes: number | null) {
  if (!minutes) return 'Limit'
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
  const days = Math.round(hours / 24)
  if (days === 7) return 'Week'
  return `${days} ${days === 1 ? 'day' : 'days'}`
}

function limitWindows({ primary, secondary }: RateLimits) {
  return [primary, secondary]
    .filter((window) => window !== null)
    .sort((a, b) => (a.windowDurationMins ?? Infinity) - (b.windowDurationMins ?? Infinity))
}

export function loadUsage(): Promise<PlanUsage> {
  return ask(async (codex) => {
    const { account, requiresOpenaiAuth } = await codex.request<AccountReply>('account/read', {})
    if (!account && requiresOpenaiAuth) throw new Error('Codex is not signed in.')
    if (account?.type !== 'chatgpt') return noPlan
    const { rateLimits, rateLimitsByLimitId } = await codex.request<{
      rateLimits: RateLimits
      rateLimitsByLimitId: Record<string, RateLimits> | null
    }>('account/rateLimits/read', {})
    const others = Object.entries(rateLimitsByLimitId ?? {}).filter(
      ([id]) => id !== rateLimits.limitId
    )
    const toLimits = (limits: RateLimits, name?: string) =>
      limitWindows(limits).map(({ usedPercent, windowDurationMins, resetsAt }) => ({
        name: [periodName(windowDurationMins), name].filter(Boolean).join(', '),
        percent: Math.round(usedPercent),
        resetsAt: resetsAt === null ? null : new Date(resetsAt * 1000).toISOString()
      }))
    const main = toLimits(rateLimits)
    const plan = account.planType?.replaceAll('_', ' ')
    return {
      plan: plan && plan !== 'unknown' ? capitalize(plan) : null,
      session: main[0]?.percent ?? null,
      limits: [...main, ...others.flatMap(([id, limits]) => toLimits(limits, limits.limitName ?? id))],
      extra: null
    }
  })
}
