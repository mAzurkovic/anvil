const { app } = require('electron')

// Loaded before Anvil, so the tests do not disturb the user. The app never takes the focus.
app.setActivationPolicy('prohibited')

// macOS can still draw the window, so it is transparent and lets clicks through.
app.on('browser-window-created', (_, window) => {
  window.setOpacity(0)
  window.setIgnoreMouseEvents(true)
})
