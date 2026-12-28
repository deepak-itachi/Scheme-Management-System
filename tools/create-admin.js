'use strict';
// Makes an administrator account from the command line, for a server without a browser:
//   node tools/create-admin.js <username> "<full name>"
const crypto = require('node:crypto');
const { loadConfig } = require('../lib/config');
const { openDatabase } = require('../lib/db');
const { hashPassword } = require('../lib/auth');

const [, , username, name] = process.argv;
if (!/^[\w.-]{3,40}$/.test(username || '') || !name) {
  console.log('Usage: node tools/create-admin.js <username> "<full name>"');
  process.exit(1);
}
const db = openDatabase(loadConfig().dataFolder);
if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
  console.log('This username is already in use. To set a new password, use tools/reset-password.js.');
  process.exitCode = 1;
} else {
  const password = crypto.randomBytes(9).toString('base64url');
  db.prepare("INSERT INTO users (username, name, role, password) VALUES (?, ?, 'admin', ?)").run(username, name, hashPassword(password));
  console.log(`Account ${username} is ready. First password: ${password}\nSign in with it, then change it under Account.`);
}
db.close();
