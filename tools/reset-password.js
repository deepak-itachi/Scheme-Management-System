'use strict';
// Sets a new password when someone is locked out:  node tools/reset-password.js <username>
const crypto = require('node:crypto');
const { loadConfig } = require('../lib/config');
const { openDatabase } = require('../lib/db');
const { hashPassword } = require('../lib/auth');

const db = openDatabase(loadConfig().dataFolder);
const username = process.argv[2];
const user = username && db.prepare('SELECT * FROM users WHERE username = ?').get(username);
if (!user) {
  console.log(`Usage: node tools/reset-password.js <username>\nAccounts: ${db.prepare('SELECT username FROM users').all().map(u => u.username).join(', ') || 'none yet'}`);
  process.exitCode = 1;
} else {
  const password = crypto.randomBytes(9).toString('base64url');
  db.prepare('UPDATE users SET password = ?, active = 1 WHERE id = ?').run(hashPassword(password), user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  console.log(`New password for ${user.username}: ${password}\nSign in with it, then change it under Account.`);
}
db.close();
