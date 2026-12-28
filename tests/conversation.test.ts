import type { ElectronApplication, Page } from '@playwright/test'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chooseInFolderWindow, expect, sendPrompt, startConversation, test } from './anvil'

const working = (page: Page) => page.getByRole('status')
const answer = (page: Page) => page.locator('.answer').last()
const message = (page: Page) => page.getByLabel('Message')
const sendButton = (page: Page) => page.getByRole('button', { name: 'Send' })

const distanceFromEnd = (page: Page) =>
  page
    .locator('.chat')
    .evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)

async function recordOpenedLinks(anvil: ElectronApplication) {
  await anvil.evaluate(({ shell }) => {
    const opened: string[] = []
    Object.assign(globalThis, { opened })
    shell.openExternal = async (url) => void opened.push(url)
  })
  return () => anvil.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
}

function isRunning(pid: number) {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

test.describe('folder', () => {
  test('can be selected and changed, and stays when the user cancels', async ({ anvil, page }) => {
    await expect(page.getByRole('button', { name: 'Select a folder' })).toHaveCSS('font-family', /^"IBM Plex Sans"/)
    await chooseInFolderWindow(anvil, [join(homedir(), 'code/api')])
    await page.getByRole('button', { name: 'Select a folder' }).click()
    await chooseInFolderWindow(anvil, [`${homedir()}-other/web`])
    await page.getByRole('button', { name: '~/code/api' }).click()
    await expect(page.getByRole('button', { name: `${homedir()}-other/web` })).toBeVisible()
    await chooseInFolderWindow(anvil, [])
    await page.getByRole('button', { name: `${homedir()}-other/web` }).click()
    await expect(page.getByRole('button', { name: `${homedir()}-other/web` })).toBeVisible()
  })

  test('looks like a button on hover, on keyboard focus and while pressed', async ({ anvil, page }) => {
    const highlight = async (name: string) => {
      const button = page.getByRole('button', { name })
      await expect(button.locator('svg')).toBeVisible()
      await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      const position = await button.boundingBox()
      await button.hover()
      await expect(button).toHaveCSS('background-color', 'rgb(244, 244, 245)')
      expect(await button.boundingBox()).toEqual(position)
      await page.mouse.down()
      await expect(button).toHaveCSS('background-color', 'rgb(227, 230, 233)')
      await page.mouse.move(0, 0)
      await page.mouse.up()
      await message(page).focus()
      await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await page.keyboard.press('Tab')
      await expect(button).toBeFocused()
      await expect(button).toHaveCSS('background-color', 'rgb(244, 244, 245)')
    }
    await highlight('Select a folder')
    await chooseInFolderWindow(anvil, ['/code/api'])
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: '/code/api' })).toBeVisible()
    await message(page).focus()
    await highlight('/code/api')
  })

  test('cannot change after the first prompt', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await expect(page.getByRole('heading')).toHaveCount(0)
    await expect(page.getByText(folder)).toBeVisible()
    await expect(page.getByRole('button', { name: folder })).toHaveCount(0)
    await expect(page.locator('div.folder svg')).toHaveCount(0)
    await page.getByText(folder).hover()
    await expect(page.getByText(folder)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await chooseInFolderWindow(anvil, ['/other'])
    await page.evaluate(() => window.anvil.selectFolder())
    await expect(page.getByText(folder)).toBeVisible()
  })

  test('is necessary to send a prompt', async ({ page, claude }) => {
    await message(page).fill('Hello')
    await expect(sendButton(page)).toBeDisabled()
    await message(page).press('Enter')
    await page.evaluate(() => window.anvil.send('Hello'))
    await expect(message(page)).toHaveValue('Hello')
    await expect(page.getByRole('heading')).toBeVisible()
    expect(claude.starts).toEqual([])
  })
})

