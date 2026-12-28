'use strict';
// Everything that reads or changes student records. Every change is written to the history.
const R = require('./rules');
const { inTransaction } = require('./db');

const PAGE = 50;
const S_KEYS = R.STUDENT_FIELDS.map(f => f.key);
const C_KEYS = R.CLAIM_FIELDS.map(f => f.key);
const OK_STATUS = "c.status <> 'Rejected'";

class Problem extends Error { constructor(message, code = 400) { super(message); this.code = code; } }

const or = col => `COALESCE(NULLIF(${col}, ''), '${R.NOT_RECORDED}')`;
const FILTERS = { // dashboard filters, written so that blank values can be chosen too
  academic_year: or('c.academic_year'),
  semester: "CASE c.semester WHEN 0 THEN 'Whole year' ELSE 'Semester ' || c.semester END",
  batch: or('s.batch'),
  department: 's.department',
  scheme: 'c.scheme',
  community: or('s.community'),
  status: 'c.status',
};
const MEASURES = {
  amount: `COALESCE(SUM(CASE WHEN ${OK_STATUS} THEN c.amount END), 0)`,
  students: 'COUNT(DISTINCT c.student_id)',
  claims: 'COUNT(*)',
};
const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));
const same = (a, b, keys) => keys.every(k => (a[k] ?? null) === (b[k] ?? null));
const pageNumber = p => Math.min(1e6, Math.max(1, parseInt(p, 10) || 1));

