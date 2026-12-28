// The pages of Scheme Records. All data comes from the server through /api/.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const NONE = 'Not recorded';
const or = v => (v === '' || v === null || v === undefined ? NONE : v);
const rupees = n => (n === '' || n === null || n === undefined ? NONE : `₹${Number(n).toLocaleString('en-IN')}`);
const count = (n, word) => `${Number(n).toLocaleString('en-IN')} ${word}${n === 1 ? '' : 's'}`;
const plain = t => String(t).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const ORDINAL = ['', '1st', '2nd', '3rd', '4th', '5th'];
const RANK = { viewer: 1, editor: 2, admin: 3 };

let me = null; // the signed-in user
let choices = null; // field lists and the values already in use
let limit = 30; // minutes without use before signing out
const can = role => me && RANK[me.role] >= RANK[role];
const icon = name => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const calm = matchMedia('(prefers-reduced-motion: reduce)'); // the computer is set to show less movement

// ---- light and dark ----
const theme = { get: () => { try { return localStorage.getItem('theme'); } catch { return null; } }, set: v => { try { localStorage.setItem('theme', v); } catch { /* the choice then lasts until the page closes */ } } };
if (theme.get()) document.documentElement.dataset.theme = theme.get();

// ---- server ----
let waiting = 0;
let workingTimer;
async function api(method, address, body) {
  if (!waiting++) workingTimer = setTimeout(() => { $('working').hidden = false; }, 150);
  try { return await ask(method, address, body); } finally { if (!--waiting) { clearTimeout(workingTimer); $('working').hidden = true; } }
}
async function ask(method, address, body) {
  let res;
  try {
    res = await fetch(address, { method, headers: body || method !== 'GET' ? { 'Content-Type': 'application/json' } : {}, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
  } catch {
    throw new Error('The program is not answering. Check that Scheme Records is still running.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { signIn('You were signed out. Sign in to continue. Anything you typed is still here.'); throw new Error('Sign in, then try again.'); }
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}
const query = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined)).toString();
const attempt = work => async (...a) => { try { return await work(...a); } catch (e) { toast(e.message, null, true); } };

let toastTimer;
function toast(message, undoId, wrong) {
  $('toast').className = wrong ? 'wrong' : '';
  $('toast').innerHTML = `${icon(wrong ? 'alert' : 'check')}<span>${esc(message)}</span>${undoId ? `<button type="button" data-undo="${undoId}">Undo</button>` : '<button type="button" data-do="close-toast">Close</button>'}`;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 10000);
}
async function busy(button, work) { // shows that a button is working, and stops a second press
  button.disabled = true;
  button.classList.add('busy');
  try { return await work(); } finally { button.disabled = false; button.classList.remove('busy'); }
}

// ---- small pieces of page ----
const cell = (title, value, cls = '') => `<div><dt>${title}</dt><dd class="${cls}">${esc(value)}</dd></div>`;
const regNo = reg => `<span class="reg">${esc(reg)}</span>`;
const badge = status => `<b class="badge ${status.split(' ')[0]}">${esc(status)}</b>`;
const pager = (name, d) => (d.pages > 1 ? `<div class="pager"><button type="button" class="plain" data-page="${name}" data-n="${d.page - 1}"${d.page <= 1 ? ' disabled' : ''}>Previous</button><span>Page ${d.page} of ${d.pages}</span><button type="button" class="plain" data-page="${name}" data-n="${d.page + 1}"${d.page >= d.pages ? ' disabled' : ''}>Next</button></div>` : '');
function fill(id, all, values, chosen, label = v => v) {
  const list = chosen && !values.includes(chosen) ? [...values, chosen] : values;
  $(id).innerHTML = `<option value="">${all}</option>${list.map(v => `<option value="${esc(v)}"${v === chosen ? ' selected' : ''}>${esc(label(v))}</option>`).join('')}`;
}
function table(headings, rows, cls = '', open = []) { // headings: [title, class]; rows: arrays of ready HTML; open: the student each row opens
  return `<div class="sheet"><table class="stack ${cls}"><thead><tr>${headings.map(([t, c]) => `<th class="${c || ''}">${t}</th>`).join('')}</tr></thead><tbody>${rows.map((r, n) => (r.group ? `<tr class="sem"><td colspan="${headings.length}">${esc(r.group)}</td></tr>` : `<tr${open[n] ? ` data-open="${open[n]}"` : ''}>${r.map((h, i) => `<td data-l="${headings[i][0]}" class="${headings[i][1] || ''}">${h}</td>`).join('')}</tr>`)).join('')}</tbody></table></div>`;
}

// ---- batch, year and semester ----
const startYear = v => Number(String(v).slice(0, 4)) || 0;
const batchName = b => (!b || b === NONE ? NONE : b.length > 4 ? `${b.slice(2, 4)} batch (${b})` : `${b.slice(2)} batch (UG or PG not set)`);
const semesterName = n => (n ? `Semester ${n}` : 'Whole year');
const yearOfStudy = (c, batch) => (c.semester ? Math.ceil(c.semester / 2) : startYear(batch) && startYear(c.academic_year) ? startYear(c.academic_year) - startYear(batch) + 1 : 0);
function yearNow(batch) {
  if (!batch) return NONE;
  const d = new Date();
  const n = d.getFullYear() - (d.getMonth() < 5 ? 1 : 0) - startYear(batch) + 1; // the academic year starts in June
  if (n < 1) return 'Not started';
  if (batch.length > 4 && n > Number(batch.slice(5)) - startYear(batch)) return 'Completed';
  return ORDINAL[n] ? `${ORDINAL[n]} year` : NONE;
}

// ---- students ----
const find = { reg: '', department: '', level: '', batch: '', page: 1 };
let current = null; // the open student
let from = 'students';

function drawFind() {
  fill('q-department', 'All departments', choices.student.department, find.department);
  fill('q-level', 'UG and PG', ['UG', 'PG'], find.level);
  fill('q-batch', 'All batches', choices.student.batch, find.batch, batchName);
  $('q-reg').value = find.reg;
}
async function loadChoices() { choices = await api('GET', '/api/choices'); drawFind(); }

// The latest request wins, so a slow answer never replaces a newer page.
let turn = 0;
async function showStudents(openExact) {
  const mine = ++turn;
  const d = await api('GET', `/api/students?${query(find)}`);
  if (mine !== turn) return;
  if (openExact && d.exact && d.exactFits) { from = 'students'; find.reg = ''; $('q-reg').value = ''; return showStudent(d.exact.id); }
  current = null;
  const filtered = find.reg || find.department || find.level || find.batch;
  const bar = `<div class="head"><h2>${count(d.total, 'student')}</h2><div class="acts">${d.total ? `<button type="button" class="plain" data-do="export-students">${icon('download')}Download as Excel</button>` : ''}${can('editor') ? `<button type="button" class="go" data-do="add-student">${icon('plus')}Add student</button>` : ''}</div></div>`;
  if (!d.total && !filtered) {
    $('out').innerHTML = `${bar}<div class="empty">${icon('students')}<h3>No students yet</h3><p>Import the Excel data, or add students one at a time.</p>${can('editor') ? '<a class="plain" href="#import">Go to Import</a>' : ''}</div>`;
  } else if (!d.total) {
    $('out').innerHTML = bar + (d.exact
      ? `<div class="empty">${icon('search')}<h3>This student is outside the filters</h3><p>${esc(d.exact.reg)} is in the records, but under ${esc(d.exact.department)}, ${esc(d.exact.level)} ${esc(batchName(d.exact.batch))}.</p><button type="button" class="plain" data-student="${d.exact.id}">Open this student</button></div>`
      : `<div class="empty">${icon('search')}<h3>No student matches this search</h3><p>Check the register number, or clear the department, UG or PG, and batch.</p></div>`);
  } else {
    $('out').innerHTML = bar + table([['Register number'], ['Student'], ['Department'], ['UG or PG'], ['Batch'], ['Community'], ['Schemes', 'amt']],
      d.rows.map(s => [`<button type="button" class="link" data-student="${s.id}">${regNo(s.reg)}</button>`, esc(s.name), esc(s.department), esc(or(s.level)), esc(or(s.batch)), esc(or(s.community)), s.schemes]), '', d.rows.map(s => s.id)) + pager('students', d);
  }
}

// Moves the register number from the row that was chosen into the opened record.
async function morph(row, draw) {
  if (!document.startViewTransition || calm.matches || document.hidden) return draw();
  if (row) row.style.viewTransitionName = 'reg';
  const change = document.startViewTransition(() => { if (row) row.style.viewTransitionName = ''; draw(); });
  change.ready.catch(() => {}); // a newer movement took over
  change.finished.catch(() => {});
  await change.updateCallbackDone;
}
async function showStudent(id, row) {
  const mine = ++turn;
  const s = await api('GET', `/api/students/${id}`);
  if (mine !== turn) return;
  if (current?.id === s.id && page() === 'students') drawStudent(s); else await morph(row, () => drawStudent(s));
}
function claimMap(s, list) { // one column for each year, with its two semesters
  const length = s.batch.length > 4 ? Number(s.batch.slice(5)) - startYear(s.batch) : 0;
  const years = Math.min(5, Math.max(length, ...list.map(c => c.year), length ? 0 : 1));
  const term = (title, mine, y) => {
    if (!mine.length) return `<div class="term">${title}<span>No claims</span></div>`;
    const counted = mine.filter(c => c.status !== 'Rejected');
    return `<button type="button" class="term" data-year="${y}">${title}<b>${counted.some(c => c.amount) ? rupees(counted.reduce((t, c) => t + (c.amount || 0), 0)) : count(mine.length, 'claim')}</b>${[...new Set(mine.map(c => c.status))].map(badge).join('')}</button>`;
  };
  return `<div class="box map">${Array.from({ length: years }, (_, i) => i + 1).map(y => {
    const mine = list.filter(c => c.year === y);
    const start = startYear(s.batch) + y - 1;
    const whole = mine.filter(c => !c.semester);
    return `<section><h3>${ORDINAL[y]} year<small>${startYear(s.batch) ? `${start}-${String(start + 1).slice(2)}` : ''}</small></h3>${[2 * y - 1, 2 * y].map(n => term(semesterName(n), mine.filter(c => c.semester === n), y)).join('')}${whole.length ? term('Whole year', whole, y) : ''}</section>`;
  }).join('')}</div>`;
}
function drawStudent(s) {
  const opened = current?.id !== s.id;
  current = s;
  const sum = test => s.claims.reduce((t, c) => t + (test(c) ? c.amount || 0 : 0), 0);
  const list = s.claims.map(c => ({ ...c, year: yearOfStudy(c, s.batch) })).sort((a, b) => b.year - a.year || b.academic_year.localeCompare(a.academic_year) || b.semester - a.semester || a.scheme.localeCompare(b.scheme));
  const years = [...new Set(list.map(c => c.year))].map(y => {
    const mine = list.filter(c => c.year === y);
    const when = [...new Set(mine.map(c => c.academic_year).filter(Boolean))].join(', ');
    const paid = mine.reduce((t, c) => t + (c.status === 'Paid' ? c.amount || 0 : 0), 0);
    const rows = [...new Set(mine.map(c => c.semester))].flatMap(n => [{ group: semesterName(n) }, ...mine.filter(c => c.semester === n).map(c => {
      const r = [`<b>${esc(c.scheme)}</b>`, esc(or(c.given_by)), rupees(c.amount), badge(c.status)];
      return can('editor') ? [...r, `<button type="button" class="link" data-claim="${c.id}" aria-label="Edit ${esc(c.scheme)}, ${semesterName(n)}">Edit</button>`] : r;
    })]);
    return `<section class="year" id="year-${y}"><h3>${ORDINAL[y] ? `${ORDINAL[y]} year` : 'Year not recorded'} <span class="sub">${esc([when, `paid ${rupees(paid)}`].filter(Boolean).join(', '))}</span></h3>${table([['Scheme'], ['Given by'], ['Amount', 'amt'], ['Status'], ...(can('editor') ? [['Change']] : [])], rows, 'claims')}</section>`;
  }).join('');
  $('out').innerHTML = `<button type="button" class="link crumb" data-do="back">${icon('back')}${from === 'dashboard' ? 'Dashboard' : 'All students'}</button>
    <div class="record"><div><h2 tabindex="-1">${esc(s.name)}</h2><p class="number">${esc(s.reg)}</p></div>${can('editor') ? `<div class="acts"><button type="button" class="plain" data-do="student-history">${icon('history')}Change history</button><button type="button" class="plain" data-do="edit-student">${icon('edit')}Edit student</button><button type="button" class="go" data-do="add-claim">${icon('plus')}Add claim</button></div>` : ''}</div>
    <div class="split"><div>${list.length
    ? `<dl class="sum">${cell('Schemes claimed', new Set(list.map(c => c.scheme.toLowerCase())).size)}${cell('Paid so far', rupees(sum(c => c.status === 'Paid')))}${cell('Waiting for payment', rupees(sum(c => ['Approved', 'Applied'].includes(c.status))))}</dl>${claimMap(s, list)}${years}`
    : `<div class="empty">${icon('sheet')}<h3>No schemes claimed</h3><p>This student is on record but has not claimed any scheme.</p></div>`}</div>
    <dl class="box facts">${cell('Department', or(s.department))}${cell('Degree', [s.level, s.degree].filter(Boolean).join(', ') || NONE)}${cell('Batch', batchName(s.batch))}${cell('Year of study now', yearNow(s.batch))}${cell('Community', or(s.community))}${cell('Family income', rupees(s.income))}${cell('First graduate', or(s.first_graduate))}${cell('School type', or(s.school_type))}${cell('Stay', or(s.stay))}</dl></div>`;
  if (opened && !$('sign').open) { scrollTo(0, 0); $('out').querySelector('h2').focus({ preventScroll: true }); }
}
async function openStudent(id, row) {
  from = page() === 'dashboard' ? 'dashboard' : 'students';
  current = null;
  await showStudent(id, row);
  if (page() !== 'students') { keepStudent = true; location.hash = 'students'; }
}
let keepStudent = false;

// ---- forms ----
let form = null; // { kind, record } while the form is open
function openForm(kind, record) {
  form = { kind, record };
  const fields = kind === 'student' ? choices.studentFields : choices.claimFields;
  const values = record || (kind === 'claim' ? { status: 'Applied' } : {});
  const title = kind === 'student' ? (record ? 'Edit student' : 'Add student') : `${record ? 'Edit' : 'Add'} claim for ${current.name}`;
  $('dlg').innerHTML = `<form class="dlg" id="record-form" novalidate><header><h2 id="dlg-title">${esc(title)}</h2><button type="button" class="tool" data-do="cancel" aria-label="Close">${icon('close')}</button></header><div class="body">${kind === 'student' && !record ? '<p class="sub">Department and batch are filled in for you if you leave them blank.</p>' : ''}<div class="grid">${fields.map(f => {
    const id = `d-${f.key}`;
    const v = f.key === 'semester' && !values[f.key] ? '' : String(values[f.key] ?? '');
    if (f.options) {
      const list = v && !f.options.includes(v) ? [...f.options, v] : f.options;
      return `<label>${f.title}<select id="${id}">${f.key === 'status' ? '' : `<option value="">${f.blank || NONE}</option>`}${list.map(o => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
    }
    const used = choices[kind][f.key];
    return `<label>${f.title}${f.required ? ' (required)' : ''}<input id="${id}" value="${esc(v)}" autocomplete="off"${f.number ? ' inputmode="decimal"' : ''}${f.hint ? ` placeholder="Like ${f.hint}"` : ''}${used ? ` list="${id}-l"` : ''}></label>${used ? `<datalist id="${id}-l">${used.map(o => `<option value="${esc(o)}">`).join('')}</datalist>` : ''}`;
  }).join('')}</div></div><footer><p class="bad" id="form-error" role="alert"></p><div class="acts"><button class="go">Save</button><button type="button" class="plain" data-do="cancel">Cancel</button>${record ? `<button type="button" class="plain bad" data-do="delete">Delete ${kind}</button>` : ''}</div></footer></form>`;
  $('dlg').showModal();
  $('dlg').querySelector('input,select').focus();
}
async function sendForm(remove) {
  const { kind, record } = form;
  const fields = kind === 'student' ? choices.studentFields : choices.claimFields;
  const body = { version: record?.version };
  if (!remove) for (const f of fields) body[f.key] = $(`d-${f.key}`).value;
  const base = kind === 'student' ? '/api/students' : record ? '/api/claims' : `/api/students/${current.id}/claims`;
  $('form-error').textContent = '';
  try {
    const r = await api(remove ? 'DELETE' : record ? 'PUT' : 'POST', record ? `${base}/${record.id}` : base, body);
    $('dlg').close();
    await loadChoices();
    if (kind === 'student' && remove) await showStudents(); else await showStudent(kind === 'student' ? r.id : current.id);
    toast(`${kind === 'student' ? 'Student' : 'Claim'} ${remove ? 'deleted' : record ? 'saved' : 'added'}.`, r.change);
  } catch (e) { $('form-error').textContent = e.message; }
}

// ---- dashboard ----
const filters = { academic_year: '', semester: '', batch: '', department: '', scheme: '', community: '', status: '' };
const ALL = { academic_year: 'All years', semester: 'All semesters', batch: 'All batches', department: 'All departments', scheme: 'All schemes', community: 'All communities', status: 'All statuses' };
const CHARTS = [['scheme', 'By scheme'], ['community', 'By community'], ['academic_year', 'By academic year'], ['semester', 'By semester'], ['status', 'By status']];
let claimsPage = 1;
let dash = null;
async function showDashboard() {
  dash = await api('GET', `/api/dashboard?${query({ ...filters, page: claimsPage })}`);
  for (const k in filters) fill(`f-${k}`, ALL[k], dash.choices[k], filters[k], k === 'batch' ? batchName : undefined);
  drawDashboard();
}
function countTo(el, to, show) { // runs a figure from its old value to the new one
  const start = Number(el.dataset.n || 0);
  el.dataset.n = to;
  if (calm.matches || start === to || document.hidden) { el.textContent = show(to); return; }
  const began = performance.now();
  const step = now => {
    if (Number(el.dataset.n) !== to) return;
    const t = Math.min(1, (now - began) / 600);
    el.textContent = show(t < 1 ? Math.round(start + (to - start) * (1 - (1 - t) ** 3)) : to);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function drawDashboard() {
  const focus = document.activeElement?.id;
  const measure = document.querySelector('[name=measure]:checked').value;
  const before = Object.fromEntries([...document.querySelectorAll('#charts .bar')].map(b => [b.id, b.dataset.size]));
  const { sums } = dash;
  const totals = [['Students claiming', sums.students, false], ['Claims', sums.claims, false], ['Paid', sums.paid, true], ['Waiting for payment', sums.waiting, true]];
  const show = (n, money) => (money ? rupees(n) : n.toLocaleString('en-IN'));
  if (!$('kpi').children.length) $('kpi').innerHTML = `<dl class="sum">${totals.map(([t]) => `<div><dt>${t}</dt><dd>0</dd></div>`).join('')}</dl>`;
  $('kpi').querySelectorAll('dd').forEach((el, i) => countTo(el, totals[i][1], n => show(n, totals[i][2])));
  $('kpi-said').textContent = totals.map(([t, n, money]) => `${t}: ${show(n, money)}`).join('. ');
  $('charts').innerHTML = CHARTS.map(([k, title]) => {
    const rows = k === 'scheme' ? [...dash.charts[k]].sort((a, b) => b[measure] - a[measure]) : dash.charts[k];
    const top = Math.max(1, ...rows.map(r => r[measure]));
    const tall = k === 'academic_year'; // time runs from left to right
    const bars = rows.map(r => {
      const size = r[measure] ? Math.max(0.6, r[measure] / top * 100) : 0;
      return `<button type="button" class="bar${filters[k] && filters[k] !== r.v ? ' off' : ''}" id="b-${k}-${dash.choices[k].indexOf(r.v)}" data-size="${size}" data-k="${k}" data-v="${esc(r.v)}" aria-pressed="${filters[k] === r.v}" data-tip="${esc(r.v)}: ${count(r.students, 'student')}, ${count(r.claims, 'claim')}, ${rupees(r.amount)}"><span><em>${esc(r.v)}</em><b>${measure === 'amount' ? rupees(r.amount) : r[measure].toLocaleString('en-IN')}</b></span><i style="${tall ? `height:${size * 1.7}px` : `width:${size}%`}"></i></button>`;
    }).join('');
    return `<section class="c-${k}"><h3>${title}</h3>${bars ? (tall ? `<div class="cols">${bars}</div>` : bars) : '<p class="sub">No claims yet.</p>'}</section>`;
  }).join('');
  if (!calm.matches) {
    for (const b of document.querySelectorAll('#charts .bar')) {
      const old = Number(before[b.id] || 0);
      const size = Number(b.dataset.size);
      const tall = b.dataset.k === 'academic_year';
      if (size && old !== size) b.lastElementChild.animate([{ transform: `scale${tall ? 'Y' : 'X'}(${old / size})`, transformOrigin: tall ? 'bottom' : 'left' }, { transform: 'none', transformOrigin: tall ? 'bottom' : 'left' }], { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }
  $('claims').innerHTML = `<div class="head"><h2>${count(sums.claims, 'claim')}</h2>${sums.claims ? `<button type="button" class="plain" data-do="export-claims">${icon('download')}Download as Excel</button>` : ''}</div>${dash.rows.length ? table([['Register number'], ['Student'], ['Batch'], ['Year'], ['Semester'], ['Scheme'], ['Amount', 'amt'], ['Status']],
    dash.rows.map(c => [`<button type="button" class="link" data-student="${c.student_id}">${regNo(c.reg)}</button>`, esc(c.name), esc(or(c.batch)), esc(or(c.academic_year)), c.semester || 'Whole year', esc(c.scheme), rupees(c.amount), badge(c.status)]), '', dash.rows.map(c => c.student_id)) + pager('claims', dash) : `<div class="empty">${icon('dashboard')}<h3>${Object.values(filters).some(Boolean) ? 'No claims match these filters' : 'No claims yet'}</h3><p>${Object.values(filters).some(Boolean) ? 'Clear a filter to see more.' : 'Figures appear here once claims are imported or added.'}</p></div>`}`;
  if (focus) $(focus)?.focus({ preventScroll: true });
}

// ---- Excel ----
const excel = () => (window.ExcelJS ? Promise.resolve() : new Promise((done, failed) => {
  const s = document.createElement('script');
  s.src = 'vendor/exceljs.min.js';
  s.onload = done;
  s.onerror = () => failed(new Error('The Excel part of the program could not be loaded.'));
  document.head.append(s);
}));
async function download(name, headings, rows) {
  await excel();
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Scheme data', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = headings.map(h => ({ width: Math.max(12, h.length + 4) }));
  sheet.addRow(headings).font = { bold: true };
  rows.forEach(r => sheet.addRow(r));
  sheet.getColumn(1).numFmt = '@'; // keeps register numbers whole
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
async function exportRows(what, f) {
  const t = await api('GET', `/api/export/${what}?${query(f)}`);
  await download(`scheme-${what}-${today()}.xlsx`, t.headings, t.rows);
}

// ---- import ----
let sheet = null; // { headings, rows: [{ line, cells }], map, checked }
const allFields = () => [...choices.studentFields.map(f => ({ ...f, id: `s_${f.key}`, part: 'student' })), ...choices.claimFields.map(f => ({ ...f, id: `c_${f.key}`, part: 'claim' }))];
const namesOf = f => [f.title, ...f.also].map(plain);

function splitText(t) { // reads CSV, or rows pasted from Excel
  const s = t.replace(/^\ufeff/, '');
  const first = s.split('\n')[0];
  const sep = first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',';
  const out = [];
  let row = [];
  let c = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch !== '"') c += ch;
      else if (s[i + 1] === '"') { c += '"'; i++; } else quoted = false;
    } else if (ch === '"' && !c) quoted = true;
    else if (ch === sep) { row.push(c); c = ''; } else if (ch === '\n') { row.push(c.replace(/\r$/, '')); out.push(row); row = []; c = ''; } else c += ch;
  }
  row.push(c.replace(/\r$/, ''));
  out.push(row);
  return out;
}
function importStep(n) { // 1 choose, 2 check, 3 import
  [...$('steps').children].forEach((li, i) => { li.className = i + 1 < n ? 'done' : ''; if (i + 1 === n) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current'); });
  $('drop').classList.toggle('has', n > 1);
}
async function takeRows(grid) {
  const rows = grid.map((r, i) => ({ line: i + 1, cells: Array.from(r, v => String(v ?? '').trim()) })).filter(r => r.cells.some(Boolean));
  const fields = allFields();
  const score = r => fields.filter(f => r.cells.some(c => namesOf(f).includes(plain(c)))).length;
  const top = rows.slice(0, 15).reduce((best, r) => (!best || score(r) > score(best) ? r : best), null); // skips title rows above the headings
  if (!top || rows.length < 2) throw new Error('No rows were found. The file needs one row of column headings and at least one row of data.');
  const used = new Set();
  const map = {};
  for (const f of fields) {
    map[f.id] = namesOf(f).map(n => top.cells.findIndex((c, i) => !used.has(i) && plain(c) === n)).find(i => i >= 0) ?? -1;
    if (map[f.id] >= 0) used.add(map[f.id]);
  }
  sheet = { headings: top.cells, rows: rows.slice(rows.indexOf(top) + 1), map };
  await checkSheet();
  importStep(2);
  $('imp').scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' });
}
const mapped = () => sheet.rows.map(({ line, cells }) => {
  const r = { line, student: {}, claim: {} };
  for (const f of allFields()) if (sheet.map[f.id] >= 0) r[f.part][f.key] = cells[sheet.map[f.id]] || '';
  return r;
});
async function checkSheet() {
  const p = await api('POST', '/api/import/check', { rows: mapped() });
  const missing = allFields().filter(f => f.required && f.part === 'student' && sheet.map[f.id] < 0).map(f => f.title);
  const unused = sheet.headings.filter((h, i) => h && !Object.values(sheet.map).includes(i));
  $('imp').innerHTML = `<div class="box"><h3>Match the columns</h3><p class="sub">Check that each field points to the right column in your file.</p><div class="grid">${allFields().map(f => `<label>${f.title}<select id="m-${f.id}"><option value="-1">Not in the file</option>${sheet.headings.map((h, i) => (h ? `<option value="${i}"${sheet.map[f.id] === i ? ' selected' : ''}>${esc(h)}</option>` : '')).join('')}</select></label>`).join('')}</div>${unused.length ? `<p>Columns that will be left out: ${unused.map(esc).join(', ')}.</p>` : ''}</div>
    <div class="box"><h3>Check the rows</h3><dl class="sum">${cell('Rows ready', p.ready)}${cell('New students', p.added)}${cell('Already on record', p.updated)}${cell('Rows with problems', p.skipped)}</dl>${missing.length ? `<p class="bad">Choose a column for ${missing.join(' and ')}.</p>` : ''}
    ${p.skipped ? `<h3 style="margin:20px 0 10px">Rows that will be skipped</h3>${table([['Row'], ['Register number'], ['Problem']], p.problems.map(b => [b.line, esc(or(b.reg)), esc(b.error)]))}${p.skipped > p.problems.length ? `<p>And ${p.skipped - p.problems.length} more.</p>` : ''}` : ''}
    <p class="sub" style="margin:14px 0">A claim for the same student, scheme, year and semester is updated, not added twice. Blank cells never erase what is on record. A backup is made before the import.</p>
    <div class="acts"><button type="button" class="go" data-do="import"${p.ready ? '' : ' disabled'}>Import ${count(p.ready, 'row')}</button><button type="button" class="plain" data-do="cancel-import">Cancel</button></div></div>`;
}
async function readFile(file) {
  if (!file) return;
  $('drop-name').textContent = file.name;
  $('imp').innerHTML = '<p>Reading the file…</p>';
  try {
    if (/\.xls$/i.test(file.name)) throw new Error('This is the older .xls format. Open it in Excel, save it as .xlsx and choose it again.');
    if (!/\.xlsx$/i.test(file.name)) return await takeRows(splitText(await file.text()));
    await excel();
    const book = new ExcelJS.Workbook();
    try { await book.xlsx.load(await file.arrayBuffer()); } catch { throw new Error('This file could not be read. Check that it opens in Excel and has no password.'); }
    const ws = book.worksheets.find(w => w.actualRowCount > 1);
    if (!ws) throw new Error('The file has no rows.');
    const value = c => {
      const v = c.value && typeof c.value === 'object' && 'result' in c.value ? c.value.result : c.value;
      return typeof v === 'number' ? String(v) : v instanceof Date ? v.toISOString().slice(0, 10) : c.text;
    };
    const grid = [];
    ws.eachRow((row, n) => { grid[n - 1] = Array.from({ length: ws.columnCount }, (_, i) => value(row.getCell(i + 1))); });
    await takeRows(Array.from(grid, r => r || []));
  } catch (e) { clearImport(`<p class="box bad">${esc(e.message)}</p>`); }
}
const DROP = $('drop-name').textContent;
function clearImport(message = '') {
  sheet = null;
  $('imp').innerHTML = message;
  $('paste').value = '';
  $('file').value = '';
  $('drop-name').textContent = DROP;
  importStep(1);
}
async function doImport(button) {
  button.disabled = true;
  button.classList.add('busy');
  button.textContent = 'Importing…';
  importStep(3);
  try {
    const r = await api('POST', '/api/import', { rows: mapped() });
    clearImport();
    await loadChoices();
    Object.assign(find, { reg: '', department: '', level: '', batch: '', page: 1 });
    drawFind();
    location.hash = 'students';
    toast(`${count(r.imported, 'row')} imported: ${count(r.added, 'new student')}, ${r.updated} already on record.`);
  } catch (e) { button.disabled = false; button.classList.remove('busy'); button.textContent = 'Try again'; importStep(2); throw e; }
}

// ---- department codes ----
async function showDepartments() {
  const { departments } = await api('GET', '/api/departments');
  const edit = can('editor');
  const level = (id, v) => `<select id="${id}" aria-label="UG or PG">${['', 'UG', 'PG'].map(o => `<option value="${o}"${o === v ? ' selected' : ''}>${o || 'Both or not known'}</option>`).join('')}</select>`;
  $('p-departments').innerHTML = `<p class="sub" style="margin-bottom:16px">Name each code once, and every student with that code gets the department.</p>
    ${departments.length ? table([['Code'], ['Department'], ['UG or PG'], ['Students', 'amt'], ...(edit ? [['Change']] : [])], departments.map(d => {
      const base = [`<b>${d.code}</b>`, edit ? `<input type="text" id="dn-${d.code}" aria-label="Name for ${d.code}" value="${esc(d.name || d.found)}" placeholder="Type the department name">` : esc(or(d.name)), edit ? level(`dl-${d.code}`, d.level) : esc(d.level || 'Not set'), d.students];
      return edit ? [...base, `<button type="button" class="link" data-dept="${d.code}">Save</button>${d.listed ? ` &nbsp; <button type="button" class="link" data-dept-remove="${d.code}">Remove</button>` : ' <span class="sub">not saved yet</span>'}`] : base;
    })) : `<div class="empty">${icon('departments')}<h3>No codes yet</h3><p>Paste the list below. Codes found in imported records will also appear here.</p></div>`}
    ${edit ? `<div class="box" style="margin-top:20px"><h3>Add codes</h3><label for="dept-paste">Paste from Excel: code, department name, and UG or PG if you know it. One code on each line.</label><textarea id="dept-paste"></textarea><button type="button" class="go" data-do="add-codes">Add these codes</button></div>` : ''}`;
}
async function saveCodes(list) {
  const r = await api('POST', '/api/departments', { departments: list });
  await loadChoices();
  await showDepartments();
  toast(`Department codes saved. ${count(r.students, 'student')} updated.`);
}

// ---- history ----
let historyOf = { reg: '', page: 1 };
async function showHistory() {
  const d = await api('GET', `/api/history?${query(historyOf)}`);
  $('p-history').innerHTML = `<form class="find" id="history-find"><label>Register number<input id="h-reg" value="${esc(historyOf.reg)}" placeholder="Blank shows all changes" autocomplete="off"></label><button class="go">Search</button></form>
    ${d.rows.length ? table([['When'], ['Who'], ['Register number'], ['Change'], ['']], d.rows.map(h => [esc(new Date(h.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })), esc(h.username), h.reg ? regNo(h.reg) : '–', `<div>${esc(h.summary)}${h.changes.map(c => `<div class="changes">${esc(c)}</div>`).join('')}</div>`, h.canUndo ? `<button type="button" class="link" data-undo="${h.id}">Undo</button>` : h.undone ? '<span class="changes">Undone</span>' : ''])) + pager('history', d) : `<div class="empty">${icon('history')}<h3>No changes found</h3><p>Every addition, change, import and deletion is listed here with who made it.</p></div>`}`;
}
const undo = attempt(async id => {
  const r = await api('POST', `/api/history/${id}/undo`);
  $('toast').hidden = true;
  await loadChoices();
  if (page() === 'history') await showHistory(); else { await showStudent(r.student); if (page() !== 'students') { keepStudent = true; location.hash = 'students'; } }
  toast('The change was undone.');
});

// ---- account ----
const ROLES = { admin: 'Administrator: everything, including accounts', editor: 'Editor: view, change and import records', viewer: 'Viewer: view and download only' };
async function showAccount() {
  let html = `<p class="sub" style="margin-bottom:16px">Signed in as ${esc(me.name)} (${esc(me.username)})</p><form class="box" id="password-form"><h3>Change your password</h3><div class="grid"><label>Current password<input type="password" id="pw-now" autocomplete="current-password"></label><label>New password<input type="password" id="pw-new" autocomplete="new-password"></label></div><button class="go">Change password</button></form>`;
  if (can('admin')) {
    const [{ users }, b] = await Promise.all([api('GET', '/api/users'), api('GET', '/api/backups')]);
    html += `<div class="box"><h3>Backups</h3><p>A backup is made each day the program runs, and before every import. They are in ${esc(b.folder)}.${b.second ? ` A second copy goes to ${esc(b.second)}.` : ' <b class="bad">There is no second backup folder yet.</b> Set one on another drive, as DEPLOYMENT.md explains.'}</p><p>Latest: ${esc(b.files[0] || 'none yet')}</p><button type="button" class="plain" data-do="backup">Back up now</button></div>
      <div class="box"><h3>Staff accounts</h3>${table([['Username'], ['Name'], ['Can do'], ['State'], ['Change']], users.map(u => [esc(u.username), esc(u.name), `<select data-role="${u.id}" aria-label="What ${esc(u.username)} can do">${Object.keys(ROLES).map(r => `<option value="${r}"${r === u.role ? ' selected' : ''}>${ROLES[r].split(':')[0]}</option>`).join('')}</select>`, u.active ? 'Active' : 'Switched off', `<button type="button" class="link" data-active="${u.id}" data-to="${u.active ? '' : '1'}">${u.active ? 'Switch off' : 'Switch on'}</button>`]))}
      <form id="user-form" style="margin-top:24px"><h3>Add a staff account</h3><div class="grid"><label>Name<input type="text" id="u-name" autocomplete="off"></label><label>Username<input type="text" id="u-username" autocomplete="off"></label><label>First password<input type="password" id="u-password" autocomplete="new-password"></label><label>Can do<select id="u-role">${Object.entries(ROLES).reverse().map(([k, v]) => `<option value="${k}"${k === 'editor' ? ' selected' : ''}>${v}</option>`).join('')}</select></label></div><button class="go">Add account</button></form></div>`;
  }
  $('p-account').innerHTML = html;
}

// ---- signing in ----
// The university's logo is shown as it is. Only the ring around it moves: it closes once, then turns while the program checks the password.
const SEAL = '<div class="seal" id="seal"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="track" cx="50" cy="50" r="48.5" pathLength="120"/><circle class="ring" cx="50" cy="50" r="45.5" pathLength="100"/></svg><span><img src="logo.png" alt="Anna University" width="768" height="768"></span></div>';
function signIn(message, first) {
  if ($('sign').open) return;
  const username = `<label>Username<input type="text" id="si-username" autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(me?.username || '')}" required></label>`;
  $('sign').innerHTML = `<div class="sign-panel"><img src="campus.webp" alt="" width="1280" height="720"><div><h2>Every scheme a student has claimed, year by year.</h2><p>Scheme Records for the dean’s office</p></div></div>
    <div class="sign-side"><form id="sign-form">${SEAL}<h2 id="sign-title">${first ? 'Create the first account' : 'Sign in'}</h2><p class="sub">${esc(message)}</p>${first ? '<label>Your name<input type="text" id="si-name" autocomplete="name" required></label>' : ''}${username}
      <label class="secret">Password<input type="password" id="si-password" autocomplete="${first ? 'new-password' : 'current-password'}" required><button type="button" data-do="show-password" aria-controls="si-password">Show</button></label>
      <p class="hint" id="si-hint"${first ? '' : ' hidden'}>At least 10 characters</p>
      <p class="bad" id="si-error" role="alert"></p><button class="go">${first ? 'Create account' : 'Sign in'}</button>
      ${first ? '' : '<p class="help">Forgotten your password? An administrator can reset it on the computer where this program runs.</p>'}</form></div>`;
  $('sign').dataset.first = first ? '1' : '';
  $('sign').classList.toggle('again', !!me); // closes over the page only when someone was already working
  $('sign').showModal();
  $(first ? 'si-name' : me ? 'si-password' : 'si-username').focus();
}
async function sendSignIn() {
  const first = !!$('sign').dataset.first;
  const before = me?.id;
  $('si-error').textContent = '';
  $('seal').classList.add('checking');
  try {
    await busy($('sign-form').querySelector('.go'), async () => {
      const r = await api('POST', first ? '/api/setup' : '/api/sign-in', { username: $('si-username').value, password: $('si-password').value, name: $('si-name')?.value });
      if (before && before !== r.user.id) return location.reload();
      me = r.user;
      used = Date.now();
      if (!choices) await begin();
      $('si-password').value = '';
      $('sign').close();
    });
  } catch (e) { $('si-error').textContent = e.message; $('si-password').select(); }
  $('seal').classList.remove('checking');
}
const NAV = [['students', 'Students'], ['dashboard', 'Dashboard'], ['import', 'Import', 'editor'], ['departments', 'Departments'], ['history', 'History', 'editor'], ['account', 'Account']];
const TITLES = { students: 'Students', dashboard: 'Dashboard', import: 'Import from Excel', departments: 'Department codes', history: 'Change history', account: 'Account' };
async function begin() {
  $('app').hidden = false;
  $('who').textContent = me.name;
  $('who-role').textContent = ROLES[me.role].split(':')[0];
  $('nav').innerHTML = NAV.filter(([, , role]) => !role || can(role)).map(([k, t]) => `<a href="#${k}">${icon(k)}${t}</a>`).join('');
  importStep(1);
  await loadChoices();
  await route();
}
function menu(open) { // the side menu on small screens
  if ($('side').classList.contains('open') === open) return;
  $('side').classList.toggle('open', open);
  $('scrim').hidden = !open;
  $('menu').setAttribute('aria-expanded', open);
  if (open) setTimeout(() => $('nav').querySelector('[aria-current]')?.focus(), 60); else $('menu').focus();
}

