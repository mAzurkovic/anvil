// Loaded before Anvil: macOS then never shows its windows, so the tests do not take the focus.
require('electron').app.setActivationPolicy('prohibited')
