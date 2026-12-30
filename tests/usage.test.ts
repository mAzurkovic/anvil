import type { Page } from '@playwright/test'
import {
  confirmClose,
  expect,
  FakeUsage,
  sendPrompt,
  startConversation,
  startNext,
  test as base
} from './anvil'

const ring = (page: Page) => page.getByRole('button', { name: /^Usage/ })
const panel = (page: Page) => page.getByRole('group', { name: 'Usage' })
const rows = (page: Page) => panel(page).getByRole('listitem')
const message = (page: Page) =>
  page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })
const settings = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true })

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
  await expect(panel(page)).toHaveText(`Claude Code${reason}`)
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

test('shows a model once when Claude Code gives its limit twice', async ({ page, usage }) => {
  usage.reply = usage.withLimits({
    seven_day_opus: limit(30),
    model_scoped: [{ display_name: 'Opus', ...limit(30) }]
  })
  await ring(page).click()
  await expect(rows(page)).toHaveText(['Week, Opus30%'])
})

for (const [percent, shown, color] of [
  [0, 0, blue],
  [79, 79, blue],
  [79.6, 80, red],
  [100, 100, red]
] as const) {
  test(`shows ${percent} percent as ${shown} in the ring`, async ({ page, usage }) => {
    usage.reply = usage.withLimits({ five_hour: limit(percent) })
    await ring(page).click()
    await expectRing(page, shown)
    const number = ring(page).locator('text')
    await expect(number).toHaveText(String(shown))
    const arc = ring(page).locator('.usage-color')
    await expect(arc).toHaveCSS('stroke', color)
    await expect(arc).toHaveAttribute('stroke-dasharray', `${shown} 100`)
    expect((await number.boundingBox())!.width).toBeLessThan(21)
  })
}

for (const [name, extra_usage, shown] of [
  ['no monthly limit', { ...extra, monthly_limit: null }, ['Extra usage$12.50']],
  ['a currency without decimals', { ...extra, currency: 'JPY' }, ['Extra usage¥1,250 of ¥5,000']],
  ['extra usage off', { ...extra, is_enabled: false }, []],
  ['no amount', { ...extra, used_credits: null }, []]
] as const) {
  test(`shows the extra usage with ${name}`, async ({ page, usage }) => {
    usage.reply = usage.withLimits({ seven_day: limit(42), extra_usage })
    await ring(page).click()
    await expect(rows(page)).toHaveText(['Week, all models42%', ...shown])
    await expectEmptyRing(page)
  })
}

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

  test('after Claude Code stops during a turn', async ({ anvil, page, claude, folder, usage }) => {
    await startConversation(anvil, page, claude, folder)
    usage.reply = usage.withLimits({ five_hour: limit(20) })
    claude.exit(1)
    await expectRing(page, 20)
  })

  test('after a turn of a session that is not on the screen', async ({ anvil, page, claude, claudes, folder, usage }) => {
    await startConversation(anvil, page, claude, folder)
    await startNext(page, claudes, 'Second')
    usage.reply = usage.withLimits({ five_hour: limit(20) })
    claude.answer('Hi')
    await expectRing(page, 20)
  })

  test('after the user closes a session that works', async ({ anvil, page, claude, claudes, folder, usage }) => {
    await startConversation(anvil, page, claude, folder)
    await startNext(page, claudes, 'Second')
    usage.reply = usage.withLimits({ five_hour: limit(20) })
    await page.keyboard.press('Meta+w')
    await confirmClose(page)
    await expect(page.locator('.tab-title')).toHaveText(['Hello'])
    await expectRing(page, 20)
  })

  test('again after Claude Code does not answer in 60 seconds', async ({ anvil, page, usage }) => {
    await anvil.evaluate(() => {
      const original = globalThis.setTimeout
      const short = (run: () => void, delay?: number) => original(run, delay === 60_000 ? 100 : delay)
      globalThis.setTimeout = Object.assign(short, original, { original })
    })
    usage.reply = new Promise(() => {})
    await ring(page).click()
    await expect(panel(page).getByText('Last update')).toBeVisible()
    await anvil.evaluate(() => {
      const { original } = globalThis.setTimeout as unknown as { original: typeof setTimeout }
      globalThis.setTimeout = original
    })
    await ring(page).click()
    usage.reply = usage.withLimits({ five_hour: limit(20) })
    await ring(page).click()
    await expectRing(page, 20)
  })

  test('again when a turn ends during an update', async ({ anvil, page, claude, folder, usage }) => {
    await startConversation(anvil, page, claude, folder)
    const { promise, resolve } = Promise.withResolvers<object>()
    usage.reply = promise
    const before = usage.requests
    await ring(page).click()
    await expect.poll(() => usage.requests).toBe(before + 1)
    await expectRing(page, 19)
    claude.answer('Hi')
    await expect(page.locator('.answer')).toHaveText('Hi')
    usage.reply = usage.withLimits({ five_hour: limit(21) })
    resolve(usage.withLimits({ five_hour: limit(20) }))
    await expectRing(page, 21)
    expect(usage.requests).toBe(before + 2)
  })
})