test.describe('prompt', () => {
  test('is not sent when it is blank', async ({ anvil, page, claude }) => {
    await chooseInFolderWindow(anvil, ['/'])
    await page.getByRole('button', { name: 'Select a folder' }).click()
    await expect(page.getByRole('button', { name: '/' })).toBeVisible()
    await expect(sendButton(page)).toBeDisabled()
    await message(page).fill('  \n\n ')
    await expect(sendButton(page)).toBeDisabled()
    await message(page).press('Enter')
    await page.evaluate(() => window.anvil.send(' \n'))
    await expect(page.getByRole('heading')).toBeVisible()
    expect(claude.starts).toEqual([])
  })

  test('shows as typed, with new lines from Shift and Enter', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.answer('Hi')
    await expect(working(page)).toHaveCount(0)
    await message(page).pressSequentially('  **first**')
    await message(page).press('Shift+Enter')
    await message(page).pressSequentially('<b>second</b>')
    await sendButton(page).click()
    const text = '  **first**\n<b>second</b>'
    await expect.poll(() => claude.prompts.at(-1)!.text).toBe(text)
    await expect(page.locator('.prompt')).toHaveCount(2)
    expect(await page.locator('.prompt').last().evaluate((prompt: HTMLElement) => prompt.innerText)).toBe(text)
    await expect(message(page)).toHaveValue('')
  })
})

test.describe('turn', () => {
  test('shows the answer while it arrives, and Working until it ends', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await expect(working(page)).toHaveText('Working')
    claude.openText()
    claude.addText('First')
    await expect(answer(page)).toHaveText('First')
    claude.addText(' second')
    await expect(answer(page)).toHaveText('First second')
    await expect(working(page)).toHaveText('Working')
    expect((await working(page).boundingBox())!.y).toBeGreaterThan((await answer(page).boundingBox())!.y)
    claude.answer('First second.')
    await expect(working(page)).toHaveCount(0)
    await expect(page.locator('.answer')).toHaveText(['First second.'])
  })

  test('keeps typed text and does not send it while Claude works', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await message(page).fill('Next')
    await expect(sendButton(page)).toBeDisabled()
    await message(page).press('Enter')
    await page.evaluate(() => window.anvil.send('Next'))
    await expect(message(page)).toHaveValue('Next')
    await expect(page.locator('.prompt')).toHaveText(['Hello'])
    claude.answer('Hi')
    await expect(sendButton(page)).toBeEnabled()
    await sendButton(page).click()
    await expect(page.locator('.prompt')).toHaveText(['Hello', 'Next'])
  })

  test('sends each prompt to the same Claude process', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.answer('Hi')
    await expect(working(page)).toHaveCount(0)
    await sendPrompt(page, claude, 'Again')
    const { pid } = claude.starts[0]
    expect(claude.starts).toHaveLength(1)
    expect(claude.prompts).toEqual([{ pid, text: 'Hello' }, { pid, text: 'Again' }])
  })

  test('replaces the partial text when the answer starts again', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.openText()
    claude.addText('Lost')
    await expect(answer(page)).toHaveText('Lost')
    claude.openText()
    claude.addText('Complete')
    await expect(page.locator('.answer')).toHaveText(['Complete'])
    claude.completeText('Complete')
    claude.openText()
    claude.addText('More')
    await expect(page.locator('.answer')).toHaveText(['Complete', 'More'])
  })
})

test('gives Claude only the read and search tools, in the selected folder', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  const { args, cwd } = claude.starts[0]
  expect(cwd).toBe(folder)
  expect(args).toEqual(
    expect.arrayContaining(['--tools=Read,Grep,Glob', '--disallowedTools=mcp__*', '--permission-mode=dontAsk'])
  )
  expect(args.join(' ')).not.toMatch(/--(model|setting-sources|allowedTools|resume)/)
})

