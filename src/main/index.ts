import { app, net, protocol } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { pictureType } from '../shared/files'
import { agentIds } from '../shared/providers'
import { agents } from './agents'
import { updateAlerts } from './alerts'
import { sendEventsTo } from './events'
import { models } from './options'
import { handleQuit } from './quit'
import { handleRequests } from './requests'
import { applyDefaults } from './sessions'
import { loadPicture, openSavedData, showState, current, stateEvent, updateAgentOptions } from './state'
import { updateAllUsage } from './usage'
import { openWindow } from './window'

if (app.isPackaged && !app.requestSingleInstanceLock()) app.exit()

protocol.registerSchemesAsPrivileged([
  { scheme: 'anvil', privileges: { standard: true, secure: true } }
])

function serveFiles() {
  protocol.handle('anvil', (request) => {
    const { host, pathname } = new URL(request.url)
    if (host === 'picture') {
      const data = loadPicture(pathname.slice(1))
      if (!data) return new Response(null, { status: 404 })
      return new Response(data, { headers: { 'content-type': pictureType(data)! } })
    }
    const file = join(__dirname, '../renderer', pathname)
    return net.fetch(pathToFileURL(file).href)
  })
}

async function loadModels(agent: Agent) {
  models[agent] = await agents[agent].loadModels()
  applyDefaults()
}

function loadAllModels() {
  for (const agent of agentIds) {
    const provider = agents[agent]
    loadModels(agent)
      .then(() => {
        if (provider.reportEmptyModels) current.problems[agent] = models[agent].length ? null : 'failed'
      })
      .catch((error) => {
        console.error(error)
        const problem = provider.classifyProblem?.(error) ?? null
        if (problem !== null) current.problems[agent] = problem
      })
      .then(showState)
  }
}

app.whenReady().then(() => {
  if (!openSavedData()) return app.exit()

  // The packaged app has its icon in the bundle. Without this, `npm run dev` shows the Electron icon.
  if (!app.isPackaged) app.dock?.setIcon(join(__dirname, '../../resources/icon.png'))

  serveFiles()
  const window = openWindow()
  sendEventsTo(window)
  handleQuit(window)
  handleRequests(window)

  updateAlerts(stateEvent())
  loadAllModels()
  updateAgentOptions()
  updateAllUsage()

  window.loadURL(process.env.ELECTRON_RENDERER_URL ?? 'anvil://app/index.html')
})