function makeRecords(db, config) {
  const q = sql => db.prepare(sql);
  const student = id => q('SELECT * FROM students WHERE id = ?').get(Number(id) || 0);
  const byReg = reg => q('SELECT * FROM students WHERE reg = ?').get(reg);
  const claim = id => q('SELECT * FROM claims WHERE id = ?').get(Number(id) || 0);
  const claimsOf = id => q('SELECT * FROM claims WHERE student_id = ? ORDER BY academic_year DESC, semester DESC, scheme').all(id);
  const codes = () => new Map(q('SELECT * FROM departments').all().map(d => [d.code, d]));
  const cleanStudent = (input, old) => R.cleanStudent(input, old, { codes: codes(), tenDigits: config.onlyTenDigitRegisterNumbers });
  const need = (row, what) => { if (!row) throw new Problem(`This ${what} is no longer in the records.`, 404); return row; };
  const fresh = (row, version) => {
    if (row.version !== Number(version)) throw new Problem('Someone else changed this record while you had it open. Close this form, check the record and try again.', 409);
  };

  function log(user, action, kind, reg, recordId, summary, before, after) {
    return Number(q('INSERT INTO history (at, username, action, kind, reg, record_id, summary, before, after) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(new Date().toISOString(), user, action, kind, reg, recordId, summary, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null).lastInsertRowid);
  }
  // The history points to records by id, so the id of a deleted record is never given to another one.
  const newId = table => q(`SELECT MAX(COALESCE((SELECT MAX(id) FROM ${table}), 0), COALESCE((SELECT MAX(record_id) FROM history WHERE kind = ?), 0)) + 1 AS id`).get(table.slice(0, -1)).id;
  function insert(table, keys, v, id = newId(table), version = 1) {
    q(`INSERT INTO ${table} (id, version, ${keys.join(', ')}) VALUES (?, ?, ${keys.map(() => '?').join(', ')})`).run(id, version, ...keys.map(k => v[k] ?? null));
    return id;
  }
  // Puts a deleted record back under its own id. The version moves on, so a form left open from before the deletion cannot overwrite it.
  const restore = (table, keys, v, id) => insert(table, keys, v, id && !q(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) ? id : undefined, (v.version || 1) + 1);
  const update = (table, keys, id, v) => q(`UPDATE ${table} SET ${keys.map(k => `${k} = ?`).join(', ')}, version = version + 1 WHERE id = ?`).run(...keys.map(k => v[k] ?? null), id);
  const insertClaim = (studentId, v) => insert('claims', ['student_id', ...C_KEYS], { ...v, student_id: studentId });
  const restoreClaim = (studentId, v, id) => restore('claims', ['student_id', ...C_KEYS], { ...v, student_id: studentId }, id);

  const good = r => { if (r.error) throw new Problem(r.error); return r.value; };
  function freeReg(reg, exceptId) {
    const other = byReg(reg);
    if (other && other.id !== exceptId) throw new Problem('Another student already has this register number.');
  }
  function freeClaim(studentId, v, exceptId) {
    const other = q('SELECT id FROM claims WHERE student_id = ? AND scheme = ? AND academic_year = ? AND semester = ?').get(studentId, v.scheme, v.academic_year, v.semester);
    if (other && other.id !== exceptId) throw new Problem('This student already has a claim for this scheme, year and semester.');
  }
  const claimName = c => [c.scheme, c.academic_year, c.semester ? `semester ${c.semester}` : ''].filter(Boolean).join(', ');

  // ---- search ----
  function searchWhere(f) {
    const where = [];
    const args = [];
    const reg = R.text(f.reg).replace(/[\s-]/g, '');
    if (reg) { where.push("instr(upper(s.reg), upper(?)) > 0"); args.push(reg); }
    for (const k of ['department', 'level', 'batch']) if (f[k]) { where.push(`s.${k} = ?`); args.push(String(f[k])); }
    return { reg, sql: where.length ? `WHERE ${where.join(' AND ')}` : '', args };
  }
  const LIST = 'SELECT s.*, (SELECT COUNT(DISTINCT scheme) FROM claims WHERE student_id = s.id) AS schemes FROM students s';

  function search(f) {
    const w = searchWhere(f);
    const total = q(`SELECT COUNT(*) n FROM students s ${w.sql}`).get(...w.args).n;
    const page = pageNumber(f.page);
    const rows = q(`${LIST} ${w.sql} ORDER BY s.reg LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`).all(...w.args);
    const exact = w.reg ? byReg(w.reg) || null : null;
    return { total, page, pages: Math.max(1, Math.ceil(total / PAGE)), rows, exact, exactFits: !!exact && q(`SELECT 1 FROM students s ${w.sql} AND s.id = ?`).get(...w.args, exact.id) !== undefined };
  }
  const open = id => { const s = need(student(id), 'student'); return { ...s, claims: claimsOf(s.id) }; };

  function choices() {
    const list = (table, k) => q(`SELECT DISTINCT ${k} v FROM ${table} WHERE ${k} <> '' ORDER BY ${k}`).all().map(r => r.v);
    return {
      student: Object.fromEntries(['department', 'degree', 'batch', 'community', 'school_type', 'stay'].map(k => [k, list('students', k)])),
      claim: Object.fromEntries(['scheme', 'academic_year', 'given_by'].map(k => [k, list('claims', k)])),
    };
  }

  // ---- changes ----
  const addStudent = (user, input) => inTransaction(db, () => {
    const v = good(cleanStudent(input));
    freeReg(v.reg);
    const id = insert('students', S_KEYS, v);
    log(user, 'added', 'student', v.reg, id, `Added ${v.name}`, null, v);
    return { id };
  });
  const editStudent = (user, id, input) => inTransaction(db, () => {
    const old = need(student(id), 'student');
    fresh(old, input.version);
    const v = good(cleanStudent(input));
    freeReg(v.reg, old.id);
    if (same(old, v, S_KEYS)) return { id: old.id };
    update('students', S_KEYS, old.id, v);
    return { id: old.id, change: log(user, 'changed', 'student', v.reg, old.id, `Changed details of ${v.name}`, pick(old, S_KEYS), v) };
  });
  const deleteStudent = (user, id, input) => inTransaction(db, () => {
    const old = need(student(id), 'student');
    fresh(old, input.version);
    const claims = claimsOf(old.id).map(c => pick(c, ['id', 'version', ...C_KEYS]));
    q('DELETE FROM students WHERE id = ?').run(old.id);
    return { change: log(user, 'deleted', 'student', old.reg, old.id, `Deleted ${old.name} and ${claims.length} claim${claims.length === 1 ? '' : 's'}`, { ...pick(old, ['version', ...S_KEYS]), claims }, null) };
  });
  const addClaim = (user, studentId, input) => inTransaction(db, () => {
    const s = need(student(studentId), 'student');
    const v = good(R.cleanClaim(input, s.batch));
    freeClaim(s.id, v);
    const id = insertClaim(s.id, v);
    log(user, 'added', 'claim', s.reg, id, `Added claim: ${claimName(v)}`, null, v);
    return { id };
  });
  const editClaim = (user, id, input) => inTransaction(db, () => {
    const old = need(claim(id), 'claim');
    fresh(old, input.version);
    const s = student(old.student_id);
    const v = good(R.cleanClaim(input, s.batch));
    freeClaim(s.id, v, old.id);
    if (same(old, v, C_KEYS)) return { id: old.id };
    update('claims', C_KEYS, old.id, v);
    return { id: old.id, change: log(user, 'changed', 'claim', s.reg, old.id, `Changed claim: ${claimName(v)}`, pick(old, C_KEYS), v) };
  });
  const deleteClaim = (user, id, input) => inTransaction(db, () => {
    const old = need(claim(id), 'claim');
    fresh(old, input.version);
    const s = student(old.student_id);
    q('DELETE FROM claims WHERE id = ?').run(old.id);
    return { change: log(user, 'deleted', 'claim', s.reg, old.id, `Deleted claim: ${claimName(old)}`, pick(old, ['student_id', 'version', ...C_KEYS]), null) };
  });

  // The student a deleted claim belonged to. The register number may have been corrected, or given to someone else, since then.
  function ownerOf(h, before) {
    if (before.student_id) return student(before.student_id);
    // Version 1.1.3 and older did not save the student with the claim, so look up who had this number at that time.
    const was = q("SELECT record_id FROM history WHERE kind = 'student' AND action <> 'deleted' AND reg = ? AND id < ? ORDER BY id DESC LIMIT 1").get(h.reg, h.id);
    return was && student(was.record_id);
  }

  // Puts back what a change or a deletion replaced.
  const undo = (user, historyId) => inTransaction(db, () => {
    const h = need(q('SELECT * FROM history WHERE id = ?').get(Number(historyId) || 0), 'change');
    if (h.undone || !['changed', 'deleted'].includes(h.action) || !h.before) throw new Problem('This change cannot be undone.');
    const before = JSON.parse(h.before);
    const after = h.after && JSON.parse(h.after);
    const isStudent = h.kind === 'student';
    const keys = isStudent ? S_KEYS : C_KEYS;
    let reg = h.reg;
    let id = h.record_id;
    let now = null;
    if (h.action === 'changed') {
      now = need(isStudent ? student(id) : claim(id), h.kind);
      if (!same(now, after, keys)) throw new Problem('This record was changed again later, so this change cannot be undone. Edit the record instead.', 409);
      if (isStudent) { freeReg(before.reg, id); reg = before.reg; } else { reg = student(now.student_id).reg; freeClaim(now.student_id, before, id); }
      update(isStudent ? 'students' : 'claims', keys, id, before);
    } else if (isStudent) {
      freeReg(before.reg);
      id = restore('students', S_KEYS, before, id);
      for (const c of before.claims) restoreClaim(id, c, c.id);
    } else {
      const s = need(ownerOf(h, before), 'student');
      reg = s.reg;
      freeClaim(s.id, before);
      id = restoreClaim(s.id, before, id);
    }
    q('UPDATE history SET undone = 1 WHERE id = ?').run(h.id);
    log(user, 'restored', h.kind, reg, id, `Undid: ${h.summary}`, now && pick(now, keys), before);
    return { student: byReg(reg).id };
  });

  function history(f) {
    const reg = R.text(f.reg).replace(/[\s-]/g, '');
    const where = reg ? 'WHERE reg = ?' : '';
    const args = reg ? [reg] : [];
    const page = pageNumber(f.page);
    const total = q(`SELECT COUNT(*) n FROM history ${where}`).get(...args).n;
    const rows = q(`SELECT * FROM history ${where} ORDER BY id DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`).all(...args).map(h => {
      const before = h.before && JSON.parse(h.before);
      const after = h.after && JSON.parse(h.after);
      const fields = h.kind === 'student' ? R.STUDENT_FIELDS : R.CLAIM_FIELDS;
      const show = v => (v === null || v === undefined || v === '' ? 'blank' : String(v));
      const changes = before && after ? fields.filter(x => (before[x.key] ?? null) !== (after[x.key] ?? null)).map(x => `${x.title}: ${show(before[x.key])} to ${show(after[x.key])}`) : [];
      return { id: h.id, at: h.at, username: h.username, reg: h.reg, summary: h.summary, changes, canUndo: !h.undone && !!before && ['changed', 'deleted'].includes(h.action), undone: !!h.undone };
    });
    return { total, page, pages: Math.max(1, Math.ceil(total / PAGE)), rows };
  }

  // ---- department codes ----
  const CODE = "substr(reg, 5, 3)";
  function departments() {
    const listed = codes();
    const seen = q(`SELECT ${CODE} code, department, COUNT(*) n FROM students WHERE length(reg) = 10 GROUP BY 1, 2 ORDER BY 1, 3 DESC`).all();
    const all = new Map([...listed.values()].map(d => [d.code, { ...d, listed: true, students: 0, found: '' }]));
    for (const x of seen) {
      if (!all.has(x.code)) all.set(x.code, { code: x.code, name: '', level: '', listed: false, students: 0, found: '' });
      const d = all.get(x.code);
      d.students += x.n;
      if (!d.found && !/^Code \d{3}$/.test(x.department)) d.found = x.department; // the name most used in the records
    }
    return { departments: [...all.values()].sort((a, b) => a.code.localeCompare(b.code)) };
  }
  // Saves names for codes and brings the students with those codes up to date.
  const saveDepartments = (user, list) => inTransaction(db, () => {
    if (!Array.isArray(list) || !list.length) throw new Problem('There are no departments to save.');
    let students = 0;
    for (const x of list) {
      const code = R.text(x.code);
      const name = R.text(x.name).slice(0, 200);
      const level = R.readLevel(x.level, '');
      if (!/^\d{3}$/.test(code)) throw new Problem(`Department code "${code}" must have 3 digits.`);
      if (!name) throw new Problem(`Enter a name for department code ${code}.`);
      const was = q('SELECT * FROM departments WHERE code = ?').get(code);
      if (was && was.name === name && was.level === level) continue;
      q('INSERT INTO departments (code, name, level) VALUES (?, ?, ?) ON CONFLICT (code) DO UPDATE SET name = excluded.name, level = excluded.level').run(code, name, level);
      for (const s of q(`SELECT * FROM students WHERE length(reg) = 10 AND ${CODE} = ?`).all(code)) {
        const v = pick(s, S_KEYS);
        if (!was || s.department === was.name || s.department === `Code ${code}`) v.department = name; // keeps a department typed for one student
        if (!s.level && level) { v.level = level; if (s.batch.length === 4) v.batch = R.readBatch(s.batch, level, s.degree); }
        if (!same(s, v, S_KEYS)) { update('students', S_KEYS, s.id, v); students++; }
      }
      log(user, was ? 'renamed' : 'added', 'department', '', null, `Department code ${code}: ${was ? `${was.name} to ` : ''}${name}${level ? ` (${level})` : ''}`);
    }
    return { students };
  });
  const removeDepartment = (user, code) => inTransaction(db, () => {
    const d = need(q('SELECT * FROM departments WHERE code = ?').get(code), 'department');
    q('DELETE FROM departments WHERE code = ?').run(code);
    log(user, 'removed', 'department', '', null, `Removed department code ${code}: ${d.name}. Students were not changed.`);
    return {};
  });

  // ---- dashboard ----
  function filterWhere(f, skip) {
    const where = ['1 = 1'];
    const args = [];
    for (const [k, expr] of Object.entries(FILTERS)) if (k !== skip && f[k]) { where.push(`${expr} = ?`); args.push(String(f[k])); }
    return { sql: `FROM claims c JOIN students s ON s.id = c.student_id WHERE ${where.join(' AND ')}`, args };
  }
  const CLAIM_LIST = 's.id AS student_id, s.reg, s.name, s.department, s.level, s.batch, s.community, c.academic_year, c.semester, c.scheme, c.given_by, c.amount, c.status';
  const CLAIM_ORDER = 'ORDER BY c.academic_year DESC, c.semester DESC, s.reg, c.scheme';

  function dashboard(f) {
    const all = {};
    const charts = {};
    for (const [k, expr] of Object.entries(FILTERS)) {
      all[k] = q(`SELECT DISTINCT ${expr} v FROM claims c JOIN students s ON s.id = c.student_id`).all().map(r => r.v);
      if (['department', 'batch'].includes(k)) { all[k].sort(); continue; }
      const w = filterWhere(f, k);
      const found = new Map(q(`SELECT ${expr} v, ${Object.entries(MEASURES).map(([n, m]) => `${m} AS ${n}`).join(', ')} ${w.sql} GROUP BY 1`).all(...w.args).map(r => [r.v, r]));
      const order = { status: R.STATUSES, community: R.COMMUNITIES }[k] || [];
      const place = v => (order.includes(v) ? order.indexOf(v) : 99);
      all[k].sort((a, b) => place(a) - place(b) || (v => (v === 'Whole year' ? 1 : 0))(a) - (v => (v === 'Whole year' ? 1 : 0))(b) || a.localeCompare(b, 'en', { numeric: true }));
      charts[k] = all[k].map(v => found.get(v) || { v, amount: 0, students: 0, claims: 0 });
    }
    const w = filterWhere(f);
    const sums = q(`SELECT COUNT(DISTINCT c.student_id) students, COUNT(*) claims,
      COALESCE(SUM(CASE WHEN c.status = 'Paid' THEN c.amount END), 0) paid,
      COALESCE(SUM(CASE WHEN c.status IN ('Approved', 'Applied') THEN c.amount END), 0) waiting ${w.sql}`).get(...w.args);
    const page = pageNumber(f.page);
    const rows = q(`SELECT ${CLAIM_LIST} ${w.sql} ${CLAIM_ORDER} LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`).all(...w.args);
    return { choices: all, charts, sums, rows, page, pages: Math.max(1, Math.ceil(sums.claims / PAGE)) };
  }

  // ---- Excel ----
  const semesterText = n => (n ? n : 'Whole year');
  function exportStudents(f) { // one row per claim, with the same headings that the import reads
    const w = searchWhere(f);
    const rows = q(`SELECT ${S_KEYS.map(k => `s.${k}`).join(', ')}, ${C_KEYS.map(k => `c.${k}`).join(', ')}
      FROM students s LEFT JOIN claims c ON c.student_id = s.id ${w.sql} ORDER BY s.reg, c.academic_year, c.semester, c.scheme`).all(...w.args);
    return table([...R.STUDENT_FIELDS, ...R.CLAIM_FIELDS], rows.map(r => ({ ...r, semester: r.scheme ? semesterText(r.semester) : '' })));
  }
  function exportClaims(f) {
    const w = filterWhere(f);
    const rows = q(`SELECT ${CLAIM_LIST} ${w.sql} ${CLAIM_ORDER}`).all(...w.args);
    const keep = ['reg', 'name', 'department', 'level', 'batch', 'community'];
    return table([...R.STUDENT_FIELDS.filter(x => keep.includes(x.key)), ...R.CLAIM_FIELDS], rows.map(r => ({ ...r, semester: semesterText(r.semester) })));
  }
  const table = (fields, rows) => ({ headings: fields.map(f => f.title), rows: rows.map(r => fields.map(f => r[f.key] ?? '')) });

  // Works out what an import would do. rows: [{ line, student, claim }]
  function plan(rows) {
    if (!Array.isArray(rows) || rows.length > 200000) throw new Problem('Import at most 2,00,000 rows at a time.');
    const ready = [];
    const problems = [];
    const names = new Map();
    const claims = new Set();
    const added = new Set();
    const updated = new Set();
    const get = db.prepare('SELECT * FROM students WHERE reg = ?');
    // Use the spelling already on record when only capitals or spaces differ.
    const spelling = list => { const m = new Map(list.map(v => [R.plain(v), v])); return v => { const k = R.plain(v); if (!m.has(k)) m.set(k, v); return m.get(k); }; };
    const known = choices();
    const department = spelling(known.student.department);
    const scheme = spelling(known.claim.scheme);
    const batches = new Map();
    const options = { codes: codes(), tenDigits: config.onlyTenDigitRegisterNumbers, preferCode: true };

    for (const row of rows) {
      const input = row.student || {};
      const old = get.get(R.text(input.reg).replace(/[\s-]/g, ''));
      const s = R.cleanStudent(input, old, options);
      const c = row.claim && ['scheme', 'amount', 'status'].some(k => R.text(row.claim[k])) ? row.claim : null;
      let error = s.error;
      let value = null;
      if (!error) {
        const reg = s.value.reg;
        if (s.value.department) s.value.department = department(s.value.department);
        if (s.value.batch) batches.set(reg, s.value.batch);
        if (names.has(reg) && s.value.name && names.get(reg) !== R.plain(s.value.name)) error = 'This register number appears with two different names.';
        if (!error && c) {
          const r = R.cleanClaim(c, batches.get(reg) || (old && old.batch));
          error = r.error;
          value = r.value;
          if (value) {
            value.scheme = scheme(value.scheme);
            const id = [reg, value.scheme, value.academic_year, value.semester].join('|');
            if (claims.has(id)) error = 'This claim appears twice in the file.';
            claims.add(id);
          }
        }
        if (!error) {
          if (s.value.name) names.set(reg, R.plain(s.value.name));
          (old ? updated : added).add(reg);
          ready.push({ student: s.value, claim: value });
        }
      }
      if (error) problems.push({ line: Number(row.line) || 0, reg: R.text(input.reg).slice(0, 40), error });
    }
    return { ready, problems, added: added.size, updated: updated.size };
  }
  const check = rows => { const p = plan(rows); return { ready: p.ready.length, added: p.added, updated: p.updated, skipped: p.problems.length, problems: p.problems.slice(0, 200) }; };

  const importRows = (user, rows) => inTransaction(db, () => {
    const p = plan(rows);
    if (!p.ready.length) throw new Problem('There are no rows to import.');
    // Blank cells never erase what is on record.
    const merge = (old, v, keys) => Object.fromEntries(keys.map(k => [k, v[k] === '' || v[k] === null || (k === 'status' && v[k] === R.NOT_RECORDED) ? old[k] : v[k]]));
    // Neither does what was only worked out from the register number.
    const guessed = (old, v) => ({
      ...v,
      batch: v.batch.length === 4 && old.batch.startsWith(v.batch) ? '' : v.batch,
      department: /^Code \d{3}$/.test(v.department) ? '' : v.department,
    });
    const findClaim = db.prepare('SELECT * FROM claims WHERE student_id = ? AND scheme = ? AND academic_year = ? AND semester = ?');
    for (const { student: v, claim: c } of p.ready) {
      let s = byReg(v.reg);
      if (!s) {
        const id = insert('students', S_KEYS, v);
        log(user, 'added', 'student', v.reg, id, `Added ${v.name} by import`, null, v);
        s = student(id);
      } else {
        const m = merge(s, guessed(s, v), S_KEYS);
        if (!same(s, m, S_KEYS)) {
          update('students', S_KEYS, s.id, m);
          log(user, 'changed', 'student', s.reg, s.id, `Changed details of ${m.name} by import`, pick(s, S_KEYS), m);
        }
      }
      if (!c) continue;
      const k = findClaim.get(s.id, c.scheme, c.academic_year, c.semester);
      if (!k) {
        const id = insertClaim(s.id, c);
        log(user, 'added', 'claim', s.reg, id, `Added claim by import: ${claimName(c)}`, null, c);
      } else {
        const m = merge(k, c, C_KEYS);
        if (!same(k, m, C_KEYS)) {
          update('claims', C_KEYS, k.id, m);
          log(user, 'changed', 'claim', s.reg, k.id, `Changed claim by import: ${claimName(m)}`, pick(k, C_KEYS), m);
        }
      }
    }
    log(user, 'imported', 'import', '', null, `Imported ${p.ready.length} rows: ${p.added} new students, ${p.updated} already on record, ${p.problems.length} rows skipped`);
    return { imported: p.ready.length, added: p.added, updated: p.updated, skipped: p.problems.length };
  });

  return { search, open, choices, addStudent, editStudent, deleteStudent, addClaim, editClaim, deleteClaim, undo, history, dashboard, exportStudents, exportClaims, check, importRows, log, departments, saveDepartments, removeDepartment };
}

module.exports = { makeRecords, Problem };
