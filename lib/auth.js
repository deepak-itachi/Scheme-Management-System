'use strict';
// Staff accounts, passwords and sign-in sessions.
const crypto = require('node:crypto');

const COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const LONGEST_SESSION = 12 * 3600e3;
const TRIES = 5;
const WAIT = 5 * 60e3;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${crypto.scryptSync(password.normalize(), salt, 32, COST).toString('hex')}`;
}
function passwordMatches(password, stored) {
  const [salt, hash] = stored.split(':');
  return crypto.timingSafeEqual(crypto.scryptSync(password.normalize(), Buffer.from(salt, 'hex'), 32, COST), Buffer.from(hash, 'hex'));
}
const DUMMY = hashPassword(crypto.randomBytes(12).toString('hex'));

function passwordProblem(p) {
  if (typeof p !== 'string' || p.length < 10) return 'Use a password of at least 10 characters.';
  if (p.length > 200) return 'This password is too long.';
  if (/^(.)\1+$/.test(p) || /^(password|12345678|qwerty)/i.test(p)) return 'This password is too easy to guess.';
  return '';
}

function makeAuth(db, config) {
  const failed = new Map(); // username and address -> { count, until }
  const idle = Math.max(1, config.signOutAfterMinutes) * 60e3;
  const digest = t => crypto.createHash('sha256').update(t).digest('hex');
  const publicUser = u => u && { id: u.id, username: u.username, name: u.name, role: u.role, active: !!u.active };

  function start(user) {
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    db.prepare('DELETE FROM sessions WHERE seen < ? OR created < ?').run(now - idle, now - LONGEST_SESSION);
    db.prepare('INSERT INTO sessions (token, user_id, created, seen) VALUES (?, ?, ?, ?)').run(digest(token), user.id, now, now);
    return token;
  }
  return {
    publicUser,
    start,
    needsSetup: () => !db.prepare('SELECT 1 FROM users').get(),
    signIn(username, password, address) {
      const key = `${String(username).toLowerCase()}|${address}`;
      const f = failed.get(key);
      if (f && f.until > Date.now()) return { error: 'Too many wrong passwords. Wait 5 minutes and try again.' };
      const u = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(String(username));
      const right = passwordMatches(String(password), u ? u.password : DUMMY);
      if (!u || !right) {
        if (failed.size > 5000) failed.clear();
        const count = (f && !f.until ? f.count : 0) + 1;
        failed.set(key, { count, until: count >= TRIES ? Date.now() + WAIT : 0 });
        return { error: 'The username or password is wrong.' };
      }
      failed.delete(key);
      return { user: publicUser(u), token: start(u) };
    },
    who(token) {
      if (!token) return null;
      const now = Date.now();
      const s = db.prepare('SELECT s.seen, s.created, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND u.active = 1').get(digest(token));
      if (!s || now - s.seen > idle || now - s.created > LONGEST_SESSION) return null;
      if (now - s.seen > 20e3) db.prepare('UPDATE sessions SET seen = ? WHERE token = ?').run(now, digest(token));
      return publicUser(s);
    },
    signOut(token) { if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(digest(token)); },
    signOutEverywhere(userId) { db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId); },
    checkPassword(userId, password) { return passwordMatches(String(password), db.prepare('SELECT password FROM users WHERE id = ?').get(userId).password); },
  };
}

module.exports = { makeAuth, hashPassword, passwordProblem };