test.describe('formatted text', () => {
  test('shows Markdown as formatted text', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.answer(
      [
        '# Heading', '**bold** *italic* ~~old~~ `inline`', '- item', '1. first',
        '- [x] done\n- [ ] open', '> quote', '| a | b |\n|---|---|\n| c | d |'
      ].join('\n\n')
    )
    await expect(answer(page).getByRole('heading', { name: 'Heading' })).toBeVisible()
    await expect(answer(page).locator('strong')).toHaveText('bold')
    await expect(answer(page).locator('em')).toHaveText('italic')
    await expect(answer(page).locator('del')).toHaveText('old')
    await expect(answer(page).locator('p code')).toHaveText('inline')
    await expect(answer(page).locator('ul').first()).toContainText('item')
    await expect(answer(page).locator('ol')).toContainText('first')
    await expect(answer(page).getByRole('checkbox')).toHaveCount(2)
    await expect(answer(page).getByRole('checkbox').first()).toBeChecked()
    await expect(answer(page).locator('blockquote')).toHaveText('quote')
    await expect(answer(page).locator('td')).toHaveText(['c', 'd'])
  })

  test('colors code in a known language, scrolls long lines and copies the exact code', async ({ anvil, page, claude, folder }) => {
    const code = `const a = "<b>"\n\n  // ${'long '.repeat(100)}\n`
    await startConversation(anvil, page, claude, folder)
    claude.answer(`\`\`\`js\n${code}\n\`\`\`\n\n\`\`\`\nplain const\n\`\`\`\n\n\`\`\`nolang\nother const\n\`\`\`\n\n\`\`\`dockerfile\nFROM node\n\`\`\``)
    const blocks = answer(page).locator('.code-block')
    await expect(blocks).toHaveCount(4)
    const color = await blocks.first().locator('code').evaluate((element) => getComputedStyle(element).color)
    await expect(blocks.first().locator('.hljs-keyword')).not.toHaveCSS('color', color)
    await expect(blocks.nth(1).locator('span')).toHaveCount(0)
    await expect(blocks.nth(2).locator('span')).toHaveCount(0)
    await expect(blocks.nth(3).locator('.hljs-keyword')).toHaveText('FROM')
    const pre = blocks.first().locator('pre')
    expect(await pre.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
    await anvil.evaluate(({ clipboard }) => clipboard.clear())
    await blocks.first().getByRole('button', { name: 'Copy' }).click()
    await expect.poll(() => anvil.evaluate(({ clipboard }) => clipboard.readText())).toBe(code)
  })

  test('shows the Copy button on top of the code on hover and on keyboard focus', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.answer(`\`\`\`\n${'long '.repeat(100)}\n\`\`\``)
    const block = answer(page).locator('.code-block')
    const copy = block.getByRole('button', { name: 'Copy' })
    await expect(copy).toHaveCSS('opacity', '0')
    const outer = (await block.boundingBox())!
    const code = (await block.locator('code').boundingBox())!
    const above = code.y - outer.y
    const below = outer.y + outer.height - code.y - code.height
    expect(Math.abs(above - below)).toBeLessThanOrEqual(2)

    await block.hover()
    await expect(copy).toHaveCSS('opacity', '1')
    await expect(copy).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    const corner = (await copy.boundingBox())!
    expect(corner.y).toBeGreaterThan(outer.y)
    expect(corner.y + corner.height).toBeLessThan(outer.y + outer.height)
    expect(outer.x + outer.width - corner.x - corner.width).toBeLessThan(10)
    await block.locator('pre').evaluate((element) => element.scrollTo(200, 0))
    expect(await block.locator('pre').evaluate((element) => element.scrollLeft)).toBe(200)
    expect(await copy.boundingBox()).toEqual(corner)

    await page.mouse.move(0, 0)
    await expect(copy).toHaveCSS('opacity', '0')
    await message(page).focus()
    for (let step = 0; step < 5 && !(await copy.evaluate((button) => button === document.activeElement)); step++) {
      await page.keyboard.press('Shift+Tab')
    }
    await expect(copy).toBeFocused()
    await expect(copy).toHaveCSS('opacity', '1')
  })

  test('shows other links and images as plain text, and web images as links', async ({ anvil, page, claude, folder }) => {
    const requests: string[] = []
    page.on('request', (request) => {
      if (!request.url().startsWith('anvil://app/')) requests.push(request.url())
    })
    await startConversation(anvil, page, claude, folder)
    claude.answer(
      [
        '[web](https://example.com/a) [file](file:///etc/hosts) [mail](mailto:a@example.com) [js](javascript:alert(1))',
        '![photo](http://example.com/p.png) ![](https://example.com/q.png) ![local](file:///r.png) ![](data:x)'
      ].join('\n\n')
    )
    await expect(answer(page).locator('p')).toHaveText([
      'web file mail js',
      'photo https://example.com/q.png local data:x'
    ])
    await expect(answer(page).getByRole('link')).toHaveText(['web', 'photo', 'https://example.com/q.png'])
    await expect(answer(page).locator('img')).toHaveCount(0)
    expect(requests).toEqual([])
  })

  test('shows HTML as plain text and runs no script', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    const html = '<script>document.title = "x"</script>'
    const image = '<img src="https://example.com/x.png" onerror="document.title = 1">'
    claude.answer(`${html}\n\na <b>word</b>\n\n${image}`)
    await expect(answer(page)).toContainText(html)
    await expect(answer(page)).toContainText('a <b>word</b>')
    await expect(answer(page)).toContainText(image)
    await expect(answer(page).locator('script, b, img')).toHaveCount(0)
    await expect(page).toHaveTitle('Anvil')
  })

  test('uses the IBM Plex fonts in the app', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.answer('Text and `code`')
    await expect(answer(page)).toHaveCSS('font-family', /^"IBM Plex Sans"/)
    await expect(answer(page).locator('code')).toHaveCSS('font-family', /^"IBM Plex Mono"/)
    await expect(page.getByText(folder)).toHaveCSS('font-family', /^"IBM Plex Mono"/)
    const loaded = await page.evaluate(async () => {
      await document.fonts.ready
      return [...document.fonts].filter((font) => font.status === 'loaded').map((font) => font.family)
    })
    expect(new Set(loaded.map((family) => family.replaceAll('"', '')))).toEqual(
      new Set(['IBM Plex Sans', 'IBM Plex Mono'])
    )
  })
})

