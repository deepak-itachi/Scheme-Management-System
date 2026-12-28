# Scheme Records

This software is made for the dean's office, to assist the office in handling and maintaining student schemes.

- Find students by register number, department, UG or PG, and batch
- See each student's claims by year of study and semester
- Add, correct and delete students and claims, with a history of who changed what, and undo
- Import Excel files, and download the records as Excel
- Dashboard with totals by scheme, community, academic year, semester and status

It starts with no student data. To install it, read **DEPLOYMENT.md**.

## Register numbers

A register number such as `2025179040` is read as joining year `2025`, department code `179` and roll number `040`.
Department codes are named on the **Departments** page. Until a code has a name, its students show as "Code 179".
The number does not say UG or PG. The program takes that from the "UG or PG" or "Degree" column, or from the department code if you set it there.
Until it is known, the batch shows only the joining year.

## How it is built

| Part | What it is |
| --- | --- |
| `server.js` | Starts the program |
| `lib/rules.js` | Fields, and the rules for register numbers, batches, years, semesters and amounts |
| `lib/records.js` | Searching, changing, importing and totals |
| `lib/db.js` | Database tables and backups |
| `lib/auth.js` | Accounts, passwords and sign-in |
| `lib/app.js` | Web server |
| `public/` | The pages |
| `desktop/` | The installed Windows program: its window, icon and setup file |
| `tools/` | Create an administrator, reset a password, restore a backup |
| `test/` | Automatic tests: `npm test` |
| `data/` | Created on first start: the database and its backups. **This is the student data.** |

The Windows setup file includes everything (built with Electron and electron-builder). Run from its folder, it needs only Node.js 22.13 or newer. It works without internet.
The database is SQLite, a relational database kept in one file. Excel files are read with [ExcelJS](https://github.com/exceljs/exceljs) (MIT licence), included in `public/vendor`. The typeface is Anek Latin by Ek Type (SIL Open Font License), included in `public/fonts`. Nothing is loaded from the internet. `public/logo.png` (the Anna University emblem) and `public/campus.webp` (the campus photo on the sign-in page) can be replaced by files with the same names.
