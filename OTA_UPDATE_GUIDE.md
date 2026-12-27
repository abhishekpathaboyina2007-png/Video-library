# Shalom Tabernacle — Free Self-Hosted OTA Updates Guide

Uses **`@capawesome/capacitor-live-update` v8.10.0** (MIT license, Capacitor 8, **no Capawesome Cloud**, **no paid APIs**) with **GitHub Releases** as the free HTTPS bundle host.

> **Public vs. Private repo note:** GitHub Releases direct downloads work unauthenticated on **public** repositories. Do **not** embed a GitHub personal access token inside the APK for a private repository.

---

## 1. Initial One-Time APK Rebuild (Required Once)

Because `@capawesome/capacitor-live-update` is a native Android plugin, install a fresh APK built after adding it:

```bash
git add .
git commit -m "Add free self-hosted silent OTA updates with LiveUpdate"
git push origin main
```

Wait for **Build Shalom Tabernacle APK** to complete in GitHub Actions (since `package.json` and `capacitor.config.json` changed, GitHub Actions builds both the APK and the first OTA bundle). Install that new APK on your Android devices.

For future **web-only** changes (`index.html`, `app.js`, CSS, images, etc.), GitHub Actions skips Gradle and publishes only the lightweight OTA bundle in ~20 seconds!

---

## 2. How Automatic Updates Work

**Publish → Detect → Download silently → Verify SHA-256 → Prepare → Activate on next launch**

1. Push a web change to `main` (or `master`).
2. GitHub Actions builds `ota-b<run>-<sha>.zip` (flat ZIP with `index.html` at root) and calculates its **SHA-256** checksum.
3. It publishes:
   - An **immutable release** `ota-b<run>-<sha>` containing the `.zip` and `ota-manifest.json`.
   - Updates the rolling prerelease **`ota-latest`** with the newest `ota-manifest.json` (marked `prerelease: true`, `latest: false` so your APK `releases/latest` checker is never confused!).
4. Installed Android apps check silently:
   - ~3.5 seconds after launch
   - When returning to foreground (throttled to once every 15 minutes)
   - Every 30 minutes while open
5. If compatible (`minNativeVersionCode` satisfied) and not already installed/blocked, the plugin downloads the ZIP in the background, verifies SHA-256 natively, extracts atomically, and calls `setNextBundle()`.
6. Playback and navigation are **never interrupted**. The next time the user closes and reopens the app, the new version launches automatically.
7. On startup, the app calls `LiveUpdate.ready()` immediately. If a broken bundle ever fails to call `ready()` within `readyTimeout` (10 seconds), Android automatically rolls back to the built-in APK bundle and blocks the broken bundle (`autoBlockRolledBackBundles: true`).

---

## 3. Native vs. Web Version Separation

- **OTA Web Bundle Version:** auto-generated (`ota-b<run>-<sha>`) — never alters Android APK version.
- **Native APK Version:** managed in `android/app/build.gradle` / `v*` Git tags.
- **Native Compatibility Gate (`ota-config.json`):**
  ```json
  {
    "nativeVersion": "1.0",
    "minNativeVersionCode": 1,
    "maxNativeVersionCode": null,
    "channel": "production"
  }
  ```
  When you add a new native Capacitor plugin or Android permission, bump `minNativeVersionCode` to the new APK's `versionCode` (GitHub run number) and push a `v*` tag so older APKs stay safe and don't load incompatible JS.

---

## 4. Service Worker Compatibility

- **Web / PWA browsers:** `service-worker.js` stays enabled with network-first caching (`shalom-tabernacle-v40`).
- **Capacitor Android WebView:** `index.html` detects native Capacitor, skips registering `service-worker.js`, unregisters any stale SW, and clears `shalom-tabernacle-*` caches while leaving `localStorage` and `IndexedDB` completely intact. This guarantees Live Update bundles are never shadowed by stale SW cache.

---

## 5. Secrets & Optional RSA Signing

- **No extra secrets are required** for SHA-256 verified OTA on a public GitHub repo (uses the built-in `GITHUB_TOKEN`).
- **Optional extra hardening (RSA-256 signature):**
  1. Generate an RSA key pair locally (`openssl genrsa -out ota-private.pem 2048` and `openssl rsa -in ota-private.pem -pubout -out ota-public.pem`).
  2. Add `publicKey` (single-line PEM) under `plugins.LiveUpdate` in `capacitor.config.json` and rebuild the APK.
  3. Store the private key in GitHub secret **`OTA_PRIVATE_KEY_PEM`** — `scripts/build-ota-bundle.mjs` signs every ZIP automatically.

---

## 6. Testing on Two Android Devices

1. Install the initial OTA-enabled APK on **Device A** and **Device B**.
2. Open **Settings → App Updates** on both and confirm **Web Bundle (OTA)** shows the active ID.
3. Make a small visible web edit (e.g., tweak a heading or subtitle in `index.html`), commit, and push to `main`.
4. Confirm GitHub Actions runs **Build & Publish OTA Web Bundle** (and **skips** `Build Shalom Tabernacle APK`).
5. On **Device A**, leave the app open or reopen it and wait ~15–30 seconds (or tap **Settings → App Updates → Check for Updates**). Confirm **Web Bundle (OTA)** shows `Ready for next launch: ota-b...`.
6. Play a video or MP3 audio message while it downloads — confirm playback is never interrupted.
7. Fully close (swipe away) and reopen the app on **Device A** — confirm the new web change is active and Favorites/History/Theme/Resume progress are all intact.
8. Repeat on **Device B** without tapping any button — confirm it silently picks up the same update after foregrounding/reopening.

---

## 7. Rollback & Troubleshooting

- **Instant Rollback:** Open the GitHub Release **`ota-latest`**, replace `ota-manifest.json` with the `ota-manifest.json` asset from a previous known-good `ota-b...` release. Phones pick it up automatically.
- **Automatic Rollback:** If a bad bundle fails to boot within 10 seconds, `LiveUpdate` rolls back to the built-in APK bundle and blocks the bad `bundleId`.
- **Stuck on old version?** Check:
  1. Repository is **public** (private repos block unauthenticated downloads).
  2. `ota-latest` release exists and contains `ota-manifest.json`.
  3. `ota-manifest.json`'s `url` returns HTTP 200 and its `checksum` matches the ZIP's SHA-256.
  4. Installed APK `build` number is `>= minNativeVersionCode` in `ota-manifest.json`.
  5. Device is running an APK built **after** `@capawesome/capacitor-live-update` was added.