test('opens web links in the browser and never in the window', async ({ anvil, page, claude, folder }) => {
  const opened = await recordOpenedLinks(anvil)
  await startConversation(anvil, page, claude, folder)
  claude.answer('[web](https://example.com/a) [![Build](https://img.example.com/b.svg)](https://ci.example.com/run)')
  await answer(page).getByRole('link', { name: 'web' }).click()
  await answer(page).getByText('Build').click()
  const clicked = ['https://example.com/a', 'https://ci.example.com/run']
  await expect.poll(opened).toEqual(clicked)
  await page.evaluate(() => {
    window.open('file:///etc/hosts')
    window.open('http://example.com/b')
    location.href = 'https://example.com/c'
  })
  await expect.poll(opened).toEqual([...clicked, 'http://example.com/b'])
  const pages = await anvil.evaluate(({ webContents }) =>
    Promise.all(
      webContents.getAllWebContents().map(async (contents) => ({
        url: contents.getURL(),
        answer: await contents.executeJavaScript('document.querySelector(".answer").innerText')
      }))
    )
  )
  expect(pages).toEqual([{ url: 'anvil://app/index.html', answer: 'web Build' }])
})

test('opens a web link in the browser for each type of click and downloads nothing', async ({ anvil, page, claude, folder }) => {
  const opened = await recordOpenedLinks(anvil)
  await anvil.evaluate(({ session }) => {
    const loaded: string[] = []
    Object.assign(globalThis, { loaded })
    session.defaultSession.on('will-download', (event, item) => {
      event.preventDefault()
      loaded.push(`download ${item.getURL()}`)
    })
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      ({ url }, reply) => {
        loaded.push(url)
        reply({ cancel: true })
      }
    )
  })
  await startConversation(anvil, page, claude, folder)
  claude.answer('[web](https://example.com/a)')
  const link = answer(page).getByRole('link')
  const clicks = [
    () => link.click(),
    () => link.click({ modifiers: ['Alt'] }),
    () => link.click({ modifiers: ['Meta'] }),
    () => link.click({ modifiers: ['Shift'] }),
    () => link.click({ button: 'middle' }),
    () => link.press('Enter')
  ]
  for (const [index, click] of clicks.entries()) {
    await click()
    await expect.poll(opened).toEqual(Array(index + 1).fill('https://example.com/a'))
  }
  expect(await anvil.evaluate(() => (globalThis as unknown as { loaded: string[] }).loaded)).toEqual([])
  expect(anvil.windows()).toHaveLength(1)
})

