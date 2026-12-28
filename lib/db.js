'use strict';
// Opens the database, creates its tables, and makes backups.
const fs = require('node:fs');
const path = require('node:path');
const sqlite = require('node:sqlite');

const Database = sqlite.Database || sqlite.DatabaseSync; // renamed in newer Node.js versions
const FILE = 'scheme-records.db';

// Each entry moves the database one version forward. Add to the end; never edit an old one.
const VERSIONS = [`
  CREATE TABLE students (
    id INTEGER PRIMARY KEY,
    reg TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    department TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT '',
    degree TEXT NOT NULL DEFAULT '',
    batch TEXT NOT NULL DEFAULT '',
    community TEXT NOT NULL DEFAULT '',
    income REAL,
    first_graduate TEXT NOT NULL DEFAULT '',
    school_type TEXT NOT NULL DEFAULT '',
    stay TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX students_group ON students (department, batch, level);
  CREATE TABLE claims (
    id INTEGER PRIMARY KEY,
    student_id INTEGER NOT NULL REFERENCES students (id) ON DELETE CASCADE,
    scheme TEXT NOT NULL COLLATE NOCASE,
    academic_year TEXT NOT NULL DEFAULT '',
    semester INTEGER NOT NULL DEFAULT 0,
    given_by TEXT NOT NULL DEFAULT '',
    amount REAL,
    status TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    UNIQUE (student_id, scheme, academic_year, semester)
  );
  CREATE TABLE departments (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
    password TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created INTEGER NOT NULL,
    seen INTEGER NOT NULL
  );
  CREATE TABLE history (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    username TEXT NOT NULL,
    action TEXT NOT NULL,
    kind TEXT NOT NULL,
    reg TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
    record_id INTEGER,
    summary TEXT NOT NULL,
    before TEXT,
    after TEXT,
    undone INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX history_reg ON history (reg);
`, `
  CREATE INDEX history_record ON history (kind, record_id);
`];

function openDatabase(folder) {
  fs.mkdirSync(folder, { recursive: true });
  const db = new Database(path.join(folder, FILE));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const have = db.prepare('PRAGMA user_version').get().user_version;
  if (have > VERSIONS.length) throw new Error('This data was made by a newer version of the program.');
  for (let v = have; v < VERSIONS.length; v++) {
    inTransaction(db, () => { db.exec(VERSIONS[v]); db.exec(`PRAGMA user_version = ${v + 1}`); });
  }
  return db;
}

function inTransaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const pad = n => String(n).padStart(2, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

// Writes a complete copy of the database. Returns the file name, and a warning if the second copy failed.
function backup(db, config, label = 'daily') {
  const folder = path.join(config.dataFolder, 'backups');
  fs.mkdirSync(folder, { recursive: true });
  let name = `${stamp()}_${label}.db`;
  for (let i = 2; fs.existsSync(path.join(folder, name)); i++) name = `${stamp()}_${label}-${i}.db`;
  db.prepare('VACUUM INTO ?').run(path.join(folder, name));
  let warning = '';
  if (config.secondBackupFolder) {
    try {
      fs.mkdirSync(config.secondBackupFolder, { recursive: true });
      fs.copyFileSync(path.join(folder, name), path.join(config.secondBackupFolder, name));
      prune(config.secondBackupFolder, config.backupsToKeep);
    } catch (e) {
      warning = `The second backup folder could not be used: ${e.message}`;
    }
  }
  prune(folder, config.backupsToKeep);
  return { name, warning };
}

const backupFiles = folder => (fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter(f => /^\d{4}-\d\d-\d\d_\d{6}_[\w-]+\.db$/.test(f)).sort();
function prune(folder, keep) {
  for (const f of backupFiles(folder).slice(0, -Math.max(1, keep))) fs.unlinkSync(path.join(folder, f));
}
const listBackups = config => backupFiles(path.join(config.dataFolder, 'backups')).reverse();
const backedUpToday = config => listBackups(config).some(f => f.startsWith(stamp().slice(0, 10)) && f.includes('_daily'));

module.exports = { openDatabase, inTransaction, backup, listBackups, backedUpToday, FILE };
