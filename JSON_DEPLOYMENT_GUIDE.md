# Shalom Tabernacle — Private Church Application Guide
## Zero-Cost Software · Zero Environment Variables · Split JSON Storage · Private Sermon Streaming

This application runs on **Node.js + Express 5** with **protected split JSON files** (zero PostgreSQL, MySQL, MongoDB, SQLite, Supabase, Firebase Firestore, or external database server required, and **no environment variables required for normal startup**).

---

## 1. Honest Self-Hosting Note

Using free and open-source software eliminates database and authentication licensing fees, **but does not automatically provide free hosting, electricity, internet bandwidth, a domain name, or 24/7 uptime**. Deploy on an administrator-controlled computer or server running Node.js behind HTTPS (for example Caddy, see `Caddyfile.example`).

---

## 2. Exact Startup Command (No Environment Variables Required)

```bash
npm start
```
(Equivalent to `node server.js`.)

On **first startup**, `server-config.js` automatically generates a cryptographically secure `sessionSecret` and writes `.data/app-config.json` (mode `0600`, dir `0700`).
- **Normal restarts and updates reuse the exact same secret** — active logins stay signed in!
- **Never regenerates automatically** if `app-config.json` already exists.
- If `app-config.json` or any live data JSON file is corrupted, the server **fails safely** with clear recovery instructions instead of overwriting your data.

---

## 3. Protected JSON Storage Layout (`.data/`, mode `0700`/`0600`)

| File | Contents |
| --- | --- |
| `app-config.json` | Persistent `sessionSecret`, `maxDevicesPerFamily` (default `3`), backup retention, port/host |
| `families.json` | Authorized family & admin accounts, `scrypt` password hashes + unique salts, roles, verification status, notifications |
| `devices.json` | Registered phones/browsers per family, device trust, and revocation timestamps |
| `sessions.json` | Active sessions and rotated refresh-token hash history (reuse detection) |
| `login-history.json` | Successful and failed login audit entries (never passwords or hashes) |
| `security-events.json` | High-severity alerts (refresh reuse, device revocations, device-limit hits) |
| `audit-logs.json` | Administrative actions (blocks, resets, imports, sermon publishes, policy updates) |
| `sermons.json` | Private sermon metadata (auto-migrated from `private-sermons.json` if present) |
| `protected-videos/` | Private uploaded video/audio files stored outside public static directories |
| `backups/` | Timestamped snapshot folders (`snapshot-.../`) with `manifest.json` SHA-256 checksums |

All writes use an advisory cross-process lock (`church-auth.lock`) plus atomic temporary-file write & rename. All internal files and `/server-config.js`, `/auth-store.js`, `/server.js`, `/scripts/`, `/.data/`, `/protected-videos/`, `/backups/` return `404` from Express static guards.

---

## 4. Preloaded Family Accounts (13 Authorized Families)

All 13 initial family accounts (`FAM-001` through `FAM-013`) were seeded using the idempotent CLI script `scripts/seed-families.mjs`:
- Exact Member IDs and initial passwords were hashed immediately with `crypto.scryptSync` and unique 16-byte random salts.
- **Zero plaintext passwords** are stored in code, JSON files, logs, API responses, reports, or the Android APK.
- The temporary credential file was securely zeroed and deleted immediately after seeding.
- Existing accounts (`ST-2026-0001` through `ST-2026-0004`) were preserved untouched; a pre-upgrade safety backup was saved in `.data/backups/pre-private-church-upgrade-20261228T165105Z/`.

To seed additional batches from a private local JSON or CSV file:
```bash
node scripts/seed-families.mjs --file /path/to/private-batch.json --delete-source
```
*(No public HTTP endpoint exists for seeding or public registration.)*

---

## 5. Admin Panel Features

- **Members & Verification**: Search by Family Name or Member ID, activate/deactivate, approve/reject, block/unblock (immediately revokes active JWTs, refresh tokens, and video streams), reset passwords, add new families, Excel `.xlsx`/`.xls` preview & import (with explicit overwrite confirmation), export roster without passwords.
- **Registered Family Devices & Active Sessions**: Default **3 active devices per family** (Super Admin can change `1–20` persistently in `app-config.json`). View device OS/label/timestamps, revoke an individual device (terminates its sessions immediately), or terminate individual sessions.
- **Protected Sermon Uploads**: Upload video/audio files (`<= 250 MB`) to `protected-videos/`, edit title/category/preacher/description, publish/unpublish, delete (cleans up unreferenced file). Every playback request validates authentication, active/non-blocked status, published status, and supports HTTP `Range` (`206 Partial Content`) seeking.
- **JSON Storage Backups & Restore** (Super Admin): Create manual snapshots, view SHA-256 checksums, **Download** verified backup bundles, and **Restore** with integrity verification (always takes a safety snapshot first and never deletes the only valid backup).
- **Optional Google Sheets Sync**: Completely optional — the local JSON backend operates fully without Google Sheets connected.

