interface StateEvent {
  type: 'state'
  workspaces: []
  sessions: []
}

interface AnvilApi {
  getState(): Promise<StateEvent>
}

interface Window {
  anvil: AnvilApi
}
