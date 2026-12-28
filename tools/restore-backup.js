'use strict';
// Puts a backup back:  node tools/restore-backup.js <backup file>
// Stop the program first. The present data is kept beside it, so nothing is lost.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const sqlite = require('node:sqlite');
const { loadConfig } = require('../lib/config');
const { FILE } = require('../lib/db');

const config = loadConfig();
const from = process.argv[2] && [process.argv[2], path.join(config.dataFolder, 'backups', process.argv[2])].find(f => fs.existsSync(f));
const fail = m => { console.error(m); process.exit(1); };
if (!from) fail('Usage: node tools/restore-backup.js <backup file>\nThe backups are in the "backups" folder inside your data folder.');

const probe = net.connect(config.port, config.local ? config.host : '127.0.0.1');
probe.on('connect', () => fail('Stop Scheme Records first, then run this again.'));
probe.on('error', () => {
  try {
    const db = new (sqlite.Database || sqlite.DatabaseSync)(from, { readOnly: true });
    const ok = db.prepare('PRAGMA integrity_check').get().integrity_check;
    const n = db.prepare('SELECT COUNT(*) n FROM students').get().n;
    db.close();
    if (ok !== 'ok') fail('This backup file is damaged. Choose another one.');
    const live = path.join(config.dataFolder, FILE);
    const aside = `${live}.replaced-${Date.now()}`;
    for (const end of ['', '-wal', '-shm']) if (fs.existsSync(live + end)) fs.renameSync(live + end, aside + end);
    fs.copyFileSync(from, live);
    console.log(`Restored ${n} students from ${path.basename(from)}.\nThe earlier data was kept as ${path.basename(aside)}. Start the program again.`);
  } catch (e) { fail(`This backup could not be restored: ${e.message}`); }
});
