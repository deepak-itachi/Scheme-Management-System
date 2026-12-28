'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../lib/rules');

const student = (input, ...rest) => R.cleanStudent({ reg: '2025179040', name: 'Test', ...input }, ...rest);
const claim = (input, batch = '2022-2026') => R.cleanClaim({ scheme: 'Scheme A', ...input }, batch);

test('a register number gives the joining year, department code and roll number', () => {
  assert.deepEqual(R.readReg('2025179040'), { year: '2025', code: '179', roll: '040' });
  for (const bad of ['202517904', '20251790401', '1925179040', '2999179040', 'AB25179040']) assert.equal(R.readReg(bad), null, bad);
});

test('department and batch come from the register number', () => {
  assert.equal(student({}).value.department, 'Code 179');
  assert.equal(student({}).value.batch, '2025');
  const codes = new Map([['179', { name: 'Dept X', level: 'PG' }]]);
  const v = student({}, null, { codes }).value;
  assert.deepEqual([v.department, v.level, v.batch], ['Dept X', 'PG', '2025-2027']);
  assert.equal(student({ department: 'Typed' }, null, { codes }).value.department, 'Typed');
  assert.equal(student({ department: 'dept x.' }, null, { codes, preferCode: true }).value.department, 'Dept X');
  assert.equal(student({}, { department: 'Moved', level: 'PG', batch: '2025-2027' }, { codes, preferCode: true }).value.department, 'Moved');
});

test('bad register numbers are explained', () => {
  assert.match(student({ reg: '2.02518E+09' }).error, /Excel shortened/);
  assert.match(student({ reg: '12345' }).error, /10 digits/);
  assert.equal(student({ reg: '12345' }, null, { tenDigits: false }).value.reg, '12345');
  assert.equal(student({ reg: ' 2025 179-040 ' }).value.reg, '2025179040');
});

test('batches', () => {
  const cases = [['22', 'UG', '', '2022-2026'], ['22 batch', 'PG', '', '2022-2024'], ['2022-26', 'UG', '', '2022-2026'], ['2022 to 2024', 'PG', '', '2022-2024'], ['22', 'UG', 'B.Arch', '2022-2027'], ['22', '', '', '2022'], ['abc', 'UG', '', ''], ['2026-2022', 'UG', '', '']];
  for (const [v, level, degree, want] of cases) assert.equal(R.readBatch(v, level, degree), want, v);
  assert.equal(student({ degree: 'M.E.' }).value.batch, '2025-2027');
  assert.equal(student({ batch: '2025-2029' }).value.level, 'UG');
});

test('claim years and semesters', () => {
  const cases = [[{ academic_year: 'II', semester: '3' }, '2023-24', 3], [{ semester: 'Sem 4' }, '2023-24', 4], [{ academic_year: '2023-2024', semester: 'even' }, '2023-24', 4], [{ academic_year: '3rd year' }, '2024-25', 0], [{ academic_year: '2024-25', semester: 'V' }, '2024-25', 5]];
  for (const [input, year, sem] of cases) { const { value } = claim(input); assert.deepEqual([value.academic_year, value.semester], [year, sem]); }
  assert.match(claim({ academic_year: '2023-25' }).error, /Academic year/);
  for (const semester of ['12', 'abc']) assert.match(claim({ semester }).error, /Semester/);
  assert.match(claim({ academic_year: 'II' }, '').error, /batch/);
});

test('amounts and status', () => {
  assert.equal(claim({ amount: 'Rs. 12,000/-' }).value.amount, 12000);
  assert.equal(claim({ amount: '' }).value.amount, null);
  assert.match(claim({ amount: 'six' }).error, /number/);
  assert.equal(claim({ status: 'paid' }).value.status, 'Paid');
  assert.equal(claim({}).value.status, 'Not recorded');
  assert.match(claim({ status: 'Maybe' }).error, /not one of/);
  assert.match(R.cleanClaim({ amount: '5' }, '').error, /Scheme is missing/);
});
