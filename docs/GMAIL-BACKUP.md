# E-Office encrypted Gmail backup

The Windows backup command sends one encrypted snapshot to the same verified
Gmail address configured as the E-Office caseworker username. It requires
an interactive Google sign-in each time and keeps no refresh token. It is a
desktop command, with no automated mail schedule.

## Setup

1. Install the repository's Node dependencies with `npm install` using Node
   22 or newer.
2. Set `BEO_CASEWORKER_USERNAME` to the exact Gmail address used by the
   caseworker account. Server-side account provisioning is covered in PR #11.
3. In an authorized Google Cloud project, enable the Gmail API, configure
   OAuth consent, and create an OAuth client of type **Desktop app**. For an
   app in testing, add the caseworker address as an authorized test user.
   Keep the downloaded OAuth JSON out of source control.
4. Close E-Office and run the local backup helper to create a snapshot.
   Provide `BEO_BACKUP_PASSPHRASE` to the current terminal session through
   a secure local prompt. Keep this unique passphrase in a password manager
   and clear the environment variable after use.

## Send and recover

With a completed snapshot, run:

```powershell
node desktop/gmail-backup.cjs send "D:\OfficeBackups\office-snapshot" "C:\Private\oauth-desktop.json"
```

Open the Google sign-in link printed by the command. Use the same Gmail
address as the configured caseworker username. A mismatch stops delivery.
Backups above the 18 MiB encrypted attachment limit stay in local storage.

To recover, download the attachment and provide the original passphrase:

```powershell
node desktop/gmail-backup.cjs recover "C:\Downloads\OfficeData.beobackup" "D:\OfficeBackups\recovered"
node desktop/backup.cjs verify "D:\OfficeBackups\recovered"
```

The recovery destination must be a new directory. The verified snapshot can
then be passed to `desktop/backup.cjs restore` while the app is closed. Start
with a synthetic record when validating Google consent and delivery. Real
office snapshots belong only in an account approved to hold the records.
