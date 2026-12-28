'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../lib/app');
const { listBackups } = require('../lib/db');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'scheme-'));
const config = { port: 0, dataFolder: path.join(folder, 'data'), secondBackupFolder: path.join(folder, 'second'), backupsToKeep: 3, signOutAfterMinutes: 30, onlyTenDigitRegisterNumbers: true };
let app;
let base;
const cookies = {};

async function call(who, method, address, body, headers = {}) {
  const res = await fetch(base + address, { method, headers: { ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }), Cookie: cookies[who] || '', ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
  const set = res.headers.get('set-cookie');
  if (set) cookies[who] = set.split(';')[0];
  return { code: res.status, ...(await res.json()) };
}
const row = (line, student, claim = {}) => ({ line, student, claim });
const PW = 'a-long-test-word';

test.before(async () => {
  app = createApp(config);
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
test.after(() => { app.close(); fs.rmSync(folder, { recursive: true, force: true }); });

test('starts empty, and nothing is readable without signing in', async () => {
  assert.equal((await call('x', 'GET', '/api/me')).needsSetup, true);
  for (const a of ['/api/students', '/api/dashboard', '/api/history', '/api/export/students', '/api/users', '/api/choices', '/api/departments', '/api/backups']) assert.equal((await call('x', 'GET', a)).code, 401, a);
  for (const a of ['/../config.json', '/%2e%2e/config.json', '/lib/app.js', '/data/scheme-records.db']) assert.equal((await fetch(base + a)).status, 404, a);
});

test('first account, sign-in and wrong passwords', async () => {
  assert.equal((await call('admin', 'POST', '/api/setup', { username: 'admin', name: 'A', password: 'short' })).code, 400);
  assert.equal((await call('admin', 'POST', '/api/setup', { username: 'admin', name: 'A', password: PW })).code, 200);
  assert.equal((await call('x', 'POST', '/api/setup', { username: 'other', name: 'B', password: PW })).code, 403);
  assert.equal((await call('admin', 'GET', '/api/students')).total, 0);
  for (let i = 0; i < 5; i++) assert.match((await call('x', 'POST', '/api/sign-in', { username: 'nobody', password: 'x' })).error, /wrong/);
  assert.match((await call('x', 'POST', '/api/sign-in', { username: 'nobody', password: 'x' })).error, /Wait/);
});

test('requests from other websites are refused', async () => {
  assert.equal((await call('admin', 'POST', '/api/students', { reg: '2025179001', name: 'N' }, { Origin: 'http://evil.example' })).code, 403);
  assert.equal((await call('admin', 'POST', '/api/students', { reg: '2025179001', name: 'N' }, { 'Content-Type': 'text/plain' })).code, 403);
});

test('students and claims: add, search, edit, delete and undo', async () => {
  const { id } = await call('admin', 'POST', '/api/students', { reg: '2025179040', name: 'First', level: 'UG' });
  assert.match((await call('admin', 'POST', '/api/students', { reg: '2025179040', name: 'Again' })).error, /already/);
  let s = await call('admin', 'GET', `/api/students/${id}`);
  assert.deepEqual([s.department, s.batch], ['Code 179', '2025-2029']);

  assert.equal((await call('admin', 'POST', `/api/students/${id}/claims`, { scheme: 'Scheme A', semester: '1', amount: '1,000', status: 'Paid' })).code, 200);
  assert.match((await call('admin', 'POST', `/api/students/${id}/claims`, { scheme: 'scheme a', semester: '1' })).error, /already/);
  s = await call('admin', 'GET', `/api/students/${id}`);
  assert.equal(s.claims[0].academic_year, '2025-26');

  const c = s.claims[0];
  const saved = await call('admin', 'PUT', `/api/claims/${c.id}`, { ...c, semester: '1', amount: '2000' });
  assert.equal(saved.code, 200);
  assert.equal((await call('admin', 'PUT', `/api/claims/${c.id}`, { ...c, semester: '1', amount: '3000' })).code, 409);
  assert.equal((await call('admin', 'POST', `/api/history/${saved.change}/undo`)).code, 200);
  assert.equal((await call('admin', 'GET', `/api/students/${id}`)).claims[0].amount, 1000);
  assert.equal((await call('admin', 'POST', `/api/history/${saved.change}/undo`)).code, 400);

  const gone = await call('admin', 'DELETE', `/api/students/${id}`, { version: s.version });
  assert.equal((await call('admin', 'GET', `/api/students/${id}`)).code, 404);
  const back = await call('admin', 'POST', `/api/history/${gone.change}/undo`);
  assert.equal((await call('admin', 'GET', `/api/students/${back.student}`)).claims.length, 1);

  assert.equal((await call('admin', 'GET', '/api/students?reg=179&batch=2025-2029&level=UG&department=Code%20179')).total, 1);
  const other = await call('admin', 'GET', '/api/students?reg=2025179040&level=PG');
  assert.deepEqual([other.total, other.exact.name, other.exactFits], [0, 'First', false]);
  assert.equal((await call('admin', 'GET', "/api/students?reg=' OR 1=1 --")).total, 0);
});

test('undoing a deleted claim finds the right student after register numbers change', async () => {
  const add = async (reg, name) => (await call('admin', 'POST', '/api/students', { reg, name })).id;
  const get = id => call('admin', 'GET', `/api/students/${id}`);
  const renumber = async (id, reg) => assert.equal((await call('admin', 'PUT', `/api/students/${id}`, { ...(await get(id)), reg })).code, 200);
  const a = await add('2025170001', 'Asha');
  await call('admin', 'POST', `/api/students/${a}/claims`, { scheme: 'Scheme Z', semester: '1' });
  const c = (await get(a)).claims[0];
  const gone = await call('admin', 'DELETE', `/api/claims/${c.id}`, { version: c.version });
  await renumber(a, '2025170002');
  const b = await add('2025170001', 'Balu'); // the old number now belongs to someone else
  // the same entry as version 1.1.3 wrote it, without the student
  const { lastInsertRowid } = app.db.prepare("INSERT INTO history (at, username, action, kind, reg, record_id, summary, before) SELECT at, username, action, kind, reg, NULL, summary, json_set(json_remove(before, '$.student_id'), '$.scheme', 'Scheme Y') FROM history WHERE id = ?").run(gone.change);
  app.db.prepare('UPDATE history SET id = id + 1000 WHERE id > ?').run(gone.change); // it was written before the numbers changed
  app.db.prepare('UPDATE history SET id = ? WHERE id = ?').run(gone.change + 1, Number(lastInsertRowid) + 1000);
  for (const id of [gone.change, gone.change + 1]) assert.deepEqual([(await call('admin', 'POST', `/api/history/${id}/undo`)).student], [a]);
  assert.deepEqual((await get(a)).claims.map(x => x.scheme).sort(), ['Scheme Y', 'Scheme Z']);
  assert.equal((await get(b)).claims.length, 0);
  for (const id of [a, b]) await call('admin', 'DELETE', `/api/students/${id}`, { version: (await get(id)).version });
  const next = await add('2025170003', 'Chitra');
  assert.ok(next > b, 'the id of a deleted student is not used again');
  await call('admin', 'DELETE', `/api/students/${next}`, { version: 1 });
});

test('import checks rows, merges, backs up and skips problems', async () => {
  const rows = [
    row(2, { reg: '2024180001', name: 'Two', department: 'civil  engg', degree: 'B.E.', income: '90,000' }, { scheme: 'SCHEME A', academic_year: 'I', semester: 'II', amount: '500', status: 'paid' }),
    row(3, { reg: '2024180001', name: 'Two' }, { scheme: 'Scheme B', academic_year: '2024-25', status: 'Applied' }),
    row(4, { reg: '2025179040', name: '', income: '' }, { scheme: 'Scheme A', semester: '1', status: 'Approved' }),
    row(5, { reg: '2024180001', name: 'Someone else' }, { scheme: 'Scheme C' }),
    row(6, { reg: '2024180001', name: 'Two' }, { scheme: 'scheme b', academic_year: '2024-25' }),
    row(7, { reg: '123', name: 'Bad' }),
  ];
  const p = await call('admin', 'POST', '/api/import/check', { rows });
  assert.deepEqual([p.ready, p.added, p.updated, p.problems.map(x => x.line)], [3, 1, 1, [5, 6, 7]]);
  assert.equal((await call('admin', 'GET', '/api/students')).total, 1, 'checking saves nothing');
  assert.equal((await call('admin', 'POST', '/api/import', { rows })).imported, 3);
  assert.ok(listBackups(config)[0].includes('before-import'));

  const two = (await call('admin', 'GET', '/api/students?reg=2024180001')).exact;
  assert.deepEqual([two.batch, two.level, two.income], ['2024-2028', 'UG', 90000]);
  const claims = (await call('admin', 'GET', `/api/students/${two.id}`)).claims.map(c => [c.scheme, c.academic_year, c.semester]);
  assert.deepEqual(claims, [['Scheme A', '2024-25', 2], ['Scheme B', '2024-25', 0]]);
  const one = (await call('admin', 'GET', '/api/students?reg=2025179040')).exact;
  const kept = (await call('admin', 'GET', `/api/students/${one.id}`));
  assert.deepEqual([kept.name, kept.claims[0].amount, kept.claims[0].status], ['First', 1000, 'Approved'], 'blank cells keep what was there');
  assert.equal((await call('admin', 'POST', '/api/import/check', { rows })).added, 0, 'importing again adds nobody');
});

test('naming a department code updates its students', async () => {
  assert.equal((await call('admin', 'POST', '/api/departments', { departments: [{ code: '179', name: 'Dept X' }, { code: '180', name: 'Civil Engineering', level: 'UG' }] })).students, 2);
  assert.equal((await call('admin', 'GET', '/api/students?department=Civil%20Engineering')).total, 1);
  assert.equal((await call('admin', 'POST', '/api/departments', { departments: [{ code: '17', name: 'X' }] })).code, 400);
});

test('dashboard totals and export agree with the records', async () => {
  const d = await call('admin', 'GET', '/api/dashboard');
  assert.deepEqual(d.sums, { students: 2, claims: 3, paid: 500, waiting: 1000 });
  assert.equal(d.charts.scheme.find(x => x.v === 'Scheme A').claims, 2);
  assert.equal((await call('admin', 'GET', '/api/dashboard?semester=Whole%20year')).sums.claims, 1);
  const x = await call('admin', 'GET', '/api/export/students');
  assert.equal(x.rows.length, 3);
  const again = await call('admin', 'POST', '/api/import/check', { rows: x.rows.map((r, i) => row(i, Object.fromEntries(['reg', 'name', 'department', 'level', 'degree', 'batch', 'community', 'income', 'first_graduate', 'school_type', 'stay'].map((k, n) => [k, r[n]])), Object.fromEntries(['scheme', 'academic_year', 'semester', 'given_by', 'amount', 'status'].map((k, n) => [k, r[11 + n]])))) });
  assert.deepEqual([again.ready, again.added, again.skipped], [3, 0, 0], 'an exported file can be imported');
});

test('roles limit what each account can do', async () => {
  await call('admin', 'POST', '/api/users', { username: 'viewer', name: 'V', role: 'viewer', password: PW });
  assert.equal((await call('v', 'POST', '/api/sign-in', { username: 'viewer', password: PW })).code, 200);
  assert.equal((await call('v', 'GET', '/api/students')).code, 200);
  assert.equal((await call('v', 'POST', '/api/students', { reg: '2025179041', name: 'N' })).code, 403);
  assert.equal((await call('v', 'GET', '/api/users')).code, 403);
  const { users } = await call('admin', 'GET', '/api/users');
  assert.ok(users.every(u => !('password' in u)));
  const id = n => users.find(u => u.username === n).id;
  assert.match((await call('admin', 'PUT', `/api/users/${id('admin')}`, { active: false })).error, /at least one/);
  await call('admin', 'PUT', `/api/users/${id('viewer')}`, { active: false });
  assert.equal((await call('v', 'GET', '/api/students')).code, 401);
});

test('backups are complete, copied to the second folder, and old ones are removed', async () => {
  for (let i = 0; i < 4; i++) assert.equal((await call('admin', 'POST', '/api/backups')).warning, '');
  assert.equal(listBackups(config).length, 3);
  const second = fs.readdirSync(config.secondBackupFolder);
  assert.equal(second.length, 3);
  const sqlite = require('node:sqlite');
  const db = new (sqlite.Database || sqlite.DatabaseSync)(path.join(config.secondBackupFolder, second[0]), { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM students').get().n, 2);
  db.close();
});
