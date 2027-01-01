import type { ElectronApplication, Page } from '@playwright/test'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chooseInFolderWindow, expect, expectOptions, isRunning, sendPrompt, startConversation, test } from './anvil'

const working = (page: Page) => page.getByRole('status')
const answer = (page: Page) => page.locator('.answer').last()
const message = (page: Page) => page.getByLabel('Message')
const sendButton = (page: Page) => page.getByRole('button', { name: 'Send' })
const stopButton = (page: Page) => page.getByRole('button', { name: 'Stop' })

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

  test('is necessary to send a prompt', async ({ page, claude }) => {
    await message(page).fill('Hello')
    await expect(sendButton(page)).toBeDisabled()
    await message(page).press('Enter')
    await page.evaluate(async () => {
      const { front } = await window.anvil.getState()
      await window.anvil.send(front, 'Hello')
    })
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
    await page.evaluate(async () => {
      const { front } = await window.anvil.getState()
      await window.anvil.send(front, ' \n')
    })
    await expect(page.getByRole('heading')).toBeVisible()
    expect(claude.starts).toEqual([])
  })

  test('shows as typed, with new lines from Shift and Enter', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.answer('Hi')
    await expect(working(page)).toHaveCount(0)
    await message(page).pressSequentially('  _first_ 2*3*4 *.ts')
    await message(page).press('Shift+Enter')
    await message(page).pressSequentially('<b>second</b>')
    await sendButton(page).click()
    const text = '  _first_ 2*3*4 *.ts\n<b>second</b>'
    await expect.poll(() => claude.prompts.at(-1)!.text).toBe(text)
    await expect(page.locator('.prompt')).toHaveCount(2)
    expect(await page.locator('.prompt').last().evaluate((prompt: HTMLElement) => prompt.innerText)).toBe(text)
    await expect(message(page)).toHaveValue('')
  })
})

test.describe('code in a prompt', () => {
  const code = (page: Page) => page.getByLabel('Code', { exact: true })

  test.beforeEach(async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.answer('Hi')
    await expect(working(page)).toHaveCount(0)
  })

  test('has a box after ``` and Enter, and goes to Claude as Markdown', async ({ page, claude }) => {
    await message(page).pressSequentially('Why?')
    await message(page).press('Shift+Enter')
    await message(page).pressSequentially('```ts')
    await page.keyboard.press('Enter')
    await expect(code(page)).toBeFocused()
    await expect(code(page)).toHaveCSS('font-family', /IBM Plex Mono/)
    await page.keyboard.insertText('const a = 1\n  b()')
    await page.keyboard.press('Enter')
    await page.keyboard.type('c()')
    await expect(code(page)).toHaveValue('const a = 1\n  b()\nc()')
    await page.keyboard.press('ArrowDown')
    await expect(message(page).last()).toBeFocused()
    await page.keyboard.type('Thanks')
    expect(claude.prompts).toHaveLength(1)
    await page.keyboard.press('Enter')
    await expect.poll(() => claude.prompts.at(-1)!.text).toBe('Why?\n```ts\nconst a = 1\n  b()\nc()\n```\nThanks')
    await expect(code(page)).toHaveCount(0)
    await expect(message(page)).toHaveValue('')
    await expect(message(page)).toBeFocused()
    const sent = page.locator('.prompt').last()
    await expect(sent.locator('pre')).toHaveText('const a = 1\n  b()\nc()')
    await expect(sent).not.toContainText('```')
  })
})

test.describe('sent messages', () => {
  test.beforeEach(async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.answer('Hi')
    await sendPrompt(page, claude, 'Second\nline')
    await expect(page.locator('.prompt')).toHaveCount(2)
    claude.answer('Hi')
    await expect(working(page)).toHaveCount(0)
  })

  test('come back with the up and down arrows in an empty prompt box', async ({ page, claude }) => {
    await message(page).press('ArrowUp')
    await expect(message(page)).toHaveValue('Second\nline')
    for (let count = 0; count < 2; count++) {
      await message(page).press('ArrowUp')
      await expect(message(page)).toHaveValue('Hello')
    }
    await message(page).press('ArrowDown')
    await expect(message(page)).toHaveValue('Second\nline')
    for (let count = 0; count < 2; count++) {
      await message(page).press('ArrowDown')
      await expect(message(page)).toHaveValue('')
    }
    await message(page).press('ArrowUp')
    await message(page).press('ArrowUp')
    await message(page).press('Enter')
    await expect.poll(() => claude.prompts.map(({ text }) => text)).toEqual(['Hello', 'Second\nline', 'Hello'])
    await expect(message(page)).toHaveValue('')
  })
})

