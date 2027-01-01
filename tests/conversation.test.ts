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

  test('looks like a button on hover, on keyboard focus and while pressed', async ({ anvil, page }) => {
    const highlight = async (name: string) => {
      const button = page.getByRole('button', { name })
      await expect(button.locator('svg')).toBeVisible()
      await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      // The width changes when the font of the folder path loads.
      await page.evaluate(async () => void (await document.fonts.ready))
      // The window can open under the real pointer of the Mac, which can end the hover or the press.
      await expect(async () => {
        await page.mouse.move(0, 0)
        await page.mouse.up()
        const position = await button.boundingBox()
        await button.hover()
        await expect(button).toHaveCSS('background-color', 'rgb(244, 244, 245)', { timeout: 500 })
        expect(await button.boundingBox()).toEqual(position)
        await page.mouse.down()
        await expect(button).toHaveCSS('background-color', 'rgb(227, 230, 233)', { timeout: 500 })
      }).toPass({ timeout: 5000 })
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
    await page.evaluate(async () => {
      const { front } = await window.anvil.getState()
      await window.anvil.selectFolder(front)
    })
    await expect(page.getByText(folder)).toBeVisible()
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

test('a first prompt that starts with code names the session after the code', async ({ anvil, page, claude }) => {
  await startConversation(anvil, page, claude, '/', '```ts\nconst a = 1\n```')
  await expect(page.locator('.tab-title')).toHaveText('const a = 1')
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

  test('ends with ``` and Enter, and can have more than one box', async ({ page, claude }) => {
    await message(page).focus()
    for (const text of ['one', 'two']) {
      await page.keyboard.type('```')
      await page.keyboard.press('Enter')
      await page.keyboard.type(text)
      await page.keyboard.press('Enter')
      await page.keyboard.type('```')
      await page.keyboard.press('Enter')
    }
    await expect(code(page)).toHaveCount(2)
    await expect(message(page).last()).toBeFocused()
    await page.keyboard.press('Enter')
    await expect.poll(() => claude.prompts.at(-1)!.text).toBe('```\none\n```\n```\ntwo\n```')
  })

  test('is sent with Command and Enter from the box, also when it has ``` inside', async ({ page, claude }) => {
    await message(page).pressSequentially('```')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('a\n```\nb')
    await page.keyboard.press('Meta+Enter')
    await expect.poll(() => claude.prompts.at(-1)!.text).toBe('````\na\n```\nb\n````')
    await expect(page.locator('.prompt').last().locator('pre')).toHaveText('a\n```\nb')
  })

  test('goes away with Backspace in an empty box, and keeps the text around it', async ({ page }) => {
    await message(page).fill('Before\n```\nAfter')
    await message(page).press('ArrowUp')
    await message(page).press('End')
    await page.keyboard.press('Enter')
    await expect(code(page)).toBeFocused()
    await page.keyboard.type('x')
    await page.keyboard.press('Backspace')
    await expect(code(page)).toHaveCount(1)
    await page.keyboard.press('Backspace')
    await expect(code(page)).toHaveCount(0)
    await expect(message(page)).toHaveValue('Before\nAfter')
    await page.keyboard.type('!')
    await expect(message(page)).toHaveValue('Before!\nAfter')
  })

  test('comes back in a box with the up arrow', async ({ page, claude }) => {
    await sendPrompt(page, claude, 'Look:\n```\nx = 1\n```')
    claude.answer('Hi')
    await expect(page.locator('.prompt pre')).toHaveText('x = 1')
    await message(page).press('ArrowUp')
    await expect(code(page)).toHaveValue('x = 1')
    await expect(message(page).last()).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(message(page)).toHaveValue('Hello')
    await page.keyboard.press('ArrowDown')
    await expect(code(page)).toHaveValue('x = 1')
    await page.keyboard.press('ArrowDown')
    await expect(code(page)).toHaveCount(0)
    await expect(message(page)).toHaveValue('')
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

  test('do not replace text that the user types or changes', async ({ page }) => {
    await message(page).fill('Draft')
    await message(page).press('ArrowUp')
    await expect(message(page)).toHaveValue('Draft')
    await message(page).fill('')
    await message(page).press('Shift+ArrowUp')
    await expect(message(page)).toHaveValue('')
    await message(page).press('ArrowUp')
    await message(page).press('!')
    await message(page).press('ArrowUp')
    await expect(message(page)).toHaveValue('Second\nline!')
  })

  test('let the arrows move in the text after the user moves the cursor', async ({ page }) => {
    await message(page).press('ArrowUp')
    await message(page).press('ArrowLeft')
    await message(page).press('ArrowUp')
    await message(page).press('X')
    await expect(message(page)).toHaveValue(/^\w*X\w*\nline$/)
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

  test('shows text that changes the meaning of the text before it', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    const long = 'word '.repeat(500).trim()
    claude.openText()
    claude.addText(`${long}\n\n${long}\n\nSee [the site][s].\n#`)
    await expect(page.locator('.answer h1')).toHaveCount(1)
    claude.addText('5 is fixed.')
    await expect(page.locator('.answer h1')).toHaveCount(0)
    await expect(page.locator('.answer p')).toHaveText([long, long, /^See \[the site\]\[s\]\.\s#5 is fixed\.$/])
    claude.addText('\n\n[s]: https://example.com')
    await expect(page.locator('.answer').getByRole('link', { name: 'the site' })).toHaveAttribute('href', 'https://example.com')
    await expect(page.locator('.answer p')).toHaveCount(3)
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

  test('has no effect when the turn fails by itself at the same moment', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await stopButton(page).click()
    claude.fail('API Error: overloaded')
    await expect(page.getByRole('alert')).toHaveText(['API Error: overloaded'])
    await expect(working(page)).toHaveCount(0)
  })

  test('ends only the current turn when a message waits', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await sendPrompt(page, claude, 'Next')
    await stopButton(page).click()
    claude.completeText('Partial')
    claude.endStopped(1)
    claude.begin()
    claude.completeText('Reply to next')
    await expect(answer(page)).toHaveText('Reply to next')
    await expect(working(page)).toHaveText(/\d+s$/)
    await stopButton(page).click()
    await expect.poll(() => claude.promptsBeforeStop).toEqual([2, 2])
    claude.endStopped()
    await expect(working(page)).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
})

test.describe('message during a turn', () => {
  test('does not stop the turn when the user double-clicks Send', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await message(page).fill('Second')
    await sendButton(page).dblclick()
    await expect.poll(() => claude.prompts.length).toBe(2)
    await sendPrompt(page, claude, 'Third')
    expect(claude.promptsBeforeStop).toEqual([])
  })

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

  test('keeps Working between turns until Claude has read each message', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await sendPrompt(page, claude, 'Second')
    await sendPrompt(page, claude, 'Third')
    for (const text of ['One', 'Two']) {
      claude.answer(text, 1)
      claude.begin()
      claude.openText()
      claude.addText(`After ${text}`)
      await expect(answer(page)).toHaveText(`After ${text}`)
      await expect(working(page)).toHaveText(/\d+s$/)
      await expect(stopButton(page)).toBeEnabled()
    }
    claude.answer('Three')
    await expect(working(page)).toHaveCount(0)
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

  test('comes back with Working and Stop after a reload', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await sendPrompt(page, claude, 'Second')
    await page.reload()
    await expect(page.locator('.prompt')).toHaveText(['Hello', 'Second'])
    await expect(working(page)).toHaveText(/\d+s$/)
    await stopButton(page).click()
    await expect.poll(() => claude.promptsBeforeStop).toEqual([2])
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
    const copied: string[] = []
    await page.exposeFunction('keepCopied', (text: string) => copied.push(text))
    await page.evaluate(() => {
      navigator.clipboard.writeText = (window as unknown as { keepCopied: Clipboard['writeText'] }).keepCopied
    })
    await blocks.first().getByRole('button', { name: 'Copy' }).click()
    await expect.poll(() => copied).toEqual([code])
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
    // macOS shows a permanent scrollbar under the code when the Mac has no trackpad.
    const scrollbar = await block.locator('pre').evaluate((element: HTMLElement) => element.offsetHeight - element.clientHeight - 2)
    const below = outer.y + outer.height - code.y - code.height - scrollbar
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

test.describe('web links in a prompt', () => {
  const link = 'https://example.com/artifact/JSyPsNUpWJ8XKghfgMfn2n'
  const colored = (page: Page) => page.locator('.draft-link')

  test('are blue in the prompt box, and open in the browser from the sent message', async ({ anvil, page, claude, folder }) => {
    const opened = await recordOpenedLinks(anvil)
    await startConversation(anvil, page, claude, folder)
    claude.answer('Hi')
    await message(page).focus()
    await page.keyboard.insertText(`test link: ${link}`)
    await expect(colored(page)).toHaveText([link])
    await expect(colored(page)).toHaveCSS('color', 'rgb(37, 99, 235)')
    await page.keyboard.press('Enter')
    await expect.poll(() => claude.prompts.at(-1)!.text).toBe(`test link: ${link}`)
    await expect(colored(page)).toHaveCount(0)
    const sent = page.locator('.prompt').last().getByRole('link')
    await expect(sent).toHaveText(link)
    await expect(sent).toHaveCSS('color', 'rgb(37, 99, 235)')
    // The link stays on the line of the text before it.
    expect(await page.locator('.prompt').last().evaluate((prompt: HTMLElement) => prompt.innerText)).toBe(`test link: ${link}`)
    const heights = await page.locator('.prompt').evaluateAll((prompts) => prompts.map((prompt) => prompt.clientHeight))
    expect(heights[1]).toBe(heights[0])
    await sent.click()
    await expect.poll(opened).toEqual([link])
  })

  test('end before punctuation, and are not found in code', async ({ anvil, page, claude }) => {
    const text = '(see https://a.example/b_(c)), [x](http://b.example/?q=1&r=2) https://c.example/x_. file:///etc/hosts https://'
    const links = ['https://a.example/b_(c)', 'http://b.example/?q=1&r=2', 'https://c.example/x_']
    await message(page).fill(text)
    await expect(colored(page)).toHaveText(links)
    await startConversation(anvil, page, claude, '/', `${text}\n\`\`\`\nhttps://d.example\n\`\`\``)
    await expect(page.locator('.prompt pre')).toHaveText('https://d.example')
    await expect(page.locator('.prompt').getByRole('link')).toHaveText(links)
  })

  test('have their color at the same place as the text, also in a long text', async ({ page }) => {
    await message(page).focus()
    await page.keyboard.insertText(`${`Some words before ${link}/${'long'.repeat(40)} and after.\n`.repeat(4)}\n`)
    await page.keyboard.type('End')
    const [text, colors] = await Promise.all(
      [message(page), page.locator('.draft')].map((part) =>
        part.evaluate((element) => {
          const { x, y, width, height } = element.getBoundingClientRect()
          return { x, y, width, height, content: element.scrollHeight }
        })
      )
    )
    expect(colors).toEqual(text)
    // The end of the text, with the cursor, is in view.
    const view = await page.locator('.parts').evaluate((parts) => [
      parts.scrollTop > 0,
      parts.scrollHeight - parts.scrollTop - parts.clientHeight < 2
    ])
    expect(view).toEqual([true, true])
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

  test('shows each format while the user types, before the message is sent', async ({ page }) => {
    await message(page).pressSequentially('* ')
    await expect(draft(page).locator('.draft-bullet')).toHaveText('*')
    await message(page).pressSequentially('*one*')
    await expect(draft(page).locator('.draft-italic')).toHaveCSS('font-style', 'italic')
    await message(page).pressSequentially(' **two**')
    await expect(draft(page).locator('.draft-bold')).toHaveText('**two**')
    await message(page).pressSequentially(' `three`')
    await expect(draft(page).locator('.draft-code')).toHaveText('`three`')
  })

  test('shows a command at the start and files in color, with their signs', async ({ anvil, page, claude }) => {
    const text = '/factory read @src/login.ts, not me@example.com\n/other'
    await message(page).pressSequentially('/factory')
    await expect(draft(page).locator('.draft-mention')).toHaveText('/factory')
    await message(page).fill(text)
    await expect(draft(page).locator('.draft-mention')).toHaveText(['/factory', '@src/login.ts'])
    await startConversation(anvil, page, claude, '/', text)
    expect(claude.prompts[0].text).toBe(text)
    const sent = page.locator('.sent-mention')
    await expect(sent).toHaveText(['/factory', '@src/login.ts'])
    await expect(sent.first()).toHaveCSS('color', 'rgb(124, 58, 237)')
    await message(page).fill('/usr/bin is a folder')
    await expect(draft(page)).toHaveCount(0)
  })

  test('keeps each character at its place in the text field', async ({ page }) => {
    await message(page).fill('* one **big** and *small italic words* `code` @src/a.ts https://a.example')
    await page.evaluate(async () => void (await document.fonts.ready))
    const [formatted, plain] = await draft(page).evaluate((draft) => {
      const copy = draft.cloneNode() as HTMLElement
      copy.textContent = draft.textContent
      draft.after(copy)
      return [draft, copy].map((element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        const { width } = range.getBoundingClientRect()
        return width
      })
    })
    expect(Math.abs(formatted - plain)).toBeLessThan(0.5)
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
    claude.failDuringExecution(['One', 'Two'])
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
    await expect(page.getByRole('alert')).toContainText('The folder /no-such-folder does not exist.')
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

test('an answer is as wide as the prompt box', async ({ anvil, page, claude }) => {
  await startConversation(anvil, page, claude, '/')
  claude.answer('long text '.repeat(60))
  const box = (selector: string) => page.locator(selector).boundingBox()
  await expect(page.locator('.answer')).toBeVisible()
  const [answer, prompt] = [(await box('.answer'))!, (await box('.prompt-box'))!]
  expect([answer.x, answer.width]).toEqual([prompt.x, prompt.width])
})