test('starts empty after a restart', async ({ anvil, page, launch, usage }) => {
  await expectRing(page, 19)
  await anvil.close()
  usage.reply = new Promise(() => {})
  const next = await (await launch()).firstWindow()
  await expectEmptyRing(next)
  await ring(next).click()
  await expectReason(next, 'Loading usage...')
})

test.describe('open and close', () => {
  test.beforeEach(async ({ page }) => {
    await expectRing(page, 19)
    await message(page).fill('Unsent')
    await ring(page).click()
    await expect(panel(page)).toBeVisible()
  })

  test('the panel is above the ring, at the right end of the Settings row', async ({ page }) => {
    const box = (await ring(page).boundingBox())!
    const panelBox = (await panel(page).boundingBox())!
    const settingsBox = (await settings(page).boundingBox())!
    expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(box.y)
    expect(panelBox.x).toBeGreaterThanOrEqual(0)
    expect(box.x).toBeGreaterThanOrEqual(settingsBox.x + settingsBox.width)
    await expect(message(page)).toBeVisible()
  })

  for (const [way, close] of [
    ['Escape', (page: Page) => page.keyboard.press('Escape')],
    ['Escape after Tab', async (page: Page) => {
      await page.keyboard.press('Tab')
      await expect(ring(page)).not.toBeFocused()
      await page.keyboard.press('Escape')
    }],
    ['a second click on the ring', (page: Page) => ring(page).click()]
  ] as const) {
    test(`${way} closes the panel and lets the user type`, async ({ page }) => {
      await close(page)
      await expect(panel(page)).toHaveCount(0)
      await expect(message(page)).toBeFocused()
      await page.keyboard.press('End')
      await page.keyboard.type(' text')
      await expect(message(page)).toHaveValue('Unsent text')
    })
  }

  test('a click outside closes the panel and keeps the focus where the user clicked', async ({ page }) => {
    await page.getByRole('button', { name: /^Model and effort: / }).click()
    await expect(panel(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Model and effort: / })).toBeFocused()
  })

  test('a selection of text closes the panel and stays', async ({ page }) => {
    const heading = page.getByRole('heading', { name: 'What should we work on?' })
    const { x, y, width, height } = (await heading.boundingBox())!
    await page.mouse.move(x + width / 2 - 100, y + height / 2)
    await page.mouse.down()
    await page.mouse.move(x + width / 2 + 100, y + height / 2, { steps: 5 })
    const selection = () => page.evaluate(() => getSelection()!.toString())
    const selected = await selection()
    expect(selected).not.toBe('')
    await page.mouse.up()
    await expect(panel(page)).toHaveCount(0)
    await page.waitForTimeout(300)
    expect(await selection()).toBe(selected)
    await expect(message(page)).not.toBeFocused()
  })

  for (const [name, key] of [['Search', 'Meta+k'], ['Settings', 'Meta+,']]) {
    test(`${name} closes the panel and has the focus`, async ({ page }) => {
      await page.keyboard.press(key)
      await expect(page.getByRole('dialog', { name })).toBeVisible()
      await expect(panel(page)).toHaveCount(0)
      await expect(page.locator('dialog :focus')).toHaveCount(1)
    })
  }

  test('the keyboard opens and closes the panel', async ({ page }) => {
    await page.keyboard.press('Escape')
    await expect(panel(page)).toHaveCount(0)
    await settings(page).focus()
    await page.keyboard.press('Tab')
    await expect(ring(page)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(panel(page)).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(panel(page)).toHaveCount(0)
    await expect(message(page)).toBeFocused()
  })
})
