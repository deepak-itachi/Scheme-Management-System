'use strict';
// The installed Windows program: runs the same server inside itself and shows it in its own window.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { app, BrowserWindow, Menu, dialog, shell } = require('electron');

// Records stay outside the program's folder, so updating or removing the program never touches them.
const HOME = process.env.SCHEME_RECORDS_HOME || path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'SchemeRecords');
process.env.SCHEME_RECORDS_HOME = HOME;
const SETTINGS = { port: 48620, dataFolder: 'data', secondBackupFolder: '', backupsToKeep: 30, onlyTenDigitRegisterNumbers: true, signOutAfterMinutes: 30 };

let win;
let records;

function keepLog() {
  const file = path.join(HOME, 'program.log');
  try { if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, `${file}.old`); } catch { /* no log yet */ }
  const write = (...parts) => { try { fs.appendFileSync(file, `${new Date().toISOString()} ${parts.map(p => p?.stack || String(p)).join(' ')}\n`); } catch { /* the program still works without its log */ } };
  console.log = write;
  console.error = write;
}

const isFree = port => new Promise(resolve => {
  const probe = net.createServer().once('error', () => resolve(false));
  probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
});

async function startServer() {
  const file = path.join(HOME, 'config.json');
  if (!fs.existsSync(file)) fs.writeFileSync(file, `${JSON.stringify(SETTINGS, null, 2)}\n`);
  const { loadConfig } = require('../lib/config');
  const { createApp } = require('../lib/app');
  // This program is for one computer, so it never listens to others.
  const config = { ...loadConfig(), host: '127.0.0.1', https: false, behindHttpsProxy: false };
  records = createApp(config);
  const port = await isFree(config.port) ? config.port : 0; // 0 = any free port
  await new Promise((resolve, reject) => {
    records.server.once('error', reject);
    records.server.listen(port, config.host, resolve);
  });
  records.startBackups();
  return `http://127.0.0.1:${records.server.address().port}`;
}

function openWindow(address) {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 420, minHeight: 500, show: false, autoHideMenuBar: true, webPreferences: { spellcheck: false },
    title: 'Scheme Records', icon: path.join(__dirname, 'icon.png'),
  });
  const pages = win.webContents;
  pages.session.setPermissionRequestHandler((_, __, answer) => answer(false));
  pages.setWindowOpenHandler(() => ({ action: 'deny' }));
  pages.on('will-navigate', (e, to) => { if (new URL(to).origin !== address) e.preventDefault(); });
  pages.on('context-menu', (_, at) => {
    const items = [];
    if (at.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    else if (at.selectionText) items.push({ role: 'copy' });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.loadURL(address);
}

Menu.setApplicationMenu(Menu.buildFromTemplate([
  { label: 'File', submenu: [{ label: 'Open data folder', click: () => shell.openPath(HOME) }, { type: 'separator' }, { role: 'quit', label: 'Exit' }] },
  { role: 'editMenu' },
  { label: 'View', submenu: [{ role: 'reload' }, { type: 'separator' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
  { label: 'Help', submenu: [{ label: 'About Scheme Records', click: () => dialog.showMessageBox(win, { title: 'Scheme Records', message: `Scheme Records ${app.getVersion()}`, detail: `Records are kept on this computer in:\n${HOME}` }) }] },
]));

fs.mkdirSync(HOME, { recursive: true });
app.setPath('userData', path.join(HOME, 'window'));

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { if (records) records.close(); records = null; });
  app.whenReady().then(async () => {
    keepLog();
    openWindow(await startServer());
  }).catch(e => {
    console.error(e);
    dialog.showErrorBox('Scheme Records could not start', e.message);
    app.exit(1);
  });
}