test('follows new text unless the user scrolls up', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  const chat = page.locator('.chat')
  const distance = () => distanceFromEnd(page)
  const paragraphs = 'Text\n\n'.repeat(60)
  claude.openText()
  claude.addText(paragraphs)
  await expect(answer(page).locator('p')).toHaveCount(60)
  expect(await distance()).toBeLessThan(2)

  await chat.hover()
  await page.mouse.wheel(0, -500)
  await expect.poll(distance).toBeGreaterThan(400)
  const top = await chat.evaluate((element) => element.scrollTop)
  claude.addText(paragraphs)
  await expect(answer(page).locator('p')).toHaveCount(120)
  expect(await chat.evaluate((element) => element.scrollTop)).toBe(top)

  await page.mouse.wheel(0, 100_000)
  await expect.poll(distance).toBeLessThan(2)
  claude.addText(paragraphs)
  await expect(answer(page).locator('p')).toHaveCount(180)
  expect(await distance()).toBeLessThan(2)
})

test('follows new text after the window size changes', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  const paragraphs = `${'Long text '.repeat(30)}\n\n`.repeat(20)
  claude.openText()
  claude.addText(paragraphs)
  await expect(answer(page).locator('p')).toHaveCount(20)
  await anvil.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(500, 900))
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(500)
  await expect.poll(() => distanceFromEnd(page)).toBeLessThan(2)
  claude.addText(paragraphs)
  await expect(answer(page).locator('p')).toHaveCount(40)
  await expect.poll(() => distanceFromEnd(page)).toBeLessThan(2)
})

test('stops following when the user scrolls up slowly', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  claude.openText()
  claude.addText('Text\n\n'.repeat(60))
  await expect(answer(page).locator('p')).toHaveCount(60)
  await page.locator('.chat').hover()
  for (let step = 1; step <= 10; step++) {
    await page.mouse.wheel(0, -6)
    await expect.poll(() => distanceFromEnd(page)).toBeGreaterThanOrEqual(step * 6 - 1)
    claude.addText(` word${step}`)
    await expect(answer(page)).toContainText(`word${step}`)
  }
  expect(await distanceFromEnd(page)).toBeGreaterThan(50)
})

