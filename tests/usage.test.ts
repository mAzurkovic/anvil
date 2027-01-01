import type { Page } from '@playwright/test'
import {
  expect,
  FakeUsage,
  sendPrompt,
  startConversation,
  test as base
} from './anvil'

const ring = (page: Page) => page.getByRole('button', { name: /^Usage/ })
const panel = (page: Page) => page.getByRole('group', { name: 'Usage' })
const rows = (page: Page) => panel(page).getByRole('listitem')

const blue = 'rgb(37, 99, 235)'
const red = 'rgb(180, 35, 24)'
const noLimits = 'Claude Code gives no plan limits for this account.'
const cannotGet = 'Anvil cannot get the usage from Claude Code.'

function at(daysFromToday: number, hours: number) {
  const time = new Date()
  time.setDate(time.getDate() + daysFromToday)
  time.setHours(hours, 0, 0, 0)
  return time
}

function limit(utilization: number | null, resets_at: string | null = null) {
  return { utilization, resets_at }
}

const test = base.extend({
  usage: async ({}, use) => {
    const usage = new FakeUsage()
    usage.reply = usage.withLimits({ five_hour: limit(19) })
    await use(usage)
  }
})

const extra = { is_enabled: true, used_credits: 1250, monthly_limit: 5000, currency: 'USD' }

async function expectRing(page: Page, percent: number) {
  await expect(ring(page)).toHaveAccessibleName(`Usage: ${percent}%`)
}

async function expectEmptyRing(page: Page) {
  await expect(ring(page)).toHaveAccessibleName('Usage')
  await expect(ring(page).locator('text')).toHaveCount(0)
  await expect(ring(page).locator('circle')).toHaveCount(1)
}

async function expectReason(page: Page, reason: string) {
  await expect(panel(page).getByRole('region', { name: 'Claude Code' })).toHaveText(`Claude Code${reason}`)
}

test('shows each limit, its reset time and the extra usage', async ({ page, usage }) => {
  const later = at(3, 9)
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][later.getDay()]
  usage.reply = usage.withLimits({
    five_hour: limit(19, at(0, 14).toISOString()),
    seven_day: limit(42.4, later.toISOString()),
    seven_day_opus: limit(85, later.toISOString()),
    seven_day_sonnet: limit(null),
    model_scoped: [{ display_name: 'Fable', ...limit(7) }],
    extra_usage: extra
  })
  await ring(page).click()
  await expect(rows(page)).toHaveText([
    'Current session19%Resets 14:00',
    `Week, all models42%Resets ${weekday} 09:00`,
    `Week, Opus85%Resets ${weekday} 09:00`,
    'Week, Fable7%',
    'Extra usage$12.50 of $50'
  ])
  await expect(panel(page).getByRole('region', { name: 'Claude Code' })).toContainText('Max')
  await expect(panel(page).getByText('Last update')).toHaveCount(0)
  await expectRing(page, 19)
  await expect(ring(page).locator('.usage-color')).toHaveCSS('stroke', blue)
  const bars = panel(page).locator('.usage-color')
  await expect(bars).toHaveCount(4)
  await expect(bars.nth(0)).toHaveCSS('background-color', blue)
  await expect(bars.nth(2)).toHaveCSS('background-color', red)
})

test('says that the usage loads, then that there are no plan limits', async ({ launch, usage }) => {
  const { promise, resolve } = Promise.withResolvers<object>()
  usage.reply = promise
  const page = await (await launch()).firstWindow()
  await expectEmptyRing(page)
  await ring(page).click()
  await expectReason(page, 'Loading usage...')
  resolve(usage.withoutLimits())
  await expectReason(page, noLimits)
  await expectEmptyRing(page)
})

for (const [name, fail] of [
  ['an error', 'failure'],
  ['no limits for a plan', 'withLimits']
] as const) {
  test(`says that it cannot get the usage after ${name}`, async ({ launch, usage }) => {
    usage.reply = fail === 'failure' ? usage.failure() : usage.withLimits(null)
    const page = await (await launch()).firstWindow()
    await ring(page).click()
    await expectReason(page, cannotGet)
    await expectEmptyRing(page)
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
}

test('keeps the last values and shows their time after a failed update', async ({ page, usage }) => {
  await expectRing(page, 19)
  usage.reply = usage.failure()
  await ring(page).click()
  await expect(panel(page).getByText(/^Last update \d\d:\d\d$/)).toBeVisible()
  await expect(rows(page)).toHaveText(['Current session19%'])
  await expectRing(page, 19)

  await ring(page).click()
  usage.reply = usage.withLimits({ five_hour: limit(20) })
  await ring(page).click()
  await expectRing(page, 20)
  await expect(panel(page).getByText('Last update')).toHaveCount(0)

  await ring(page).click()
  usage.reply = usage.withoutLimits()
  await ring(page).click()
  await expectReason(page, noLimits)
  await expectEmptyRing(page)
})

test.describe('updates', () => {
  test.beforeEach(async ({ page }) => {
    await expectRing(page, 19)
  })

  test('after a turn that ends, fails or stops', async ({ anvil, page, claude, folder, usage }) => {
    await startConversation(anvil, page, claude, folder)
    let percent = 19
    for (const end of [
      () => claude.answer('Hi'),
      () => claude.fail('Overloaded'),
      () => claude.endStopped()
    ]) {
      if (percent > 19) await sendPrompt(page, claude, 'Next')
      usage.reply = usage.withLimits({ five_hour: limit(++percent) })
      end()
      await expectRing(page, percent)
    }
  })
})
