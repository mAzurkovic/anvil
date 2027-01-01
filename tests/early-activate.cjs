// Loads before Anvil, so that it never misses the window.
const { app } = require('electron')

app.once('browser-window-created', (_, window) => {
  setImmediate(() => app.emit('activate'))
  window.prependOnceListener('ready-to-show', () => {
    globalThis.visibleTooEarly = window.isVisible()
  })
})
