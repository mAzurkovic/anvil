import { DatabaseSync } from 'node:sqlite'

export interface SavedWorkspace {
  id: string
  name: string | null
  color: string
  folder: string | null
  front: string
}

export interface SavedSession extends Options {
  id: string
  workspaceId: string
  title: string
  folder: string | null
  resumeId: string | null
  unread: boolean
  updatedAt: number | null
  reportedModel: string | null
  reportedMode: string | null
}

export interface SavedItem {
  sessionId: string
  item: Item
}

export function openStorage(file: string) {
  const database = new DatabaseSync(file)
  database.exec(`
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS workspace(
      position INTEGER PRIMARY KEY, id, name, color, folder, front, inFront
    );
    CREATE TABLE IF NOT EXISTS session(
      position INTEGER PRIMARY KEY, id, workspaceId, title, folder, resumeId
    );
    CREATE TABLE IF NOT EXISTS item(
      position INTEGER PRIMARY KEY, sessionId, id, data, UNIQUE(sessionId, id)
    );
  `)
  const hasColumn = database.prepare("SELECT 1 FROM pragma_table_info('session') WHERE name = ?")
  const addedColumns = [
    'unread', 'updatedAt', 'model', 'effort', 'mode', 'reportedModel', 'reportedMode'
  ]
  for (const column of addedColumns) {
    if (!hasColumn.get(column)) database.exec(`ALTER TABLE session ADD COLUMN ${column}`)
  }
  const insertWorkspace = database.prepare(
    'INSERT INTO workspace(id, name, color, folder, front, inFront) VALUES (?, ?, ?, ?, ?, ?)'
  )
  const insertSession = database.prepare(
    `INSERT INTO session(
       id, workspaceId, title, folder, resumeId, unread, updatedAt,
       model, effort, mode, reportedModel, reportedMode
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  const upsertItem = database.prepare(
    `INSERT INTO item(sessionId, id, data) VALUES (?, ?, ?)
     ON CONFLICT(sessionId, id) DO UPDATE SET data = excluded.data`
  )
  const removeItem = database.prepare('DELETE FROM item WHERE sessionId = ? AND id = ?')

  function read<Row>(table: string) {
    return database.prepare(`SELECT * FROM ${table} ORDER BY position`).all() as Row[]
  }

  function saveItem(sessionId: string, item: Item) {
    upsertItem.run(sessionId, item.id, JSON.stringify(item))
  }

  return {
    load() {
      return {
        workspaces: read<SavedWorkspace & { inFront: number }>('workspace'),
        sessions: read<SavedSession>('session').map((session) => ({
          ...session,
          unread: Boolean(session.unread)
        })),
        items: read<{ sessionId: string; data: string }>('item').map(({ sessionId, data }) => ({
          sessionId,
          item: JSON.parse(data) as Item
        }))
      }
    },
    saveState(
      workspaces: Iterable<SavedWorkspace>,
      sessions: Iterable<SavedSession>,
      front: SavedWorkspace,
      items?: SavedItem[]
    ) {
      database.exec('BEGIN IMMEDIATE')
      try {
        database.exec('DELETE FROM workspace; DELETE FROM session')
        for (const workspace of workspaces) {
          const { id, name, color, folder, front: frontSession } = workspace
          insertWorkspace.run(id, name, color, folder, frontSession, Number(workspace === front))
        }
        for (const session of sessions) {
          insertSession.run(
            session.id,
            session.workspaceId,
            session.title,
            session.folder,
            session.resumeId,
            Number(session.unread),
            session.updatedAt,
            session.model,
            session.effort,
            session.mode,
            session.reportedModel,
            session.reportedMode
          )
        }
        if (items) {
          database.exec('DELETE FROM item')
          for (const { sessionId, item } of items) saveItem(sessionId, item)
        }
        database.exec('DELETE FROM item WHERE sessionId NOT IN (SELECT id FROM session); COMMIT')
      } catch (error) {
        if (database.isTransaction) database.exec('ROLLBACK')
        throw error
      }
    },
    saveItem,
    deleteItem(sessionId: string, itemId: string) {
      removeItem.run(sessionId, itemId)
    },
    close() {
      database.close()
    }
  }
}
