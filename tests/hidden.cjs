const { app, dialog } = require('electron')

if (!app.commandLine.getSwitchValue('user-data-dir')) {
  console.error('The tests must start Anvil with --user-data-dir.')
  process.exit(1)
}

// Loaded before Anvil, so the tests do not disturb the user. The app never takes the focus.
app.setActivationPolicy('prohibited')

dialog.showErrorBox = (title, content) => console.error(`${title}\n${content}`)

// macOS can still draw the window, so it is transparent and lets clicks through.
app.on('browser-window-created', (_, window) => {
  window.setOpacity(0)
  window.setIgnoreMouseEvents(true)
})
