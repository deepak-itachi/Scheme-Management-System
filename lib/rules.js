'use strict';
// The fields of a student and a claim, and the rules that clean and check them.
// The forms, the Excel import and the server all use these.

const NOT_RECORDED = 'Not recorded';
const STATUSES = ['Paid', 'Approved', 'Applied', 'Rejected', NOT_RECORDED];
const COMMUNITIES = ['BC', 'BCM', 'MBC', 'DNC', 'SC', 'SCA', 'SCC', 'ST', 'OC'];

// "also" lists other column headings that the import recognises.
const STUDENT_FIELDS = [
  { key: 'reg', title: 'Register number', required: true, also: ['reg no', 'regno', 'register no', 'reg number', 'registration number', 'registration no', 'roll no'] },
  { key: 'name', title: 'Student name', required: true, also: ['name', 'name of the student'] },
  { key: 'department', title: 'Department', also: ['dept', 'branch', 'dept name', 'department name'] },
  { key: 'level', title: 'UG or PG', also: ['ug pg', 'level', 'course level'], options: ['UG', 'PG'] },
  { key: 'degree', title: 'Degree', also: ['course', 'programme', 'program'] },
  { key: 'batch', title: 'Batch', also: ['batch year', 'admission year', 'year of admission', 'admitted year', 'joining year', 'year of joining'], hint: '2022-2026' },
  { key: 'community', title: 'Community', also: ['caste', 'category', 'community category'] },
  { key: 'income', title: 'Family income', number: true, also: ['income', 'annual income', 'parental income', 'parent income'] },
  { key: 'first_graduate', title: 'First graduate', also: ['fg', 'first graduate yes no'], options: ['Yes', 'No'] },
  { key: 'school_type', title: 'School type', also: ['school'] },
  { key: 'stay', title: 'Stay', also: ['hostel', 'hosteller day scholar', 'hostel day scholar'] },
];
const CLAIM_FIELDS = [
  { key: 'scheme', title: 'Scheme', required: true, also: ['scheme name', 'scholarship', 'scholarship name', 'name of the scheme'] },
  { key: 'academic_year', title: 'Academic year', also: ['claim year', 'scheme year', 'year of claim', 'scholarship year', 'year', 'year of study', 'studying year'], hint: '2024-25' },
  { key: 'semester', title: 'Semester', also: ['sem', 'sem no', 'semester no'], options: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'], blank: 'Whole year' },
  { key: 'given_by', title: 'Given by', also: ['provider', 'funded by', 'sponsor'] },
  { key: 'amount', title: 'Amount', number: true, also: ['amount paid', 'scholarship amount', 'amount claimed', 'sanctioned amount'] },
  { key: 'status', title: 'Status', also: ['claim status', 'payment status'], options: STATUSES },
];

const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };

const text = v => String(v ?? '').replace(/\s+/g, ' ').trim();
const plain = v => text(v).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const squash = v => plain(v).replace(/ /g, '');

// "II", "2nd year", "Sem 2" and "2" are all 2. Anything else is 0.
function smallNumber(v) {
  const t = plain(v).replace(/\b(year|yr|semester|sem)\b/g, '').trim().replace(/^(\d+)(st|nd|rd|th)$/, '$1');
  return ROMAN[t] || (/^\d{1,2}$/.test(t) ? Number(t) : 0);
}

