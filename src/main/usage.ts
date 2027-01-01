import { agentIds } from '../shared/providers'
import { agents } from './agents'
import { current, showState } from './state'

const updating = new Set<Agent>()
const requested = new Set<Agent>()

export async function updateUsage(agent: Agent) {
  requested.add(agent)
  if (updating.has(agent)) return
  updating.add(agent)
  while (requested.delete(agent)) {
    try {
      const loaded = await agents[agent].loadUsage()
      current.usage[agent] = { ...loaded, updatedAt: Date.now(), failed: false }
    } catch (error) {
      console.error(error)
      current.usage[agent] = { ...current.usage[agent], failed: true }
    }
    showState()
  }
  updating.delete(agent)
}

export function updateAllUsage() {
  for (const agent of agentIds) updateUsage(agent)
}
