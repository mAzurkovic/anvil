import { app, BrowserWindow, Menu, shell } from 'electron'
import { join } from 'node:path'
import { emit } from './events'
import { current } from './state'

function openSettings(window: BrowserWindow) {
  if (current.closeQuestion || window.isDestroyed()) return
  const minimized = window.isMinimized()
  if (minimized) showWindow(window)
  emit({ type: 'settings', toggle: !minimized })
}

export function showWindow(window: BrowserWindow) {
  if (window.isDestroyed()) return
  app.show?.()
  window.restore()
  window.show()
  app.focus({ steal: true })
}

function setMenu(onSettings: () => void) {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        role: 'appMenu',
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { label: 'Settings...', accelerator: 'CommandOrControl+,', click: onSettings },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' }
        ]
      },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' }
    ])
  )
}

export function openWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: true,
    trafficLightPosition: { x: 16, y: 13 },
    webPreferences: { preload: join(__dirname, '../preload/index.js') }
  })

  window.once('ready-to-show', () => {
    window.show()
    app.on('second-instance', () => showWindow(window))
    app.on('activate', () => showWindow(window))
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  window.webContents.on('will-navigate', (event) => {
    if (event.url !== window.webContents.getURL()) event.preventDefault()
  })

  setMenu(() => openSettings(window))
  return window
}
