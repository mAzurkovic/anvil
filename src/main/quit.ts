import { app, powerMonitor, type BrowserWindow } from 'electron'
import { endProcesses } from './agents/processes'
import { agentsIn, askToClose, countWorking, saveBeforeQuit } from './closing'
import { sessions, current } from './state'
import { showWindow } from './window'

export function handleQuit(window: BrowserWindow) {
  let agentsEnded = false

  window.on('close', (event) => {
    event.preventDefault()
    app.quit()
  })

  app.on('before-quit', (event) => {
    if (agentsEnded) return
    event.preventDefault()
    const count = countWorking([...sessions.values()])
    const canAsk = !window.isDestroyed() && !window.webContents.isCrashed()
    if (!canAsk || (!current.closeQuestion && !count)) return stopAndQuit()
    showWindow(window)
    askToClose(
      {
        title: `Stop ${agentsIn(count)} and quit?`,
        text: 'You can continue the chats after a restart.',
        button: 'Stop and quit'
      },
      stopAndQuit
    )
  })

  powerMonitor.on('shutdown', stopAndQuit)

  async function stopAndQuit() {
    if (current.quitting) return
    current.quitting = true
    if (!window.isDestroyed()) window.destroy()
    saveBeforeQuit()
    await endProcesses()
    agentsEnded = true
    app.quit()
  }
}
