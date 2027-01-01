import type { BrowserWindow } from 'electron'
import { updateAlerts } from './alerts'

let window: BrowserWindow | undefined

export function sendEventsTo(receiver: BrowserWindow) {
  window = receiver
}

export function emit(event: AnvilEvent) {
  if (!window || window.isDestroyed()) return
  window.webContents.send('event', event)
  if (event.type === 'state') updateAlerts(event)
}
