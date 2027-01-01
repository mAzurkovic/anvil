type ChatItem = TextItem | ToolItem | SideItem

export interface Turn {
  id: string
  startedAt: number
  endedAt: number
  work: Set<string>
}

// A message, tool calls that go together, or the line of a finished turn.
export type Row = TextItem | SideItem | ToolItem[] | Turn

const isReply = (turn: Item[], index: number) => index > 1 && turn[index - 1].kind === 'user'

export function finishedTurns(items: Item[]) {
  const turns: Turn[] = []
  let current: Item[] = []
  for (const item of items) {
    if (item.kind !== 'turn') {
      current.push(item)
      continue
    }
    const work = current
      .slice(0, current.findLastIndex(({ kind }) => kind === 'tool') + 1)
      .filter(({ kind }, index) => kind === 'tool' || (kind === 'text' && !isReply(current, index)))
    if (work.length) turns.push({ ...item, work: new Set(work.map(({ id }) => id)) })
    current = []
  }
  return turns
}

export function toRows(items: ChatItem[], turns: Turn[], isOpen: (turn: Turn) => boolean) {
  const rows: Row[] = []
  const shown = new Set<Turn>()
  let group: ToolItem[] | null = null
  const turnOf = new Map(turns.flatMap((turn) => [...turn.work].map((id) => [id, turn] as const)))
  for (const item of items) {
    const turn = turnOf.get(item.id)
    if (turn && !shown.has(turn)) {
      shown.add(turn)
      rows.push(turn)
      group = null
    }
    if (turn && !isOpen(turn)) continue
    if (item.kind !== 'tool') {
      rows.push(item)
      group = null
    } else if (group) {
      group.push(item)
    } else {
      group = [item]
      rows.push(group)
    }
  }
  return rows
}