// Signs out after a time without use, and keeps the session alive while someone is typing.
let used = Date.now();
let pinged = Date.now();
for (const e of ['pointerdown', 'keydown', 'scroll']) addEventListener(e, () => { used = Date.now(); }, { passive: true, capture: true });
setInterval(async () => {
  if (!me || $('sign').open) return;
  if (Date.now() - used > limit * 60e3) {
    await api('POST', '/api/sign-out').catch(() => {});
    signIn('You were signed out because the program was not used for a while.');
  } else if (used > pinged && Date.now() - pinged > 60e3) { pinged = Date.now(); api('GET', '/api/me').catch(() => {}); }
}, 15e3);

// ---- pages ----
const PAGES = { students: () => showStudents(), dashboard: showDashboard, import: () => {}, departments: showDepartments, history: showHistory, account: showAccount };
const page = () => { const p = location.hash.slice(1); return PAGES[p] && (can('editor') || !['import', 'history'].includes(p)) ? p : 'students'; };
let shown = '';
const route = attempt(async () => {
  const p = page();
  $('tip').hidden = true;
  menu(false);
  for (const k in PAGES) $(`p-${k}`).hidden = k !== p;
  [...$('nav').children].forEach((a, i) => { if (a.hash === `#${p}`) { a.setAttribute('aria-current', 'page'); $('nav').style.setProperty('--on-page', i); } else a.removeAttribute('aria-current'); });
  $('title').textContent = TITLES[p];
  document.title = `${TITLES[p]} | Scheme Records`;
  $('jump').hidden = p === 'students';
  $('j-reg').value = '';
  const kept = p === 'students' && keepStudent;
  if (shown && shown !== p && !kept && !calm.matches) $(`p-${p}`).animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
  shown = p;
  if (kept) { keepStudent = false; return; }
  await PAGES[p]();
});
addEventListener('hashchange', () => { if (me) { route(); scrollTo(0, 0); } });

