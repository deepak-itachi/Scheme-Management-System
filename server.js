'use strict';
// Starts the program:  node server.js [--open]
const { spawn } = require('node:child_process');

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`This program needs Node.js 22.13 or newer. This computer has ${process.versions.node}.`);
  process.exit(1);
}
const { loadConfig } = require('./lib/config');
const { createApp } = require('./lib/app');

const has = flag => process.argv.includes(flag);

function openBrowser(address) {
  if (!has('--open')) return;
  const [cmd, ...args] = process.platform === 'win32' ? ['cmd', '/c', 'start', '', address] : process.platform === 'darwin' ? ['open', address] : ['xdg-open', address];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

let app;
try {
  const config = loadConfig();
  const address = `${config.https ? 'https' : 'http'}://${config.local || config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`;
  app = createApp(config);

  app.server.on('error', e => {
    if (e.code === 'EADDRINUSE') {
      console.log(`Scheme Records is already running, or another program uses port ${config.port}. Opening ${address}`);
      openBrowser(address);
      setTimeout(() => process.exit(0), 1500);
    } else { console.error(e.message); process.exit(1); }
  });
  app.server.listen(config.port, config.host, () => {
    app.startBackups();
    console.log(`\nScheme Records is running.\n\n  Open:  ${address}\n  Data:  ${config.dataFolder}\n\nKeep this window open. Press Ctrl+C to stop.\n`);
    openBrowser(address);
  });
  const stop = () => { app.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
} catch (e) {
  console.error(`\nScheme Records could not start: ${e.message}\n`);
  process.exit(1);
}
