# Shalom Tabernacle — Android APK Build & Release Guide

This project uses **Capacitor 8** + **GitHub Actions** to build an installable Android APK without affecting the live website.

## 1. Change App Name or Package ID (Optional)

Default values already configured:
- **App Name**: `Shalom Tabernacle`
- **Package ID**: `org.shalomtabernacle.app`

To change them:
1. Update `appName` and `appId` in `capacitor.config.json`.
2. Update `app_name`, `title_activity_main`, `package_name`, and `custom_url_scheme` in `android/app/src/main/res/values/strings.xml`.
3. Update `namespace` and `applicationId` in `android/app/build.gradle`.
4. Run `npm run apk:sync`.

## 2. Push Changes to GitHub

From your project folder in terminal:

```bash
git add .
git commit -m "Add Capacitor Android APK setup and GitHub Actions workflow"
git push origin main
```

*(If your default branch is `master`, use `git push origin master`.)*

## 3. Download the APK from GitHub Actions

1. Open your repository on GitHub.
2. Click the **Actions** tab at the top.
3. Click **Build Android APK** on the left sidebar.
4. Open the latest completed run (green checkmark).
5. Scroll to the bottom **Artifacts** section.
6. Click **ShalomTabernacle-Android-APK-debug-installable** (or `release-signed`) to download the `.zip`.
7. Unzip it to get your `.apk` file.
8. Copy the `.apk` to your Android phone, tap it, allow **Install unknown apps** if prompted, and install.

You can also trigger a manual build anytime from **Actions → Build Android APK → Run workflow**.

## 4. Publish via GitHub Releases (Automatic)

Push a version tag starting with `v`:

```bash
git tag v1.0.0
git push origin v1.0.0
```

GitHub Actions automatically builds the APK and creates a **Release** under **Releases** on the right side of your repo page with the `.apk` ready for direct download.

## 5. Optional: Signed Release APK (Recommended for Updates & Play Store)

Without signing secrets, the workflow builds an installable **debug APK** so your first build always succeeds. To build a **signed release APK**:

1. Generate a keystore locally (once):
   ```bash
   keytool -genkey -v -keystore shalom-release.keystore -alias shalomkey -keyalg RSA -keysize 2048 -validity 10000
   ```
   *(Never commit `shalom-release.keystore` to GitHub — `.gitignore` already blocks `*.keystore` and `*.jks`.)*
2. Convert the keystore to Base64:
   - macOS / Linux: `base64 -w 0 shalom-release.keystore` (macOS: `base64 -i shalom-release.keystore | tr -d '\n'`)
   - Windows PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("shalom-release.keystore"))`
3. Add these 4 **Repository Secrets** in GitHub (**Settings → Secrets and variables → Actions → New repository secret**):
   - `ANDROID_KEYSTORE_BASE64` — the Base64 string
   - `ANDROID_KEYSTORE_PASSWORD` — keystore password
   - `ANDROID_KEY_ALIAS` — e.g. `shalomkey`
   - `ANDROID_KEY_PASSWORD` — key password
4. Push a commit or tag — GitHub Actions automatically builds a signed release APK.

## 6. Website Deployment

Your original website files (`index.html`, `app.js`, `admin.html`, `admin.js`, `server.js`, `manifest.json`, `service-worker.js`) are preserved and continue working with:

```bash
npm run dev
npm start
```
