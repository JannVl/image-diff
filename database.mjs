import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('jobs.db');

db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        threshold INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        result TEXT,
        error TEXT,
        started_at TEXT,
        finished_at TEXT
    )
`);

export default db;
