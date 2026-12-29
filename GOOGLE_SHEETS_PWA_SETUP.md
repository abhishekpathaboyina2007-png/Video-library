# Shalom Tabernacle — Google Sheets Auth & PWA Setup Guide

Shalom Tabernacle runs as a **Chrome-installable Progressive Web App (PWA)** backed by a **private Google Spreadsheet** accessed exclusively from the Node.js / Express 5 backend via a **Google Cloud Service Account**.

No paid databases (PostgreSQL/MySQL/Firebase/Supabase) or Google Workspace end-user OAuth popups are required, and members never need an Android APK to install or use the application.

---

## 1. Create the Private Google Spreadsheet

1. Create a new Google Spreadsheet in Google Drive (keep sharing **Restricted** — never make it public).
2. Copy the **Spreadsheet ID** from the browser URL:
   `https://docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit`
3. You do **not** need to create the tabs manually; the backend can automatically initialize the 3 required tabs and headers:
   - `Families` (`Family_ID`, `Family_Name`, `Password_Hash`, `Status`, `Role`, `Session_Version`, `Created_At`, `Updated_At`, `Last_Login_At`, `Mobile`, `Email`, `Family_Info`, `Blocked_Reason`, `Password_Updated_At`, `Must_Set_Password`)
   - `Login_Audit` (`Event_ID`, `Family_ID`, `Event_Type`, `Timestamp`, `Device_Type`, `Result`, `Reason`)
   - `App_Settings` (`Setting_Key`, `Setting_Value`, `Updated_At`)

> Security Note: Store only `scrypt$<salt>$<hash>` strings in `Password_Hash`. Never store plaintext passwords in the spreadsheet.

---

## 2. Create a Google Cloud Service Account & Key

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create/select a project.
2. Go to **APIs & Services -> Library**, search for **Google Sheets API**, and click **Enable**.
3. Go to **IAM & Admin -> Service Accounts -> Create Service Account** (e.g., `shalom-sheets-auth`).
4. Open the created Service Account -> **Keys -> Add Key -> Create new key -> JSON** and download the `.json` key file.
5. Share your private Google Spreadsheet with the Service Account email address (`...@...iam.gserviceaccount.com`) as **Editor** (uncheck "Notify people").

---

## 3. Configure Backend Environment Variables

Add these values to your production host environment (or local `.env` — never commit `.env` or `.secrets/` to Git):

```env
GOOGLE_SHEETS_SPREADSHEET_ID=your_spreadsheet_id_here
GOOGLE_SERVICE_ACCOUNT_EMAIL=your-service-account@project.iam.gserviceaccount.com
GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"

# Optional alternative on hosts with persistent disk:
# GOOGLE_SERVICE_ACCOUNT_JSON_PATH=/app/.secrets/google-service-account.json

APP_URL=https://your-production-domain.org
ALLOWED_ORIGINS=https://your-production-domain.org
SHEETS_CACHE_TTL_MS=30000
SHEETS_REVOCATION_RECHECK_MS=10000
```

- If you store a JSON key file locally or on a mounted secret volume, place it inside `.secrets/` (which is `.gitignore`d and blocked from HTTP/Service Worker access).
- Set `ALLOWED_ORIGINS` (comma-separated HTTPS origins) if hosting the static frontend and backend API on separate domains. For standard single-domain PWA hosting, `APP_URL` alone is sufficient.

---

## 4. Initialize Sheets Tabs & Bootstrap Admin

1. Test connectivity and auto-create tabs/headers:
   ```bash
   node scripts/check-google-sheets.mjs --init
   ```
   Confirm `"success": true` and `"allRequiredTabsPresent": true`.
2. Start the server (`npm start`) and open the web app in Chrome.
   - If no `SUPER_ADMIN` exists yet in the `Families` tab, the app prompts you once to create the **Super Admin** account (stored securely in `Families` with role `SUPER_ADMIN` and scrypt password hash).

---

## 5. Seed the 13 Family Accounts (`FAM-001` .. `FAM-013`) Safely

Prepare a temporary CSV or JSON file containing the family credentials (`Family_ID` / `Member ID`, `Family_Name`, `Password`), dry-run first, then migrate and immediately wipe the temporary file:

```bash
# 1. Preview without writing
node scripts/migrate-13-families.mjs --file /tmp/families.csv --dry-run

# 2. Insert missing accounts idempotently and securely wipe /tmp/families.csv
node scripts/migrate-13-families.mjs --file /tmp/families.csv --delete-source
```

- Existing accounts with a valid `Password_Hash` are preserved automatically (pass `--overwrite` only if you intentionally want to rotate passwords for existing rows).
- Alternatively, Super Admins can log in and use **Admin Dashboard -> Members -> Bulk Import Excel / CSV** (`.xlsx`, `.xls`, `.csv`) with preview before committing to Google Sheets, or inspect the **Google Sheets Family Auth** card in Admin Dashboard to verify connection status, check the 13 families, sync cache, or inspect `Login_Audit`.

---

## 6. Verify Production Login & Refresh Cookie Rotation

Before distributing the web link, verify all family logins, cookie refresh rotation, and invalid-credential / blocked-account enforcement against your live HTTPS URL:

```bash
node scripts/verify-accounts.mjs \
  --file /tmp/families.csv \
  --url https://your-production-domain.org \
  --delete-source
```

Check that the JSON report shows:
- `"passedCount": 13`, `"failedCount": 0`
- `"refreshRotationVerified": true`
- `"invalidCredentialsCheck": { "rejected": true, "status": 401 }`

---

## 7. Installing the Shalom Tabernacle PWA in Chrome

- **Android (Chrome)**: Open the production HTTPS URL -> tap **Install App** in the Shalom Tabernacle header (or Chrome menu -> **Install app / Add to Home screen**).
- **Windows / macOS / Linux (Chrome or Edge)**: Open the production HTTPS URL -> click **Install App** in the header or the install icon in the browser address bar.

---

## 8. Troubleshooting Authentication Errors

| HTTP Status | Code | Meaning & Action |
|---|---|---|
| `503` | `AUTH_SERVICE_UNAVAILABLE` | Google Sheets could not be reached or credentials/spreadsheet sharing are misconfigured. Check `node scripts/check-google-sheets.mjs` and verify the Service Account has **Editor** access to the Spreadsheet ID. **Never treated as invalid password.** |
| `401` | `INVALID_CREDENTIALS` | Wrong Family ID/mobile or password. |
| `403` | `ACCOUNT_BLOCKED` | Account `Status` in Google Sheets `Families` is `BLOCKED` or `SUSPENDED`. |
| `401` | `SESSION_REVOKED` | Admin incremented `Session_Version` or revoked active sessions; user must sign in again. |
