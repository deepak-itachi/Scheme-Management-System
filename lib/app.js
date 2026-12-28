'use strict';
// The web server: serves the pages in public/ and the /api/ requests they make.
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { STUDENT_FIELDS, CLAIM_FIELDS } = require('./rules');
const { openDatabase, inTransaction, backup, listBackups, backedUpToday } = require('./db');
const { makeAuth, hashPassword, passwordProblem } = require('./auth');
const { makeRecords, Problem } = require('./records');

const PUBLIC = path.join(__dirname, '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const FILES = new Set(['index.html', 'app.css', 'app.js', 'icon.svg', 'logo.png', 'campus.webp', 'vendor/exceljs.min.js', 'fonts/anek-latin.woff2', 'fonts/anek-latin-ext.woff2']);
const BIGGEST = 60 * 1024 * 1024;
const RANK = { viewer: 1, editor: 2, admin: 3 };

function createApp(config) {
  const db = openDatabase(config.dataFolder);
  const auth = makeAuth(db, config);
  const records = makeRecords(db, config);
  const cookie = `scheme_${config.port}`;

  const setCookie = token => `${cookie}=${token}; Path=/; HttpOnly; SameSite=Strict${config.https || config.behindHttpsProxy ? '; Secure' : ''}${token ? '' : '; Max-Age=0'}`;
  const tokenOf = req => (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(`${cookie}=`))?.slice(cookie.length + 1);
  // Behind a proxy the visitor's address is the last one that the proxy added.
  const addressOf = req => (config.behindHttpsProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress;
  const info = () => ({ signOutAfterMinutes: config.signOutAfterMinutes });

  function newUser(b, role) {
    const username = String(b.username || '').trim();
    const name = String(b.name || '').trim().slice(0, 100);
    if (!/^[\w.-]{3,40}$/.test(username)) throw new Problem('A username needs 3 to 40 letters, digits, dots or dashes, without spaces.');
    if (!name) throw new Problem('Enter the person’s name.');
    if (!RANK[role]) throw new Problem('Choose what this person can do.');
    const p = passwordProblem(b.password);
    if (p) throw new Problem(p);
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new Problem('This username is already in use.');
    const id = Number(db.prepare('INSERT INTO users (username, name, role, password) VALUES (?, ?, ?, ?)').run(username, name, role, hashPassword(b.password)).lastInsertRowid);
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  }
  const activeAdmins = () => db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND active = 1").get().n;

  // method, address, lowest role that may use it (null = anyone), work({ user, body, query, id, req, res })
  const ROUTES = [
    ['GET', '/api/me', null, ({ user }) => ({ ...info(), user, needsSetup: auth.needsSetup() })],
    ['POST', '/api/setup', null, ({ body, req, res }) => {
      const here = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !config.behindHttpsProxy && !req.headers['x-forwarded-for'];
      if (!auth.needsSetup()) throw new Problem('The first account already exists. Sign in instead.', 403);
      if (!here) throw new Problem('Create the first account on the computer where the program runs, or there with tools/create-admin.js.', 403);
      const u = newUser(body, 'admin');
      res.setHeader('Set-Cookie', setCookie(auth.start(u)));
      records.log(u.username, 'added', 'account', '', u.id, `Created the first account, ${u.username}`);
      return { user: auth.publicUser(u) };
    }],
    ['POST', '/api/sign-in', null, ({ body, req, res }) => {
      const r = auth.signIn(body.username || '', body.password || '', addressOf(req));
      if (r.error) throw new Problem(r.error, 403);
      res.setHeader('Set-Cookie', setCookie(r.token));
      return { user: r.user };
    }],
    ['POST', '/api/sign-out', null, ({ req, res }) => { auth.signOut(tokenOf(req)); res.setHeader('Set-Cookie', setCookie('')); return {}; }],
    ['POST', '/api/password', 'viewer', ({ user, body, res }) => {
      if (!auth.checkPassword(user.id, body.current || '')) throw new Problem('Your current password is wrong.');
      const p = passwordProblem(body.password);
      if (p) throw new Problem(p);
      db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashPassword(body.password), user.id);
      auth.signOutEverywhere(user.id);
      res.setHeader('Set-Cookie', setCookie(auth.start(user)));
      return {};
    }],

    ['GET', '/api/choices', 'viewer', () => ({ studentFields: STUDENT_FIELDS, claimFields: CLAIM_FIELDS, ...records.choices() })],
    ['GET', '/api/students', 'viewer', ({ query }) => records.search(query)],
    ['GET', '/api/students/:id', 'viewer', ({ id }) => records.open(id)],
    ['POST', '/api/students', 'editor', ({ user, body }) => records.addStudent(user.username, body)],
    ['PUT', '/api/students/:id', 'editor', ({ user, id, body }) => records.editStudent(user.username, id, body)],
    ['DELETE', '/api/students/:id', 'editor', ({ user, id, body }) => records.deleteStudent(user.username, id, body)],
    ['POST', '/api/students/:id/claims', 'editor', ({ user, id, body }) => records.addClaim(user.username, id, body)],
    ['PUT', '/api/claims/:id', 'editor', ({ user, id, body }) => records.editClaim(user.username, id, body)],
    ['DELETE', '/api/claims/:id', 'editor', ({ user, id, body }) => records.deleteClaim(user.username, id, body)],
    ['GET', '/api/dashboard', 'viewer', ({ query }) => records.dashboard(query)],
    ['GET', '/api/departments', 'viewer', () => records.departments()],
    ['POST', '/api/departments', 'editor', ({ user, body }) => records.saveDepartments(user.username, body.departments)],
    ['DELETE', '/api/departments/:id', 'editor', ({ user, id }) => records.removeDepartment(user.username, id)],
    ['GET', '/api/history', 'editor', ({ query }) => records.history(query)],
    ['POST', '/api/history/:id/undo', 'editor', ({ user, id }) => records.undo(user.username, id)],
    ['GET', '/api/export/students', 'viewer', ({ user, query }) => exported(user, records.exportStudents(query))],
    ['GET', '/api/export/claims', 'viewer', ({ user, query }) => exported(user, records.exportClaims(query))],
    ['POST', '/api/import/check', 'editor', ({ body }) => records.check(body.rows)],
    ['POST', '/api/import', 'editor', ({ user, body }) => {
      const b = backup(db, config, 'before-import');
      return { ...records.importRows(user.username, body.rows), backup: b.name };
    }],

    ['GET', '/api/users', 'admin', () => ({ users: db.prepare('SELECT * FROM users ORDER BY username').all().map(auth.publicUser) })],
    ['POST', '/api/users', 'admin', ({ user, body }) => {
      const u = newUser(body, body.role);
      records.log(user.username, 'added', 'account', '', u.id, `Added account ${u.username} (${u.role})`);
      return {};
    }],
    ['PUT', '/api/users/:id', 'admin', ({ user, id, body }) => {
      const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id) || 0);
      if (!u) throw new Problem('This account no longer exists.', 404);
      const role = body.role ?? u.role;
      const active = body.active === undefined ? u.active : body.active ? 1 : 0;
      if (!RANK[role]) throw new Problem('Choose what this person can do.');
      if (body.password) { const p = passwordProblem(body.password); if (p) throw new Problem(p); }
      if (u.role === 'admin' && u.active && (role !== 'admin' || !active) && activeAdmins() === 1) throw new Problem('Keep at least one active administrator.');
      inTransaction(db, () => {
        db.prepare('UPDATE users SET role = ?, active = ?, password = ? WHERE id = ?').run(role, active, body.password ? hashPassword(body.password) : u.password, u.id);
        if (u.id !== user.id || !active) auth.signOutEverywhere(u.id);
        records.log(user.username, 'changed', 'account', '', u.id, `Account ${u.username}: ${role}, ${active ? 'active' : 'switched off'}${body.password ? ', new password' : ''}`);
      });
      return {};
    }],
    ['GET', '/api/backups', 'admin', () => ({ folder: path.join(config.dataFolder, 'backups'), second: config.secondBackupFolder, files: listBackups(config).slice(0, 10) })],
    ['POST', '/api/backups', 'admin', () => backup(db, config, 'manual')],
  ].map(([method, address, role, work]) => ({ method, role, work, match: new RegExp(`^${address.replace(':id', '(\\d+)')}$`) }));

  function exported(user, t) {
    records.log(user.username, 'exported', 'export', '', null, `Exported ${t.rows.length} rows to Excel`);
    return t;
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const parts = [];
      let size = 0;
      req.on('data', d => {
        size += d.length;
        if (size > BIGGEST) { reject(new Problem('This file is too large. Split it into smaller files.', 413)); req.destroy(); } else parts.push(d);
      });
      req.on('error', reject);
      req.on('end', () => {
        try {
          const b = size ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {};
          resolve(b && typeof b === 'object' ? b : {});
        } catch { reject(new Problem('The request could not be read.')); }
      });
    });
  }

  function send(res, code, value) {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(value));
  }

  async function api(req, res, url) {
    const known = ROUTES.filter(r => r.match.test(url.pathname));
    const route = known.find(r => r.method === req.method);
    if (!route) throw new Problem('Not found.', known.length ? 405 : 404);
    if (req.method !== 'GET') { // changes are accepted only from this program's own pages
      const from = req.headers.origin;
      if ((from && URL.parse(from)?.host !== req.headers.host) || !/^application\/json/.test(req.headers['content-type'] || '')) throw new Problem('This request was refused.', 403);
    }
    const user = auth.who(tokenOf(req));
    if (route.role && !user) throw new Problem('Sign in to continue.', 401);
    if (route.role && RANK[user.role] < RANK[route.role]) throw new Problem('Your account is not allowed to do this.', 403);
    const body = req.method === 'GET' ? {} : await readBody(req);
    const result = route.work({ user, body, req, res, query: Object.fromEntries(url.searchParams), id: route.match.exec(url.pathname)[1] });
    send(res, 200, result);
  }

  async function handle(req, res) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (config.https) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
    try {
      const url = URL.parse(req.url, 'http://x');
      if (!url) throw new Problem('Not found.', 404);
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (!FILES.has(file) || req.method !== 'GET') throw new Problem('Not found.', 404);
      res.setHeader('Content-Type', TYPES[path.extname(file)]);
      res.setHeader('Cache-Control', 'no-cache');
      res.end(fs.readFileSync(path.join(PUBLIC, file)));
    } catch (e) {
      if (!(e instanceof Problem)) console.error(new Date().toISOString(), req.method, e);
      if (!res.headersSent) send(res, e instanceof Problem ? e.code : 500, { error: e instanceof Problem ? e.message : 'Something went wrong and nothing was changed. Details are in the program window or in program.log.' });
    }
  }

  const server = config.https
    ? https.createServer({ cert: fs.readFileSync(config.httpsCertificateFile), key: fs.readFileSync(config.httpsKeyFile) }, handle)
    : http.createServer(handle);

  function dailyBackup() {
    try {
      if (!backedUpToday(config)) {
        const b = backup(db, config);
        console.log(`Backup made: ${b.name}`);
        if (b.warning) console.error(b.warning);
      }
    } catch (e) { console.error('The daily backup failed:', e.message); }
  }
  let timer;
  return {
    db, records, server,
    startBackups() { dailyBackup(); timer = setInterval(dailyBackup, 3600e3); timer.unref(); },
    close() { clearInterval(timer); server.closeAllConnections(); server.close(); db.close(); },
  };
}

module.exports = { createApp };
