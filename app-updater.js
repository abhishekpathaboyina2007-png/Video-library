/* ==========================================================
   SHALOM TABERNACLE — IN-APP ANDROID APK UPDATE MANAGER
   Preserves existing UI/theme, authentication, Keystore tokens,
   and app data.

   Features:
   - Reads real installed packageName, versionName, versionCode,
     and signing cert SHA-256 via native AppUpdater Capacitor plugin.
   - Checks GET /api/app-update/manifest on:
       1. App startup
       2. Successful login
       3. App resume after CHECK_INTERVAL_MS (6 hours)
       4. Admin publish / manual "Check for Updates"
     Never spams on every screen navigation.
   - Shows themed optional or mandatory update modal.
   - Enforces HTTPS + official configured backend origin only.
   - Verifies SHA-256 checksum, package name, and signing cert
     natively before launching Android's PackageInstaller UI.
   - Handles download progress, permission prompt, cancel, and
     graceful offline failures.
   ========================================================== */

(function () {
  "use strict";

  const EXPECTED_PACKAGE = "org.shalomtabernacle.app";
  const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
  const LAST_CHECK_KEY = "shalom_apk_last_check_ts";

  const state = {
    initialized: false,
    checking: false,
    downloading: false,
    downloadedLocalPath: "",
    awaitingInstallPermission: false,
    appInfo: {
      isNative: false,
      packageName: EXPECTED_PACKAGE,
      versionName: "1.0",
      versionCode: 1,
      certSha256: "",
      canRequestPackageInstalls: true
    },
    manifest: null,
    dismissedVersionCode: 0,
    isMandatoryActive: false,
    progressUnsub: null
  };

  function isNativeAndroid() {
    try {
      return Boolean(
        window.Capacitor &&
          typeof window.Capacitor.isNativePlatform === "function" &&
          window.Capacitor.isNativePlatform()
      );
    } catch {
      return false;
    }
  }

  function getPlugin() {
    if (!isNativeAndroid()) return null;
    return window.Capacitor?.Plugins?.AppUpdater || null;
  }

  function getConfiguredBackendBase() {
    const raw = typeof window.SHALOM_API_BASE === "string" ? window.SHALOM_API_BASE.trim() : "";
    if (raw && /^https?:\/\//i.test(raw)) {
      return raw.replace(/\/+$/, "");
    }
    return window.location.origin;
  }

  function getApiUrl(relPath) {
    const clean = String(relPath || "").replace(/^\.\//, "");
    const raw = typeof window.SHALOM_API_BASE === "string" ? window.SHALOM_API_BASE.trim() : "";
    if (raw && /^https?:\/\//i.test(raw)) {
      return `${raw.replace(/\/+$/, "")}/${clean}`;
    }
    return `./${clean}`;
  }

  function isTrustedDownloadUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return false;
    try {
      const target = new URL(rawUrl, getConfiguredBackendBase() + "/");
      const allowedBase = new URL(getConfiguredBackendBase() + "/");
      if (target.origin !== allowedBase.origin) return false;
      if (isNativeAndroid() && target.protocol !== "https:") return false;
      if (!target.pathname.includes("/api/app-update/download/")) return false;
      return true;
    } catch {
      return false;
    }
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return "0 MB";
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatDate(iso) {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "";
      return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    } catch {
      return "";
    }
  }

  function setStatus(msg, isError) {
    const el = document.getElementById("apkUpdateStatusBox");
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = msg;
    el.className = isError ? "admin-error-box" : "auth-msg auth-msg-ok";
  }

  function setProgress(show, percent, label) {
    const wrap = document.getElementById("apkUpdateProgressWrap");
    const bar = document.getElementById("apkUpdateProgressBar");
    const txt = document.getElementById("apkUpdateProgressText");
    if (!wrap) return;
    wrap.hidden = !show;
    if (bar) {
      const pct = Math.max(0, Math.min(100, Number(percent) || 0));
      bar.style.width = `${pct}%`;
    }
    if (txt) {
      txt.textContent = label || "";
    }
  }

  function syncSettingsVersionUI() {
    const verEl = document.getElementById("settingsAppVersionValue");
    const statusEl = document.getElementById("settingsAppUpdateStatus");
    if (verEl) {
      verEl.textContent = state.appInfo.isNative
        ? `v${state.appInfo.versionName} (build ${state.appInfo.versionCode})`
        : `Web App (v${state.appInfo.versionName})`;
    }
    if (statusEl && state.manifest) {
      if (!state.appInfo.isNative) {
        statusEl.textContent = state.manifest.has_release
          ? `Latest Android APK: v${state.manifest.latest_version} (build ${state.manifest.latest_version_code})`
          : "Web app updates automatically when refreshed.";
      } else if (state.manifest.has_release && Number(state.manifest.latest_version_code) > state.appInfo.versionCode) {
        statusEl.textContent = `Update available: v${state.manifest.latest_version} (build ${state.manifest.latest_version_code})`;
      } else {
        statusEl.textContent = "You are using the latest version.";
      }
    }
  }

  async function refreshNativeAppInfo() {
    const plugin = getPlugin();
    if (!plugin || typeof plugin.getAppInfo !== "function") {
      state.appInfo.isNative = false;
      syncSettingsVersionUI();
      return state.appInfo;
    }
    try {
      const info = await plugin.getAppInfo();
      state.appInfo = {
        isNative: true,
        packageName: info.packageName || EXPECTED_PACKAGE,
        versionName: info.versionName || "1.0",
        versionCode: Number(info.versionCode) || 1,
        certSha256: info.certSha256 || "",
        canRequestPackageInstalls: Boolean(info.canRequestPackageInstalls)
      };
      // Also verify we match official package
      if (state.appInfo.packageName !== EXPECTED_PACKAGE) {
        console.warn("Unexpected Android package name:", state.appInfo.packageName);
      }
    } catch {}
    syncSettingsVersionUI();
    return state.appInfo;
  }

  function renderModal(manifest, options = {}) {
    const modal = document.getElementById("apkUpdateModal");
    if (!modal || !manifest) return;

    const mandatory = Boolean(options.mandatory);
    state.isMandatoryActive = mandatory;

    const titleEl = document.getElementById("apkUpdateTitle");
    const badgeEl = document.getElementById("apkUpdateBadge");
    const subtitleEl = document.getElementById("apkUpdateSubtitle");
    const currentEl = document.getElementById("apkUpdateCurrentVer");
    const latestEl = document.getElementById("apkUpdateLatestVer");
    const sizeEl = document.getElementById("apkUpdateSize");
    const dateEl = document.getElementById("apkUpdateDate");
    const notesEl = document.getElementById("apkUpdateNotes");
    const checksumEl = document.getElementById("apkUpdateChecksum");
    const laterBtn = document.getElementById("apkUpdateLaterBtn");
    const updateBtn = document.getElementById("apkUpdateNowBtn");
    const cancelBtn = document.getElementById("apkUpdateCancelBtn");
    const permBtn = document.getElementById("apkUpdatePermBtn");

    if (titleEl) {
      titleEl.textContent = mandatory
        ? "Mandatory App Update Required"
        : "New App Update Available";
    }
    if (badgeEl) {
      badgeEl.textContent = mandatory ? "REQUIRED" : "OPTIONAL";
      badgeEl.className = mandatory ? "st-badge st-badge-bad" : "st-badge st-badge-gold";
    }
    if (subtitleEl) {
      subtitleEl.textContent = mandatory
        ? "Your installed version is no longer supported. Please update now to continue watching protected sermons. Your family login and saved data will be preserved."
        : "A newer signed version of Shalom Tabernacle is available. Updating preserves your login, saved preferences, and registered device.";
    }
    if (currentEl) {
      currentEl.textContent = `v${state.appInfo.versionName} (build ${state.appInfo.versionCode})`;
    }
    if (latestEl) {
      latestEl.textContent = manifest.latest_version
        ? `v${manifest.latest_version} (build ${manifest.latest_version_code})`
        : `Build ${manifest.minimum_supported_version_code}+`;
    }
    if (sizeEl) {
      sizeEl.textContent = manifest.file_size ? formatBytes(manifest.file_size) : "—";
    }
    if (dateEl) {
      dateEl.textContent = formatDate(manifest.published_at) || "—";
    }
    if (notesEl) {
      notesEl.textContent = manifest.release_notes || "Performance, security, and reliability improvements.";
    }
    if (checksumEl) {
      checksumEl.textContent = manifest.sha256_checksum
        ? `${manifest.sha256_checksum.slice(0, 16)}…${manifest.sha256_checksum.slice(-8)}`
        : "—";
      checksumEl.title = manifest.sha256_checksum || "";
    }

    if (laterBtn) laterBtn.hidden = mandatory || state.downloading;
    if (cancelBtn) cancelBtn.hidden = !state.downloading;
    if (permBtn) permBtn.hidden = true;
    if (updateBtn) {
      updateBtn.disabled = state.downloading || !manifest.apk_download_url;
      updateBtn.textContent = state.downloadedLocalPath ? "Install Update" : "Update Now";
    }

    if (!state.downloading) {
      setProgress(false, 0, "");
      if (!options.keepStatus) setStatus("", false);
    }

    modal.hidden = false;
    if (mandatory) {
      document.body.classList.add("apk-update-locked");
    } else {
      document.body.classList.remove("apk-update-locked");
    }
  }

  function closeModal() {
    if (state.isMandatoryActive || state.downloading) return;
    const modal = document.getElementById("apkUpdateModal");
    if (modal) modal.hidden = true;
    document.body.classList.remove("apk-update-locked");
  }

  async function ensureProgressListener() {
    const plugin = getPlugin();
    if (!plugin || typeof plugin.addListener !== "function" || state.progressUnsub) return;
    try {
      const handle = await plugin.addListener("downloadProgress", (ev) => {
        const status = String(ev?.status || "");
        const pct = Number(ev?.percent) || 0;
        const done = Number(ev?.downloadedBytes) || 0;
        const total = Number(ev?.totalBytes) || 0;
        const msg = String(ev?.message || "");
        if (status === "downloading") {
          const detail = total > 0
            ? `Downloading ${pct}% (${formatBytes(done)} / ${formatBytes(total)})`
            : `Downloading ${formatBytes(done)}...`;
          setProgress(true, pct, detail);
        } else if (status === "verifying") {
          setProgress(true, 100, msg || "Verifying SHA-256 checksum, package name & signature...");
        } else if (status === "connecting") {
          setProgress(true, 0, msg || "Connecting...");
        } else if (status === "verified") {
          setProgress(true, 100, "Verified. Ready to open Android installer.");
        }
      });
      state.progressUnsub = handle;
    } catch {}
  }

  async function launchInstaller(localPath) {
    const plugin = getPlugin();
    if (!plugin || typeof plugin.installApk !== "function") return;

    const permBtn = document.getElementById("apkUpdatePermBtn");
    const updateBtn = document.getElementById("apkUpdateNowBtn");

    try {
      const res = await plugin.installApk({ localPath });
      if (res && res.needsPermission) {
        state.awaitingInstallPermission = true;
        setStatus(
          "Please allow Shalom Tabernacle to install app updates in Android Settings, then return here and tap Install Update.",
          false
        );
        if (permBtn) permBtn.hidden = false;
        if (updateBtn) {
          updateBtn.disabled = false;
          updateBtn.textContent = "Install Update";
        }
        return;
      }
      if (res && res.started) {
        state.awaitingInstallPermission = false;
        setStatus(
          "Android installer opened. Confirm the update to complete installation. If you cancel, your existing app and login data will remain intact.",
          false
        );
        if (permBtn) permBtn.hidden = true;
        if (updateBtn) {
          updateBtn.disabled = false;
          updateBtn.textContent = "Install Update";
        }
      }
    } catch (err) {
      setStatus(err?.message || "Could not start Android installer. Your existing app and data were not changed.", true);
      if (updateBtn) {
        updateBtn.disabled = false;
        updateBtn.textContent = "Retry Install";
      }
    }
  }

  async function startUpdateFlow() {
    const manifest = state.manifest;
    if (!manifest || !manifest.apk_download_url) {
      setStatus("No downloadable APK release is currently published.", true);
      return;
    }

    if (!isTrustedDownloadUrl(manifest.apk_download_url)) {
      setStatus(
        "Update download blocked: the download link must use HTTPS from the official configured Shalom Tabernacle backend.",
        true
      );
      return;
    }

    // If running in browser (non-native), open direct download link cleanly
    const plugin = getPlugin();
    if (!plugin) {
      setStatus("Downloading signed APK from the official server. Open the downloaded file on your Android phone to update.", false);
      const a = document.createElement("a");
      a.href = manifest.apk_download_url;
      a.rel = "noopener noreferrer";
      a.setAttribute("download", `shalom-tabernacle-v${manifest.latest_version || manifest.latest_version_code}.apk`);
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }

    // Already downloaded & verified in this session? Launch installer directly
    if (state.downloadedLocalPath) {
      await launchInstaller(state.downloadedLocalPath);
      return;
    }

    await ensureProgressListener();
    state.downloading = true;

    const updateBtn = document.getElementById("apkUpdateNowBtn");
    const laterBtn = document.getElementById("apkUpdateLaterBtn");
    const cancelBtn = document.getElementById("apkUpdateCancelBtn");
    if (updateBtn) updateBtn.disabled = true;
    if (laterBtn) laterBtn.hidden = true;
    if (cancelBtn) cancelBtn.hidden = false;
    setStatus("", false);
    setProgress(true, 0, "Preparing secure download...");

    try {
      const safeFile = `shalom-tabernacle-v${String(manifest.latest_version || manifest.latest_version_code).replace(/[^a-zA-Z0-9._-]/g, "_")}.apk`;
      const result = await plugin.downloadAndVerifyApk({
        url: manifest.apk_download_url,
        expectedSha256: manifest.sha256_checksum,
        expectedPackageName: EXPECTED_PACKAGE,
        expectedCertSha256: manifest.signing_cert_sha256 || state.appInfo.certSha256 || "",
        fileName: safeFile
      });

      state.downloading = false;
      if (cancelBtn) cancelBtn.hidden = true;
      if (laterBtn && !state.isMandatoryActive) laterBtn.hidden = false;

      if (result && result.ok && result.localPath) {
        state.downloadedLocalPath = result.localPath;
        await launchInstaller(result.localPath);
      } else {
        setStatus("Update verification did not succeed. Existing app and data were preserved.", true);
        if (updateBtn) {
          updateBtn.disabled = false;
          updateBtn.textContent = "Try Again";
        }
      }
    } catch (err) {
      state.downloading = false;
      if (cancelBtn) cancelBtn.hidden = true;
      if (laterBtn && !state.isMandatoryActive) laterBtn.hidden = false;
      if (updateBtn) {
        updateBtn.disabled = false;
        updateBtn.textContent = "Update Now";
      }
      const msg = String(err?.message || "Update download failed.");
      setProgress(false, 0, "");
      if (msg.toLowerCase().includes("cancel")) {
        setStatus("Download cancelled. Your existing app and data were kept unchanged.", false);
      } else {
        setStatus(msg, true);
      }
    }
  }

  async function cancelActiveDownload() {
    const plugin = getPlugin();
    if (plugin && typeof plugin.cancelDownload === "function") {
      try {
        await plugin.cancelDownload();
      } catch {}
    }
  }

  function recordLastCheckTime() {
    try {
      localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
    } catch {}
  }

  function shouldCheckOnResume() {
    try {
      const last = Number(localStorage.getItem(LAST_CHECK_KEY)) || 0;
      return Date.now() - last >= CHECK_INTERVAL_MS;
    } catch {
      return true;
    }
  }

  async function checkForUpdates(options = {}) {
    const manual = Boolean(options.manual);
    const force = Boolean(options.force);
    if (state.checking) return null;

    // On automatic background resume, respect 6-hour interval
    if (!manual && !force && !shouldCheckOnResume()) {
      return state.manifest;
    }

    state.checking = true;
    try {
      await refreshNativeAppInfo();
      const res = await fetch(getApiUrl("api/app-update/manifest"), {
        method: "GET",
        cache: "no-store",
        headers: {
          "X-Client-Platform": state.appInfo.isNative ? "android" : "web",
          "X-App-Version": String(state.appInfo.versionName || ""),
          "X-App-Version-Code": String(state.appInfo.versionCode || "")
        }
      });
      if (!res.ok) {
        if (manual && typeof window.showToast === "function") {
          window.showToast("Unable to check for updates right now.");
        }
        return null;
      }
      const data = await res.json();
      if (!data || !data.success) return null;

      recordLastCheckTime();
      state.manifest = data;
      syncSettingsVersionUI();

      // Only show native update dialogs inside the Android APK (or on manual click)
      if (!state.appInfo.isNative) {
        if (manual && typeof window.showToast === "function") {
          if (data.has_release) {
            window.showToast(`Latest Android APK: v${data.latest_version} (build ${data.latest_version_code})`);
          } else {
            window.showToast("No Android APK update is published yet.");
          }
        }
        return data;
      }

      const installedCode = Number(state.appInfo.versionCode) || 1;
      const latestCode = Number(data.latest_version_code) || 0;
      const minCode = Math.max(1, Number(data.minimum_supported_version_code) || 1);

      const isBelowMin = installedCode < minCode;
      const isNewerAvailable = Boolean(data.has_release) && latestCode > installedCode;

      if (isBelowMin) {
        renderModal(data, { mandatory: true });
      } else if (isNewerAvailable) {
        if (data.force_update) {
          renderModal(data, { mandatory: true });
        } else if (manual || state.dismissedVersionCode !== latestCode) {
          renderModal(data, { mandatory: false });
        }
      } else {
        // Already up to date: clear cached downloaded APK & dismiss mandatory lock if previously active
        if (state.isMandatoryActive) {
          state.isMandatoryActive = false;
          const modal = document.getElementById("apkUpdateModal");
          if (modal) modal.hidden = true;
          document.body.classList.remove("apk-update-locked");
        }
        const plugin = getPlugin();
        if (plugin && typeof plugin.cleanupCachedUpdates === "function") {
          plugin.cleanupCachedUpdates().catch(() => {});
        }
        if (manual && typeof window.showToast === "function") {
          window.showToast(`You are up to date (v${state.appInfo.versionName}).`);
        }
      }

      return data;
    } catch {
      // Gracefully ignore network errors on automatic background checks
      if (manual && typeof window.showToast === "function") {
        window.showToast("Could not reach update server. Check your internet connection.");
      }
      return null;
    } finally {
      state.checking = false;
    }
  }

  async function handleBackendUpdateRequired(errData) {
    if (!state.appInfo.isNative) return;
    const latest = await checkForUpdates({ force: true });
    if (latest && latest.has_release) {
      renderModal(latest, { mandatory: true });
    } else {
      renderModal(
        {
          has_release: false,
          latest_version: errData?.latestVersion || "",
          latest_version_code: Number(errData?.latestVersionCode) || Number(errData?.minimumSupportedVersionCode) || 0,
          minimum_supported_version_code: Number(errData?.minimumSupportedVersionCode) || 1,
          apk_download_url: "",
          release_notes: errData?.message || "A newer version of Shalom Tabernacle is required to access protected sermons."
        },
        { mandatory: true }
      );
    }
  }

  function bindUI() {
    document.getElementById("apkUpdateNowBtn")?.addEventListener("click", startUpdateFlow);
    document.getElementById("apkUpdateLaterBtn")?.addEventListener("click", () => {
      if (state.manifest && state.manifest.latest_version_code) {
        state.dismissedVersionCode = Number(state.manifest.latest_version_code);
      }
      closeModal();
    });
    document.getElementById("apkUpdateCancelBtn")?.addEventListener("click", cancelActiveDownload);
    document.getElementById("apkUpdatePermBtn")?.addEventListener("click", async () => {
      const plugin = getPlugin();
      if (plugin && typeof plugin.openInstallPermissionSettings === "function") {
        try {
          await plugin.openInstallPermissionSettings();
        } catch {
          setStatus("Open Android Settings → Apps → Shalom Tabernacle → Install unknown apps to allow updates.", true);
        }
      }
    });
    document.getElementById("settingsCheckUpdateBtn")?.addEventListener("click", () => {
      checkForUpdates({ manual: true, force: true });
    });
  }

  async function init() {
    if (state.initialized) return;
    state.initialized = true;
    bindUI();

    await refreshNativeAppInfo();

    // 1. Check on app startup
    checkForUpdates({ force: true });

    // 2. Check after successful login
    if (window.shalomAuth && typeof window.shalomAuth.onAuthenticated === "function") {
      window.shalomAuth.onAuthenticated(() => {
        checkForUpdates({ force: true });
      });
    }

    // 3. Check on app resume (respecting 6-hour interval)
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        if (state.awaitingInstallPermission && state.downloadedLocalPath) {
          refreshNativeAppInfo().then(() => {
            if (state.appInfo.canRequestPackageInstalls) {
              setStatus("Install permission granted. Tap Install Update to finish.", false);
              const permBtn = document.getElementById("apkUpdatePermBtn");
              if (permBtn) permBtn.hidden = true;
            }
          });
        }
        checkForUpdates({ force: false });
      }
    });

    if (window.Capacitor?.Plugins?.App && typeof window.Capacitor.Plugins.App.addListener === "function") {
      try {
        window.Capacitor.Plugins.App.addListener("appStateChange", (st) => {
          if (st && st.isActive) {
            checkForUpdates({ force: false });
          }
        });
      } catch {}
    }
  }

  window.shalomAppUpdater = {
    init,
    checkForUpdates,
    handleBackendUpdateRequired,
    getInstalledVersionInfo: () => ({ ...state.appInfo }),
    isMandatoryBlocked: () => state.isMandatoryActive,
    refreshVersionUI: syncSettingsVersionUI
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