test.describe('turn', () => {
  test('shows the answer while it arrives, and Working until it ends', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await expect(working(page)).toHaveText(/\d+s$/)
    claude.openText()
    claude.addText('First')
    await expect(answer(page)).toHaveText('First')
    claude.addText(' second')
    await expect(answer(page)).toHaveText('First second')
    await expect(working(page)).toHaveText(/\d+s$/)
    expect((await working(page).boundingBox())!.y).toBeGreaterThan((await answer(page).boundingBox())!.y)
    claude.answer('First second.')
    await expect(working(page)).toHaveCount(0)
    await expect(page.locator('.answer')).toHaveText(['First second.'])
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
})

test.describe('stop', () => {
  test('has one button that is Stop only while Claude works and the prompt box is empty', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await expectOptions(page, 'Opus 5.6, Default effort', 'Ask')
    const button = page.locator('.prompt-box button')
    await expect(button).toHaveAccessibleName('Stop')
    await expect(button).toBeEnabled()
    await expect(button).toHaveCSS('background-color', 'rgb(235, 87, 87)')
    await expect(button.locator('rect')).toHaveCSS('fill', 'rgb(255, 255, 255)')
    const position = await button.boundingBox()
    await message(page).fill(' \n\n ')
    await expect(button).toHaveAccessibleName('Stop')
    await message(page).fill('Next')
    await expect(button).toHaveAccessibleName('Send')
    await expect(button).toBeEnabled()
    expect(await button.boundingBox()).toEqual(position)
    await message(page).fill('')
    await expect(button).toHaveAccessibleName('Stop')
    claude.answer('Hi')
    await expect(button).toHaveAccessibleName('Send')
    await expect(button).toBeDisabled()
    expect(await button.boundingBox()).toEqual(position)
  })

  test('ends the turn with no notice, keeps the partial answer and accepts the next prompt', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.openText()
    claude.addText('Partial')
    await expect(answer(page)).toHaveText('Partial')
    await stopButton(page).click()
    await expect.poll(() => claude.promptsBeforeStop).toEqual([1])
    claude.endStopped()
    await expect(working(page)).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.locator('.answer')).toHaveText(['Partial'])
    await sendPrompt(page, claude, 'Again')
    claude.answer('Works')
    await expect(page.locator('.answer')).toHaveText(['Partial', 'Works'])
    expect(claude.starts).toHaveLength(1)
  })

  test('reaches Claude after the prompt when the user stops while Claude Code starts', async ({ anvil, page, claude, folder }) => {
    await chooseInFolderWindow(anvil, [folder])
    await page.getByRole('button', { name: 'Select a folder' }).click()
    await expect(page.getByRole('button', { name: folder })).toBeVisible()
    await page.evaluate(async () => {
      const { front } = await window.anvil.getState()
      window.anvil.send(front, 'Hello')
      window.anvil.stop(front)
    })
    await expect.poll(() => claude.promptsBeforeStop).toEqual([1])
  })
})

test.describe('message during a turn', () => {
  test('goes to Claude immediately and shows below the answer in progress', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    claude.openText()
    claude.addText('First')
    await expect(answer(page)).toHaveText('First')
    await sendPrompt(page, claude, 'Second')
    await expect(message(page)).toHaveValue('')
    await message(page).fill(' Third ')
    await sendButton(page).click()
    await expect(message(page)).toHaveValue('')
    await expect.poll(() => claude.prompts.map(({ text }) => text)).toEqual(['Hello', 'Second', ' Third '])
    claude.addText(' answer')
    claude.completeText('First answer')
    claude.openText()
    claude.addText('New answer')
    await expect(page.locator('.messages > *')).toHaveText([
      'Hello', 'First answer', 'Second', 'Third', 'New answer'
    ])
    claude.end()
    await expect(working(page)).toHaveCount(0)
    expect(claude.starts).toHaveLength(1)
  })

  test('stays in the chat and is not sent again when the process stops', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await sendPrompt(page, claude, 'Second')
    claude.answer('One', 1)
    await expect(answer(page)).toHaveText('One')
    claude.exit(3)
    await expect(page.getByRole('alert')).toContainText('exited with code 3')
    await expect(working(page)).toHaveCount(0)
    await sendPrompt(page, claude, 'Third')
    await expect(page.locator('.prompt')).toHaveText(['Hello', 'Second', 'Third'])
    expect(claude.prompts.map(({ text }) => text)).toEqual(['Hello', 'Second', 'Third'])
    claude.answer('Three')
    await expect(working(page)).toHaveCount(0)
  })
})