---

## 6. CLI Backups & Rollback Instructions

### Create / Restore via CLI
```bash
chmod +x scripts/backup-json.sh scripts/restore-json.sh
./scripts/backup-json.sh
./scripts/restore-json.sh backups/shalom-json-YYYYMMDDTHHMMSSZ.tar.gz
```

### Rollback to Pre-Upgrade Backup
1. Stop the server.
2. Restore files from `.data/backups/pre-private-church-upgrade-20261228T165105Z/` (or use the in-app **Backups & Restore** panel).
3. Restart with `npm start`.

---

## 7. Android APK Build & Update Compatibility

Package name (`org.shalomtabernacle.app`), Capacitor 8 setup, icon, and `SecureStoragePlugin.java` (Android Keystore AES-256-GCM) are preserved untouched.

1. Set your permanent HTTPS backend URL in **one** file (`app-config.js`):
   ```js
   window.SHALOM_API_BASE = "https://your-church-domain.org/";
   ```
   *(No secrets or family credentials belong in `app-config.js`.)*
2. Sync the web assets into the Android project:
   ```bash
   npm run apk:sync
   ```
3. Open `android/` in Android Studio and build your signed release APK using your **existing signing keystore** so updates preserve Keystore-encrypted refresh tokens automatically.

---

## 8. Automatic Android APK Update System

- **Package preserved**: `org.shalomtabernacle.app` with existing signing keystore compatibility (`SecureStoragePlugin.java` keeps Keystore-encrypted tokens intact across updates).
- **No APK needed for content/account changes**: New sermons, family accounts, blocking/unblocking, and security settings apply live from the backend. Only upload a new APK when Android code or bundled assets change.
- **Endpoints**:
  - `GET /api/app-update/manifest` — public read-only manifest (`latest_version`, `latest_version_code`, `minimum_supported_version_code`, `apk_download_url`, `release_notes`, `file_size`, `sha256_checksum`, `signing_cert_sha256`, `published_at`, `force_update`).
  - `GET /api/app-update/download/:releaseId` — downloads published verified APK from `.data/protected-apks/` (never exposed via static file serving).
  - `GET/POST/PUT/DELETE /api/admin/app-updates*` — Super Admin only release upload, verification, publish, rollback, minimum version policy, and cleanup.
- **Publishing a new APK**:
  1. Increment `VERSION_CODE` and `VERSION_NAME` when building your signed release APK with the **same** keystore:
     ```bash
     npm run apk:sync
     VERSION_CODE=2 VERSION_NAME=1.1.0 ./gradlew assembleRelease
     ```
     (Or set them in Android Studio when generating the signed release APK.)
  2. Sign in as Super Admin → **Admin Dashboard → APK Updates**.
  3. Upload the signed `.apk`. The server verifies ZIP integrity, `AndroidManifest.xml` package name (`org.shalomtabernacle.app`), signing block (v2/v3 or v1 fallback), SHA-256 checksum, and matching signing certificate fingerprint before storing or publishing.
  4. On Android devices, `AppUpdaterPlugin.java` downloads over HTTPS only, verifies the SHA-256 checksum, package name, and matching signing certificate natively, requests Install Unknown Apps permission if needed, and hands off to Android's native PackageInstaller confirmation UI (never silent install, never wipes app data).
- **Version gating note**: Protected member/sermon APIs return `426 APP_UPDATE_REQUIRED` when an Android session or header reports a build below `minimum_supported_version_code`. Client-reported version headers are checked together with the server-side session record; full signature continuity is enforced by Android's PackageInstaller.
- **Physical device verification checklist** (must be tested on a real Android phone with your keystore before announcing production rollout):
  1. Current version shows no update dialog.
  2. Optional update dialog with Later button.
  3. Mandatory update blocks protected sermons and shows Update Now only.
  4. Download progress updates smoothly.
  5. Tampered checksum APK is rejected and deleted.
  6. Wrong package name APK is rejected.
  7. Different signing certificate APK is rejected.
  8. Cancelling Android installer preserves existing app and login.
  9. Successful update installs over existing app cleanly.
  10. Family login & Keystore refresh token survive the update.
  11. Offline/unreachable server fails gracefully without crashing.
  12. No repeated update popup appears after updating.
