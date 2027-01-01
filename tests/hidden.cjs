const { app, dialog, ipcMain } = require('electron')
const childProcess = require('node:child_process')

if (!app.commandLine.getSwitchValue('user-data-dir')) {
  console.error('The tests must start Anvil with --user-data-dir.')
  process.exit(1)
}

// Loaded before Anvil, so the tests do not disturb the user. The app never takes the focus.
app.setActivationPolicy?.('prohibited')

dialog.showErrorBox = (title, content) => console.error(`${title}\n${content}`)

const alerts = { sounds: [], badges: [] }
globalThis.alerts = alerts
app.setBadgeCount = (count) => alerts.badges.push(count) > 0
childProcess.execFile = new Proxy(childProcess.execFile, {
  apply(execFile, self, [file, ...rest]) {
    if (file === '/usr/bin/afplay') alerts.sounds.push(rest[0])
    else return Reflect.apply(execFile, self, [file, ...rest])
  }
})

app.on('browser-window-created', (_, window) => {
  // The real mouse pointer must not interrupt a test, for example in the middle of a drag.
  window.setIgnoreMouseEvents(true)
  // macOS can still draw the window, so it is transparent.
  // Linux draws a transparent window only about once a second, and its tests run without a screen.
  if (process.platform === 'darwin') window.setOpacity(0)
})

// Each update of the screen can arrive late, as on a slow machine.
const delay = Number(process.env.SCREEN_DELAY_MS)
if (delay) {
  app.on('web-contents-created', (_, contents) => {
    const send = contents.send.bind(contents)
    let page = 0
    contents.on('did-navigate', () => page++)
    contents.send = (...args) => {
      const receiver = page
      // As without the delay, a page does not get the updates that were sent before it loaded.
      setTimeout(() => contents.isDestroyed() || receiver !== page || send(...args), delay)
    }
  })
  // The first state must be as late as the updates. If not, an older update replaces it.
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) =>
    handle(channel, channel !== 'getState' ? listener : async (...args) => {
      const reply = await listener(...args)
      await new Promise((resolve) => setTimeout(resolve, delay))
      return reply
    })
}