test.describe('failure', () => {
  test('shows why a hook in the setup of the user stopped the turn', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.send({
      type: 'system',
      subtype: 'informational',
      content: 'Blocked by a hook',
      prevent_continuation: true
    })
    claude.end()
    await expect(page.getByRole('alert')).toHaveText(['Blocked by a hook'])
    await expect(working(page)).toHaveCount(0)
  })

  test('shows the error, keeps the partial answer and accepts the next prompt', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.openText()
    claude.addText('Partial')
    claude.completeText('API Error: overloaded', 'overloaded')
    claude.fail('API Error: overloaded')
    await expect(page.getByRole('alert')).toHaveText(['API Error: overloaded'])
    await expect(page.locator('.answer')).toHaveText(['Partial'])
    await expect(page.locator('.prompt')).toHaveText(['Hello'])
    await expect(working(page)).toHaveCount(0)
    await sendPrompt(page, claude, 'Again')
    claude.openText()
    claude.addText('Works')
    await expect(page.locator('.answer')).toHaveText(['Partial', 'Works'])
    expect(claude.starts).toHaveLength(1)
  })

  test('shows the errors of a turn that stopped during execution', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.send({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['One', 'Two'] })
    await expect(page.getByRole('alert')).toHaveText('One\nTwo')
  })

  test('tells the user how to sign in', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.completeText('Not logged in', 'authentication_failed')
    claude.fail('Not logged in')
    await expect(page.getByRole('alert')).toHaveText(
      'Not logged in\nSign in to Claude Code in the terminal.'
    )
    await expect(page.locator('.answer')).toHaveCount(0)
  })

  test('shows why the process stopped and continues the conversation in a new process', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.openText()
    claude.addText('Partial')
    await expect(answer(page)).toHaveText('Partial')
    claude.exit(3, 'out of memory')
    await expect(page.getByRole('alert')).toContainText('exited with code 3')
    await expect(page.getByRole('alert')).toContainText('out of memory')
    await expect(answer(page)).toHaveText('Partial')
    await expect(working(page)).toHaveCount(0)
    await sendPrompt(page, claude, 'Again')
    expect(claude.starts).toHaveLength(2)
    expect(claude.starts[1].args.join(' ')).toMatch(/--resume[ =]conversation-1/)
  })

  test('shows a notice when the process stops with no error during a turn', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.exit(0)
    await expect(page.getByRole('alert')).toHaveText('Claude Code stopped.')
    await expect(working(page)).toHaveCount(0)
  })

  test('shows a notice when Claude Code cannot start in the folder', async ({ anvil, page }) => {
    await chooseInFolderWindow(anvil, ['/no-such-folder'])
    await page.getByRole('button', { name: 'Select a folder' }).click()
    await expect(page.getByRole('button', { name: '/no-such-folder' })).toBeVisible()
    await message(page).fill('Hello')
    await message(page).press('Enter')
    await expect(page.getByRole('alert')).toContainText('/no-such-folder')
    await expect(working(page)).toHaveCount(0)
  })
})

test.describe('reload', () => {
  test('keeps the folder and drops unsent text before the first prompt', async ({ anvil, page }) => {
    await chooseInFolderWindow(anvil, ['/code/api'])
    await page.getByRole('button', { name: 'Select a folder' }).click()
    await expect(page.getByRole('button', { name: '/code/api' })).toBeVisible()
    await message(page).fill('Unsent')
    await page.reload()
    await expect(page.getByRole('button', { name: '/code/api' })).toBeVisible()
    await expect(message(page)).toHaveValue('')
  })

  test('brings back the chat, and Claude continues', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.openText()
    claude.addText('Before')
    await expect(answer(page)).toHaveText('Before')
    const reloaded = page.evaluate(() => location.reload())
    claude.addText(' during')
    await reloaded
    await expect(answer(page)).toHaveText('Before during')
    await expect(page.locator('.prompt')).toHaveText(['Hello'])
    await expect(working(page)).toHaveText('Working')
    claude.addText(' after')
    await expect(page.locator('.answer')).toHaveText(['Before during after'])
    claude.answer('Before during after')
    await expect(working(page)).toHaveCount(0)
    expect(claude.starts).toHaveLength(1)
  })
})

test('stops Claude when the window closes during a turn', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  const { pid } = claude.starts[0]
  expect(isRunning(pid)).toBe(true)
  const exited = new Promise((resolve) => anvil.process().once('exit', resolve))
  await page.close()
  expect(await exited).toBe(0)
  await expect.poll(() => isRunning(pid)).toBe(false)
})
