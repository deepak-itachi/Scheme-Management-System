'use strict';
// Reads config.json.
const fs = require('node:fs');
const path = require('node:path');

// The folder that holds config.json and the data. The installed Windows program sets its own.
const ROOT = process.env.SCHEME_RECORDS_HOME || path.join(__dirname, '..');
const DEFAULTS = {
  host: '127.0.0.1', port: 8080, dataFolder: 'data', secondBackupFolder: '', backupsToKeep: 30,
  onlyTenDigitRegisterNumbers: true, signOutAfterMinutes: 30, behindHttpsProxy: false, httpsCertificateFile: '', httpsKeyFile: '', allowNetworkWithoutHttps: false,
};

function loadConfig() {
  let own = {};
  const file = path.join(ROOT, 'config.json');
  if (fs.existsSync(file)) {
    try {
      own = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, ''));
    } catch (e) {
      throw new Error(`config.json could not be read: ${e.message}. In folder names use / or \\\\ and not a single \\.`);
    }
  }
  const c = { ...DEFAULTS, ...own };
  c.dataFolder = path.resolve(ROOT, c.dataFolder);
  if (c.secondBackupFolder) c.secondBackupFolder = path.resolve(ROOT, c.secondBackupFolder);
  for (const k of ['httpsCertificateFile', 'httpsKeyFile']) if (c[k]) c[k] = path.resolve(ROOT, c[k]);
  c.https = !!(c.httpsCertificateFile && c.httpsKeyFile);
  c.local = ['127.0.0.1', 'localhost', '::1'].includes(c.host);
  if (!c.local && !c.https && !c.allowNetworkWithoutHttps) {
    throw new Error('Other computers can only connect over HTTPS. Set httpsCertificateFile and httpsKeyFile in config.json (see DEPLOYMENT.md).');
  }
  return c;
}

module.exports = { loadConfig, ROOT };
