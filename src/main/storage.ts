import { DatabaseSync } from 'node:sqlite'
import { defaultAgent } from '../shared/providers'

export const optionNames = ['model', 'effort', 'mode'] as const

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
  chosen: (keyof Options)[]
}

export interface SavedItem {
  sessionId: string
  item: Item
}

interface SavedState {
  workspaces: Iterable<SavedWorkspace>
  sessions: Iterable<SavedSession>
  front: SavedWorkspace
  defaults: Options
  sound: boolean
  theme: string
  // Only to save all of them again.
  items?: SavedItem[]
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
    CREATE TABLE IF NOT EXISTS setting(key PRIMARY KEY, value);
    CREATE TABLE IF NOT EXISTS picture(id PRIMARY KEY, sessionId, data);
    DELETE FROM picture WHERE id NOT IN (
      SELECT value FROM item, json_each(item.data, '$.pictures')
    );
  `)
  const hasColumn = database.prepare("SELECT 1 FROM pragma_table_info('session') WHERE name = ?")
  const addedColumns = [
    'unread', 'updatedAt', 'model', 'effort', 'mode', 'reportedModel', 'reportedMode', 'chosen',
    'agent'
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
       model, effort, mode, reportedModel, reportedMode, chosen, agent
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  const upsertSetting = database.prepare('INSERT OR REPLACE INTO setting(key, value) VALUES (?, ?)')
  const upsertItem = database.prepare(
    `INSERT INTO item(sessionId, id, data) VALUES (?, ?, ?)
     ON CONFLICT(sessionId, id) DO UPDATE SET data = excluded.data`
  )
  const insertPicture = database.prepare(
    'INSERT OR IGNORE INTO picture(id, sessionId, data) VALUES (?, ?, ?)'
  )
  const selectPicture = database.prepare('SELECT data FROM picture WHERE id = ?')
  const removeItem = database.prepare('DELETE FROM item WHERE sessionId = ? AND id = ?')

  function read<Row>(table: string) {
    return database.prepare(`SELECT * FROM ${table} ORDER BY position`).all() as Row[]
  }

  function saveItem(sessionId: string, item: Item) {
    upsertItem.run(sessionId, item.id, JSON.stringify(item))
  }

  return {
    load() {
      const { sound, theme, ...defaults } = Object.fromEntries(
        database.prepare('SELECT key, value FROM setting').all().map(({ key, value }) => [key, value])
      )
      return {
        workspaces: read<SavedWorkspace & { inFront: number }>('workspace'),
        sessions: read<Omit<SavedSession, 'chosen'> & { chosen: string | null }>('session').map((session) => ({
          ...session,
          agent: session.agent ?? defaultAgent,
          unread: Boolean(session.unread),
          chosen: session.chosen
            ? (JSON.parse(session.chosen) as SavedSession['chosen'])
            : optionNames.filter((name) => session[name] !== null)
        })),
        defaults: defaults as Partial<Options>,
        sound: sound !== 0,
        theme: theme as string | undefined,
        items: read<{ sessionId: string; data: string }>('item').map(({ sessionId, data }) => ({
          sessionId,
          item: JSON.parse(data) as Item
        }))
      }
    },
    saveState({ workspaces, sessions, front, defaults, sound, theme, items }: SavedState) {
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
            session.reportedMode,
            JSON.stringify(session.chosen),
            session.agent
          )
        }
        for (const name of ['agent', ...optionNames] as const) upsertSetting.run(name, defaults[name])
        upsertSetting.run('sound', Number(sound))
        upsertSetting.run('theme', theme)
        if (items) {
          database.exec('DELETE FROM item')
          for (const { sessionId, item } of items) saveItem(sessionId, item)
        }
        database.exec(`
          DELETE FROM item WHERE sessionId NOT IN (SELECT id FROM session);
          DELETE FROM picture WHERE sessionId NOT IN (SELECT id FROM session);
          COMMIT
        `)
      } catch (error) {
        if (database.isTransaction) database.exec('ROLLBACK')
        throw error
      }
    },
    saveItem,
    savePicture(sessionId: string, id: string, data: Uint8Array) {
      insertPicture.run(id, sessionId, data)
    },
    loadPicture(id: string) {
      return selectPicture.get(id)?.data as Uint8Array<ArrayBuffer> | undefined
    },
    deleteItem(sessionId: string, itemId: string) {
      removeItem.run(sessionId, itemId)
    },
    close() {
      database.close()
    }
  }
}