// A number, null when blank, or NaN when it is not a number.
function toNumber(v) {
  const t = text(v).replace(/^rs\.?/i, '').replace(/[₹,\s]/g, '').replace(/\/-$/, '');
  return t === '' ? null : /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

const startYear = v => Number(String(v).slice(0, 4)) || 0;
const academicYear = n => `${n}-${String(n + 1).slice(2)}`;

function readLevel(level, degree) {
  const t = squash(level);
  if (/^(ug|under)/.test(t)) return 'UG';
  if (/^(pg|post)/.test(t)) return 'PG';
  const d = squash(degree);
  if (/^mbbs/.test(d)) return 'UG';
  return /^m/.test(d) ? 'PG' : /^b/.test(d) ? 'UG' : '';
}

// The 22 batch is 2022-2026 for UG and 2022-2024 for PG. Returns '' when it cannot be read.
// Without UG or PG only the joining year is known, so the batch is just "2022" until that is filled in.
function readBatch(v, level, degree) {
  const m = text(v).replace(/batch/i, '').trim().match(/^(\d{4}|\d{2})(?:\s*(?:-|–|\/|to)\s*(\d{4}|\d{2}))?$/i);
  if (!m) return '';
  const full = y => (y.length === 4 ? Number(y) : 2000 + Number(y));
  const from = full(m[1]);
  const length = /^barch/.test(squash(degree)) ? 5 : level === 'PG' ? 2 : 4;
  if (!m[2] && !level && length === 4) return String(from);
  const to = m[2] ? full(m[2]) : from + length;
  return to > from && to - from < 8 ? `${from}-${to}` : '';
}

function readFields(fields, input, old) {
  const v = {};
  for (const f of fields) {
    v[f.key] = text(input[f.key]).slice(0, 200);
    if (f.required && !v[f.key] && !(old && old[f.key])) return { error: `${f.title} is missing.` };
    if (f.number) {
      v[f.key] = toNumber(v[f.key]);
      if (Number.isNaN(v[f.key])) return { error: `${f.title} must be a number.` };
    }
  }
  return { value: v };
}

// A register number is the joining year (4 digits), the department code (3) and the roll number (3).
function readReg(reg) {
  const m = /^(20\d\d)(\d{3})(\d{3})$/.exec(reg);
  return m && Number(m[1]) <= new Date().getFullYear() + 1 ? { year: m[1], code: m[2], roll: m[3] } : null;
}

// Returns { value } or { error }. "old" is the saved student when there is one.
// codes: Map of department code -> { name, level }. preferCode: use the name listed for the code, whatever the input says.
function cleanStudent(input, old, { codes = new Map(), tenDigits = true, preferCode = false } = {}) {
  const { value: v, error } = readFields(STUDENT_FIELDS, input, old);
  if (error) return { error };
  if (/^\d+(\.\d+)?e\+?\d+$/i.test(v.reg)) return { error: 'Excel shortened this register number. Format the column as text or number and try again.' };
  v.reg = v.reg.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z0-9]+$/.test(v.reg)) return { error: 'Register number can have only letters and digits.' };
  const parts = readReg(v.reg);
  if (tenDigits && !parts) return { error: 'Register number is not valid. Check its 10 digits.' };
  const listed = parts && codes.get(parts.code);
  const own = old && !/^Code \d{3}$/.test(old.department) ? old.department : ''; // typed for this student, for example after a transfer
  if (listed && preferCode) v.department = own || listed.name;
  else if (listed && !v.department) v.department = listed.name;
  if (!v.department) v.department = (old && old.department) || (parts ? `Code ${parts.code}` : NOT_RECORDED);
  v.level = readLevel(v.level, v.degree) || (old && old.level) || (listed && listed.level) || '';
  if (!v.batch && parts && !(old && old.batch.length > 4)) v.batch = parts.year;
  if (v.batch) {
    v.batch = readBatch(v.batch, v.level, v.degree || (old && old.degree));
    if (!v.batch) return { error: 'Batch must look like 2022-2026, 2022 or 22.' };
    if (!v.level && v.batch.length > 4) v.level = Number(v.batch.slice(5)) - startYear(v.batch) <= 2 ? 'PG' : 'UG';
  }
  v.community = COMMUNITIES.find(c => c.toLowerCase() === squash(v.community)) || v.community;
  if (/^y(es)?$/i.test(v.first_graduate)) v.first_graduate = 'Yes';
  else if (/^no?$/i.test(v.first_graduate)) v.first_graduate = 'No';
  return { value: v };
}

// Returns { value } or { error }. The semester is 0 for a claim that covers the whole year.
function cleanClaim(input, batch) {
  const { value: v, error } = readFields(CLAIM_FIELDS, input);
  if (error) return { error };

  if (!v.status) v.status = NOT_RECORDED;
  const status = STATUSES.find(s => plain(s) === plain(v.status));
  if (!status) return { error: `Status "${v.status}" is not one of ${STATUSES.slice(0, 4).join(', ')}.` };
  v.status = status;

  const joined = startYear(batch);
  if (v.academic_year) {
    const m = v.academic_year.match(/^(\d{4})\s*[-–/]\s*(\d{4}|\d{2})$/);
    const n = smallNumber(v.academic_year);
    if (m && Number(m[2]) % 100 === (Number(m[1]) + 1) % 100) v.academic_year = academicYear(Number(m[1]));
    else if (!m && n >= 1 && n <= 5) {
      if (!joined) return { error: 'Add the batch, or write the academic year like 2024-25.' };
      v.academic_year = academicYear(joined + n - 1);
    } else return { error: 'Academic year must look like 2024-25.' };
  }

  const s = plain(v.semester);
  if (!s || s === '0' || /^(whole|full|annual)/.test(s)) v.semester = 0;
  else if (/^(odd|even)/.test(s)) {
    const year = joined && v.academic_year ? startYear(v.academic_year) - joined + 1 : 0;
    if (year < 1) return { error: 'Odd or even semester needs a batch and an academic year.' };
    v.semester = 2 * year - (s.startsWith('odd') ? 1 : 0);
  } else v.semester = smallNumber(s) || 99;
  if (v.semester > 10) return { error: 'Semester must be a number from 1 to 10.' };
  if (!v.academic_year && v.semester && joined) v.academic_year = academicYear(joined + Math.ceil(v.semester / 2) - 1);
  return { value: v };
}

module.exports = {
  STUDENT_FIELDS, CLAIM_FIELDS, STATUSES, COMMUNITIES, NOT_RECORDED,
  cleanStudent, cleanClaim, readBatch, readLevel, readReg, plain, text,
};
