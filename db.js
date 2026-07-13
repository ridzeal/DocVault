import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'vault.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS docs (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    project TEXT,
    tags TEXT,
    path TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
    title,
    tags,
    body,
    content='docs',
    content_rowid='id',
    tokenize='unicode61'
  );

  CREATE TRIGGER IF NOT EXISTS docs_ai AFTER INSERT ON docs BEGIN
    INSERT INTO docs_fts(rowid, title, tags, body)
    VALUES (new.id, new.title, new.tags, '');
  END;

  CREATE TRIGGER IF NOT EXISTS docs_ad AFTER DELETE ON docs BEGIN
    INSERT INTO docs_fts(docs_fts, rowid, title, tags, body)
    VALUES ('delete', old.id, old.title, old.tags, '');
  END;

  CREATE TRIGGER IF NOT EXISTS docs_au AFTER UPDATE ON docs BEGIN
    INSERT INTO docs_fts(docs_fts, rowid, title, tags, body)
    VALUES ('delete', old.id, old.title, old.tags, '');
    INSERT INTO docs_fts(rowid, title, tags, body)
    VALUES (new.id, new.title, new.tags, '');
  END;
`);

export default db;
