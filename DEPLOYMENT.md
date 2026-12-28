# Deployment guide

Choose **A** to install it as a normal Windows program, **B** to run it from its folder with Node.js, or **C** for a server or the university's cloud. Then read "Before real data" and "Backups". They apply to all three.

## A. Install it as a Windows program

Needs 64-bit Windows 10 or 11. Nothing else has to be installed, and it works without internet.

1. Copy `Scheme-Records-Setup-<version>.exe` to the computer and double-click it. The setup file is not digitally signed, so Windows may show "Windows protected your PC": choose *More info*, then *Run anyway*. Only do this for a file that came directly from the person who maintains this program.
2. It installs for the signed-in Windows user, without an administrator password, and opens. Later, open **Scheme Records** from the desktop or the Start menu.
3. Create the first account. It is the administrator.

Each computer, and each Windows user on it, has separate records.

| What | Where or how |
| --- | --- |
| Records, backups and `config.json` | `%LOCALAPPDATA%\SchemeRecords`. In the program: press Alt, then *File*, *Open data folder* |
| Update | Run the newer setup file. The records stay |
| Remove | Windows *Settings*, *Apps*. **The records stay** in the folder above; delete that folder yourself if they must go |
| Forgotten password | Run `Reset password.bat` in `%LOCALAPPDATA%\Programs\scheme-records` |
| Restore a backup, or bring records from another computer | Close the program, run `Restore backup.bat` in the same folder, and drag the backup file into its window. This replaces all accounts and records with those in the backup |

To build the setup file: `npm install`, then `npm run installer`. It appears in `dist`. On Linux, Wine is needed.

## B. Run it from its folder on one Windows computer

1. Install **Node.js LTS** (version 24 or 26) from <https://nodejs.org>, using the Windows Installer.
2. Unzip this folder to a permanent place on the computer's own drive, such as `C:\SchemeRecords`. Do not run it from a USB stick, a network drive, OneDrive or Google Drive, because syncing can damage the database.
3. Double-click **Start Scheme Records.bat**. A black window opens, and then the browser opens <http://localhost:8080>. If Windows shows a warning about the file, choose *More info*, then *Run anyway*.
4. Create the first account. It is the administrator.
5. To start the program whenever this user signs in to Windows, double-click **Start with Windows.bat** once.

Keep the black window open while working. Closing it stops the program, and the saved data stays safe.

Only this computer can open the program with these settings.

## C. A server or the university's cloud

Ask the people who run the cloud for these:

- One small virtual machine (Linux or Windows) with a **permanent disk** and Node.js 24 or 26. Services that wipe their disk on restart will lose the data.
- **One** running copy of the program. The database file cannot be shared by several copies.
- An HTTPS address, with the certificate handled by their proxy or load balancer.
- Access limited to the university network or VPN.

Then:

1. Copy this folder to the machine, for example to `/opt/scheme-records`.
2. In `config.json`, set `"behindHttpsProxy": true` and keep `"host": "127.0.0.1"`.
3. Create the administrator: `node tools/create-admin.js <username> "<full name>"`. Run it as the same user that will run the program.
4. Point the HTTPS proxy to `http://127.0.0.1:8080`. It must pass on the original `Host` header, add the visitor's address to `X-Forwarded-For`, and allow uploads of 60 MB. For nginx:

   ```
   location / {
     proxy_pass http://127.0.0.1:8080;
     proxy_set_header Host $http_host;
     proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
     client_max_body_size 60m;
     proxy_read_timeout 300s;
   }
   ```

5. Run it as a service. On Linux, save this as `/etc/systemd/system/scheme-records.service`, then run `systemctl enable --now scheme-records`:

   ```
   [Unit]
   Description=Scheme Records
   After=network.target

   [Service]
   User=scheme
   WorkingDirectory=/opt/scheme-records
   ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning server.js
   Restart=on-failure
   UMask=0077

   [Install]
   WantedBy=multi-user.target
   ```

If the university offers only a managed database such as PostgreSQL or MySQL, the database part (`lib/db.js` and `lib/records.js`) must be adapted first. The present version does not connect to one.

**Without a proxy**, for example for a few computers in one office: set `"host": "0.0.0.0"`, and set `httpsCertificateFile` and `httpsKeyFile` to certificate files from the university's IT team. Allow the port in the firewall. The program refuses to accept other computers without HTTPS unless `allowNetworkWithoutHttps` is `true`. Leave that off, because passwords and student data could then be read on the network.

## Before real data goes in

- [ ] Management has said who may see and change the records.
- [ ] Each person has their own account. Shared passwords make the history useless. Use *Viewer* for people who only look.
- [ ] The computer has a Windows password and locks itself when unused.
- [ ] The disk is encrypted (BitLocker on Windows). The database file is **not** encrypted by the program.
- [ ] A second backup folder is set, and one backup has been restored as a test.
- [ ] The department codes are entered under **Departments**.
- [ ] A small part of the Excel file was imported first and compared with the original by hand.
- [ ] Old Excel copies with student data are deleted or stored safely.

These records include community and family income, so they are personal data. Ask the university's legal or IT office what India's Digital Personal Data Protection Act and Rules require, including who to tell if data is lost or leaked.

## Backups

- A full copy is made each day the program runs and before every import, in `data/backups` (installed program: `%LOCALAPPDATA%\SchemeRecords\data\backups`). The newest 30 are kept.
- **Set a second folder on another drive.** Without it, a failed disk loses the data and the backups together. In `config.json`, use forward slashes: `"secondBackupFolder": "E:/SchemeBackups"`. Restart the program, open **Account** and choose **Back up now** to check it.
- Backups contain all student data, so protect them like the database.

To restore one with the installed program, see A. Otherwise stop the program, open a command window in this folder and run:

```
node tools/restore-backup.js 2026-01-31_090000_daily.db
```

Use the real file name. The present data is kept beside it, not deleted.

## Looking after it

| Task | How |
| --- | --- |
| Move to another computer | Stop the program, copy the whole folder including `data`, install Node.js there, start it |
| Update the program | Stop it, make a copy of the folder, replace everything **except `data` and `config.json`**, start it |
| Forgotten password | `node tools/reset-password.js <username>` in this folder |
| Someone leaves | **Account**, then *Switch off* |
| Keep it secure | Install Windows updates and new Node.js LTS versions |

## Settings in config.json

Restart the program after a change.

| Setting | Meaning |
| --- | --- |
| `host`, `port` | Where the program listens. `127.0.0.1` means this computer only |
| `dataFolder` | Where the database is kept. Must be a local disk |
| `secondBackupFolder`, `backupsToKeep` | Extra backup place, and how many backups to keep |
| `onlyTenDigitRegisterNumbers` | `true` refuses register numbers that are not year, department code and roll number. Set `false` if older students have another format |
| `signOutAfterMinutes` | Signs out after this long without use |
| `behindHttpsProxy` | `true` only when an HTTPS proxy is in front |
| `httpsCertificateFile`, `httpsKeyFile` | For HTTPS without a proxy |

## If something goes wrong

| Problem | What to do |
| --- | --- |
| The installed program reports an error | Details are in `program.log` in its data folder |
| "Node.js is not installed" | Do step B1, then open the program again |
| "already running, or another program uses port 8080" | If the browser shows another program, change `port` in `config.json`, for example to 8090 |
| "config.json could not be read" | A comma or quote is missing, or a folder name has a single `\`. Use `/` |
| Import says "Excel shortened this register number" | In Excel, format the column as Number with 0 decimals, save, and import again |
| Page says the program is not answering | The black window was closed. Start the program again |