// ---- what the buttons do ----
const DO = {
  back: async () => { if (from === 'dashboard') location.hash = 'dashboard'; else await showStudents(); current = null; },
  'add-student': () => openForm('student'),
  'edit-student': () => openForm('student', current),
  'add-claim': () => openForm('claim'),
  'student-history': () => { historyOf = { reg: current.reg, page: 1 }; location.hash = 'history'; },
  cancel: () => $('dlg').close(),
  delete: () => sendForm(true),
  'show-password': b => {
    const hidden = $('si-password').type === 'password';
    $('si-password').type = hidden ? 'text' : 'password';
    b.textContent = hidden ? 'Hide' : 'Show';
    $('si-password').focus();
  },
  'close-toast': () => { $('toast').hidden = true; },
  'export-students': b => busy(b, () => exportRows('students', { ...find, page: '' })),
  'export-claims': b => busy(b, () => exportRows('claims', filters)),
  import: b => doImport(b),
  'cancel-import': () => clearImport(),
  'add-codes': async () => {
    const list = splitText($('dept-paste').value).filter(r => /^\s*\d{1,3}\s*$/.test(r[0])).map(r => ({ code: r[0].trim().padStart(3, '0'), name: r[1], level: r[2] }));
    if (!list.length) throw new Error('No codes were found. Each line needs a 3-digit code and a name, copied from two Excel columns or separated by a comma.');
    await saveCodes(list);
  },
  backup: async () => { const b = await api('POST', '/api/backups'); await showAccount(); toast(b.warning || `Backup made: ${b.name}`); },
};
document.addEventListener('click', attempt(async e => {
  const b = e.target.closest('button');
  if (!b) {
    const row = e.target.closest('tr[data-open]');
    if (row && !String(getSelection())) await openStudent(row.dataset.open, row.querySelector('.reg'));
    return;
  }
  const d = b.dataset;
  if (d.do) await DO[d.do](b);
  else if (d.student) await openStudent(d.student, b.querySelector('.reg'));
  else if (d.claim) openForm('claim', current.claims.find(c => c.id === Number(d.claim)));
  else if (d.year) {
    const y = $(`year-${d.year}`);
    y.scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' });
    y.classList.remove('lit');
    y.offsetWidth; // so the highlight can play again
    y.classList.add('lit');
  } else if (d.undo) await undo(d.undo);
  else if (d.dept) await saveCodes([{ code: d.dept, name: $(`dn-${d.dept}`).value, level: $(`dl-${d.dept}`).value }]);
  else if (d.deptRemove) { await api('DELETE', `/api/departments/${d.deptRemove}`); await showDepartments(); }
  else if (d.active) { await api('PUT', `/api/users/${d.active}`, { active: !!d.to }); await showAccount(); }
  else if (d.k) { filters[d.k] = filters[d.k] === d.v ? '' : d.v; claimsPage = 1; await showDashboard(); }
  else if (d.page) {
    const n = Number(d.n);
    if (d.page === 'students') { find.page = n; await showStudents(); } else if (d.page === 'claims') { claimsPage = n; await showDashboard(); } else { historyOf.page = n; await showHistory(); }
  }
}));
document.addEventListener('submit', attempt(async e => {
  e.preventDefault();
  const id = e.target.id;
  if (id === 'find') await search();
  else if (id === 'jump') await jump();
  else if (id === 'record-form') await busy(e.target.querySelector('.go'), () => sendForm());
  else if (id === 'sign-form') await sendSignIn();
  else if (id === 'history-find') { historyOf = { reg: $('h-reg').value, page: 1 }; await showHistory(); }
  else if (id === 'password-form') { await api('POST', '/api/password', { current: $('pw-now').value, password: $('pw-new').value }); e.target.reset(); toast('Your password was changed.'); }
  else if (id === 'user-form') { await api('POST', '/api/users', { name: $('u-name').value, username: $('u-username').value, password: $('u-password').value, role: $('u-role').value }); await showAccount(); toast('Account added.'); }
}));
let typing;
const search = attempt(async (openExact = true) => {
  clearTimeout(typing);
  for (const k of ['reg', 'department', 'level', 'batch']) find[k] = $(`q-${k}`).value.trim();
  find.page = 1;
  await showStudents(openExact === true);
});
// The list follows the typing. Pressing Enter opens the student whose whole number was typed.
$('q-reg').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => search(false), 250); });
async function jump() {
  const reg = $('j-reg').value.trim();
  if (!reg) return;
  Object.assign(find, { reg, department: '', level: '', batch: '', page: 1 });
  drawFind();
  from = 'students';
  keepStudent = true; // the page is filled here, not by the change of address
  location.hash = 'students';
  await showStudents(true);
}
for (const k of ['department', 'level', 'batch']) $(`q-${k}`).addEventListener('change', search);
$('clear').addEventListener('click', () => { for (const k of ['reg', 'department', 'level', 'batch']) $(`q-${k}`).value = ''; search(); });
$('filters').addEventListener('change', attempt(async e => {
  filters[e.target.id.slice(2)] = e.target.value;
  claimsPage = 1;
  await showDashboard();
}));
$('measure').addEventListener('change', () => drawDashboard());
$('reset').addEventListener('click', attempt(async () => { for (const k in filters) filters[k] = ''; claimsPage = 1; await showDashboard(); }));
$('p-account').addEventListener('change', attempt(async e => {
  if (!e.target.dataset.role) return;
  try { await api('PUT', `/api/users/${e.target.dataset.role}`, { role: e.target.value }); } finally { await showAccount(); }
  toast('Account changed.');
}));
$('template').addEventListener('click', attempt(() => download('scheme-import-blank.xlsx', allFields().map(f => f.title), [])));
$('file').addEventListener('change', e => readFile(e.target.files[0]));
for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
  addEventListener(type, e => { // a file dropped beside the box must not replace the page
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    const over = $('drop').contains(e.target);
    $('drop').classList.toggle('over', over && ['dragenter', 'dragover'].includes(type));
    if (type === 'drop' && over) readFile(e.dataTransfer.files[0]);
  });
}
$('read').addEventListener('click', attempt(() => takeRows(splitText($('paste').value))));
$('imp').addEventListener('change', attempt(async e => {
  if (!e.target.id.startsWith('m-')) return;
  sheet.map[e.target.id.slice(2)] = Number(e.target.value);
  await checkSheet();
  $(e.target.id).focus();
}));
$('sign').addEventListener('cancel', e => e.preventDefault());
$('sign').addEventListener('input', () => { $('si-hint').classList.toggle('met', $('si-password').value.length >= 10); });
$('menu').addEventListener('click', () => menu(true));
$('scrim').addEventListener('click', () => menu(false));
addEventListener('keydown', e => { if (e.key === 'Escape') menu(false); });
$('nav').addEventListener('click', e => { // the address does not change when the open page is chosen again, so show it afresh here
  if (e.target.closest('a')?.hash === location.hash) { route(); scrollTo(0, 0); }
});
$('theme').addEventListener('click', () => {
  const now = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = now === 'dark' ? 'light' : 'dark';
  theme.set(document.documentElement.dataset.theme);
});
$('sign-out').addEventListener('click', attempt(async () => { await api('POST', '/api/sign-out'); location.reload(); }));

const tip = $('tip');
const hideTip = () => { tip.hidden = true; };
$('charts').addEventListener('pointermove', e => {
  const b = e.target.closest('.bar');
  if (!b || e.pointerType === 'touch') return hideTip();
  tip.textContent = b.dataset.tip;
  tip.hidden = false;
  tip.style.left = `${Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8)}px`;
  tip.style.top = `${e.clientY + 18 + tip.offsetHeight > innerHeight ? e.clientY - tip.offsetHeight - 10 : e.clientY + 18}px`;
});
$('charts').addEventListener('pointerleave', hideTip);
addEventListener('scroll', hideTip, { passive: true });

// ---- start ----
try {
  const r = await api('GET', '/api/me');
  limit = r.signOutAfterMinutes;
  me = r.user;
  if (r.needsSetup) signIn('This account manages everything, so keep its password safe.', true);
  else if (!me) signIn('Use your Scheme Records account.');
  else await begin();
} catch (e) { toast(e.message, null, true); }