test('blocks no tools and sets no permission mode, in the selected folder', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  const { args, cwd } = claude.starts[0]
  expect(cwd).toBe(folder)
  expect(args.join(' ')).not.toMatch(/--(tools|permission-mode|model|setting-sources|allowedTools|disallowedTools|resume)\b/)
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
})

test.describe('format of a prompt', () => {
  const draft = (page: Page) => page.locator('.draft')

  test('shows lists, bold text, italic text, code and titles, and Claude gets the text as typed', async ({ anvil, page, claude }) => {
    const text = '# Plan\n* one **big** step\n  - *very* small\n2. run `a * b * c`\n\nEnd'
    await message(page).fill(text)
    await expect(draft(page).locator('.draft-bullet')).toHaveText(['*', '-'])
    await expect(draft(page).locator('.draft-code')).toHaveText('`a * b * c`')
    expect(await draft(page).textContent()).toBe(text)
    await startConversation(anvil, page, claude, '/', text)
    expect(claude.prompts[0].text).toBe(text)
    await expect(page.locator('.tab-title')).toHaveText('Plan one big step *very*')
    const sent = page.locator('.prompt')
    await expect(sent.locator('.sent-item')).toHaveText(['• one big step', '  • very small', '2. run a * b * c'])
    await expect(sent.locator('strong')).toHaveText(['Plan', 'big'])
    await expect(sent.locator('em')).toHaveText('very')
    await expect(sent.locator('code')).toHaveText('a * b * c')
  })

  test('continues a list with Shift and Enter, and ends it on an empty item', async ({ page }) => {
    await message(page).pressSequentially('* one')
    await message(page).press('Shift+Enter')
    await message(page).pressSequentially('two')
    await expect(message(page)).toHaveValue('* one\n* two')
    await message(page).press('Shift+Enter')
    await message(page).press('Shift+Enter')
    await expect(message(page)).toHaveValue('* one\n* two\n')
    await message(page).pressSequentially('9. nine')
    await message(page).press('Shift+Enter')
    await expect(message(page)).toHaveValue('* one\n* two\n9. nine\n10. ')
    await message(page).press('ControlOrMeta+z')
    await expect(message(page)).toHaveValue('* one\n* two\n9. nine')
  })

  test('the prompt box grows with a long list, then follows the cursor', async ({ page }) => {
    const box = page.locator('.parts').filter({ visible: true })
    const height = () => box.evaluate((element) => element.clientHeight)
    const short = await height()
    await message(page).pressSequentially('- one')
    for (let line = 0; line < 20; line++) {
      await message(page).press('Shift+Enter')
      await message(page).pressSequentially('y')
    }
    expect(await height()).toBeGreaterThan(short * 2)
    await message(page).press('Shift+Enter')
    const below = await box.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)
    expect(below).toBeLessThan(5)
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

test.describe('failure', () => {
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

  test('shows a notice when Claude Code cannot start in the folder', async ({ anvil, page }) => {
    await chooseInFolderWindow(anvil, ['/no-such-folder'])
    await page.getByRole('button', { name: 'Select a folder' }).click()
    await expect(page.getByRole('button', { name: '/no-such-folder' })).toBeVisible()
    await message(page).fill('Hello')
    await message(page).press('Enter')
    await expect(page.getByRole('alert')).toContainText('The folder /no-such-folder does not exist.')
    await expect(working(page)).toHaveCount(0)
  })
})

test.describe('reload', () => {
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
    await expect(working(page)).toHaveText(/\d+s$/)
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
