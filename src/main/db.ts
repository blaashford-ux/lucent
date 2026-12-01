import Database from 'better-sqlite3'

export type Db = Database.Database

const MIGRATIONS: string[] = [
  `
  CREATE TABLE project (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, default_style TEXT NOT NULL DEFAULT '');
  CREATE TABLE document (id TEXT PRIMARY KEY, name TEXT NOT NULL, json TEXT NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE generation (
    id TEXT PRIMARY KEY, client_id TEXT UNIQUE, document_id TEXT, parent_id TEXT, mode TEXT NOT NULL, status TEXT NOT NULL,
    prompt TEXT NOT NULL DEFAULT '', fields TEXT NOT NULL DEFAULT '{}', request TEXT NOT NULL DEFAULT '{}',
    files TEXT NOT NULL DEFAULT '[]', raw_files TEXT NOT NULL DEFAULT '[]', usage TEXT, cost REAL NOT NULL DEFAULT 0,
    error TEXT, accepted INTEGER NOT NULL DEFAULT 0, discarded INTEGER NOT NULL DEFAULT 0, favourite INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, finished_at INTEGER
  );
  CREATE INDEX generation_doc ON generation(document_id, created_at);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `
]

export function openDb(file: string): Db {
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  migrate(db, MIGRATIONS)
  return db
}

export function migrate(db: Db, migrations: string[]): void {
  const cur = db.pragma('user_version', { simple: true }) as number
  for (let v = cur; v < migrations.length; v++) {
    db.transaction(() => {
      db.exec(migrations[v])
      db.pragma(`user_version = ${v + 1}`)
    })()
  }
}

/** Extra migrations can be appended by later milestones; never edit an existing one. */
export const PROJECT_MIGRATIONS = MIGRATIONS
