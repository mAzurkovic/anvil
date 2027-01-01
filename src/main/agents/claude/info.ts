import {
  filterEscalatingDefaultMode,
  query,
  resolveSettings,
  type Query,
  type SDKControlGetUsageResponse,
  type Settings
} from '@anthropic-ai/claude-agent-sdk'
import { PassThrough } from 'node:stream'
import { capitalize } from '../../../shared/text'
import { dataFolder, terminal } from '../../environment'
import { noPlan } from '../agent'
import { startProcess } from '../processes'

const REPLY_TIMEOUT_MS = 60_000

// A Claude Code without a conversation. It only answers questions of Anvil.
export async function openHelper(cwd = dataFolder, model?: string) {
  const found = await terminal
  if (found && !found.claude) throw new Error('Anvil cannot find Claude Code.')
  return query({
    prompt: new PassThrough({ objectMode: true }),
    options: {
      cwd,
      model,
      persistSession: false,
      strictMcpConfig: true,
      settings: { disableAllHooks: true },
      env: found?.env,
      spawnClaudeCodeProcess: startProcess,
      pathToClaudeCodeExecutable: found ? found.claude : process.env.ANVIL_CLAUDE_PATH
    }
  })
}

async function ask<T>(request: (messages: Query) => Promise<T>, model?: string) {
  const messages = await openHelper(dataFolder, model)
  const timer = setTimeout(() => messages.close(), REPLY_TIMEOUT_MS)
  try {
    return await request(messages)
  } finally {
    clearTimeout(timer)
    messages.close()
  }
}

export function loadModels() {
  return ask((messages) => messages.supportedModels())
}

// The types of the SDK do not have this request yet.
type SettingsQuery = Query & {
  getSettings(): Promise<{
    effective?: Settings
    applied?: { model: string; effort: string | null }
  }>
}

type SettingsReply = Awaited<ReturnType<SettingsQuery['getSettings']>>

const settings = new Map<string | undefined, Promise<SettingsReply>>()

// The user can change the settings of Claude Code while Anvil is open.
export function forgetSettings() {
  settings.clear()
}

function loadSettings(model?: string) {
  const reply =
    settings.get(model) ?? ask((messages) => (messages as SettingsQuery).getSettings(), model)
  settings.set(model, reply)
  return reply
}

// Only reads the files. Claude Code does not start in the folder before the first prompt.
async function loadFolderSettings(folder: string) {
  return filterEscalatingDefaultMode(
    await resolveSettings({ cwd: folder, settingSources: ['project', 'local'] })
  )
}

export async function loadOptions(
  folder: string | null,
  model: string | null
): Promise<Options | null> {
  const own = folder ? await loadFolderSettings(folder) : {}
  const { applied, effective } = await loadSettings(model ?? own.model)
  if (!applied) return null
  const mode = own.permissions?.defaultMode ?? effective?.permissions?.defaultMode ?? 'default'
  return { agent: 'claude', model: applied.model, effort: own.effortLevel ?? applied.effort, mode }
}

type RateLimits = NonNullable<SDKControlGetUsageResponse['rate_limits']>

function toLimit(name: string, window: RateLimits['five_hour']): Limit[] {
  if (typeof window?.utilization !== 'number') return []
  return [{ name, percent: Math.round(window.utilization), resetsAt: window.resets_at }]
}

function extraUsage(extra: RateLimits['extra_usage']) {
  if (!extra?.is_enabled || extra.used_credits === null) return null
  const format = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: extra.currency ?? 'USD',
    trailingZeroDisplay: 'stripIfInteger'
  })
  const minorUnits = 10 ** format.resolvedOptions().maximumFractionDigits!
  return [extra.used_credits, extra.monthly_limit]
    .filter((amount) => amount !== null)
    .map((amount) => format.format(amount / minorUnits))
    .join(' of ')
}

export async function loadUsage(): Promise<PlanUsage> {
  const reply = await ask((messages) =>
    messages.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })
  )
  if (!reply.rate_limits_available) return noPlan
  const { rate_limits: limits, subscription_type: plan } = reply
  if (!limits) throw new Error('Claude Code did not get the plan limits.')
  const session = toLimit('Current session', limits.five_hour)
  const models = new Map([
    ['Opus', limits.seven_day_opus],
    ['Sonnet', limits.seven_day_sonnet],
    ...(limits.model_scoped ?? []).map((model) => [model.display_name, model] as const)
  ])
  return {
    plan: plan && capitalize(plan),
    session: session[0]?.percent ?? null,
    limits: [
      ...session,
      ...toLimit('Week, all models', limits.seven_day),
      ...[...models].flatMap(([name, window]) => toLimit(`Week, ${name}`, window))
    ],
    extra: extraUsage(limits.extra_usage)
  }
}
