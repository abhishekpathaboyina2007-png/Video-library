/* ==========================================================
   SHALOM TABERNACLE — UNIFIED AUTH, MEMBERSHIP & SECURITY UI
   Strictly stores access tokens in memory ONLY.
   Refresh tokens live exclusively in HttpOnly cookies.
   Uses safe DOM creation (textContent) for all dynamic data.
   ========================================================== */

(function () {
  "use strict";

  const DEVICE_TOKEN_KEY = "shalomDeviceId";
  const NATIVE_RT_KEY = "shalom_native_rt";
  const CSRF_HEADER_NAME = "X-Requested-With";
  const CSRF_HEADER_VALUE = "ShalomTabernacle";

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

  function getApiUrl(relPath) {
    const clean = String(relPath || "").replace(/^\.\//, "");
    const base = typeof window.SHALOM_API_BASE === "string" ? window.SHALOM_API_BASE.trim() : "";
    if (base && /^https?:\/\//i.test(base)) {
      return `${base.replace(/\/+$/, "")}/${clean}`;
    }
    return `./${clean}`;
  }

  async function secureStoreGet(key) {
    if (!isNativeAndroid()) return null;
    const plugin = window.Capacitor?.Plugins?.SecureStorage;
    if (!plugin || typeof plugin.get !== "function") return null;
    try {
      const res = await plugin.get({ key });
      return typeof res?.value === "string" && res.value.length ? res.value : null;
    } catch {
      return null;
    }
  }

  async function secureStoreSet(key, value) {
    if (!isNativeAndroid() || !value) return;
    const plugin = window.Capacitor?.Plugins?.SecureStorage;
    if (!plugin || typeof plugin.set !== "function") return;
    try {
      await plugin.set({ key, value: String(value) });
    } catch {}
  }

  async function secureStoreRemove(key) {
    if (!isNativeAndroid()) return;
    const plugin = window.Capacitor?.Plugins?.SecureStorage;
    if (!plugin || typeof plugin.remove !== "function") return;
    try {
      await plugin.remove({ key });
    } catch {}
  }

  const PERMISSION_LABELS = {
    "members.create": "Create members & issue setup codes",
    "members.edit": "Edit member profiles & notes",
    "members.verify": "Verify membership details",
    "members.approve": "Approve / reject / reactivate accounts",
    "members.suspend": "Suspend / revoke member accounts",
    "members.reset_password": "Generate password reset codes",
    "monitoring.view_logins": "View login history & security events",
    "sessions.manage": "View & terminate active sessions",
    "videos.manage": "Manage videos, playlists & Sheet Sync",
    "live.manage": "Manage Live Stream & service schedule"
  };

  const ROLE_LABELS = {
    super_admin: "Super Admin / Pastor",
    church_admin: "Church Admin",
    member: "Member"
  };

  const STATUS_DENIAL_TITLES = {
    PENDING: "Membership Verification Pending",
    REJECTED: "Access Request Rejected",
    SUSPENDED: "Account Suspended",
    REVOKED: "Membership Access Revoked",
    INACTIVE: "Account Inactive"
  };

  const state = {
    accessToken: null,
    currentUser: null,
    needsSetup: false,
    envManaged: false,
    otpProviderConfigured: false,
    unreadNotifications: 0,
    initialized: false,
    refreshPromise: null,
    activeAdminSection: "library",
    membersPage: 1,
    membersTotal: 0,
    loginsPage: 1,
    loginsTotal: 0,
    activeImportPreview: null,
    allPermissions: Object.keys(PERMISSION_LABELS),
    onAuthenticatedCallbacks: [],
    onLogoutCallbacks: [],
    onAuthChangeCallbacks: [],
    hasFiredAuthReady: false
  };

  /* ---------- Safe DOM Helpers ---------- */

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs && typeof attrs === "object") {
      Object.entries(attrs).forEach(([k, v]) => {
        if (v === null || v === undefined || v === false) return;
        if (k === "class") node.className = String(v);
        else if (k === "text") node.textContent = String(v);
        else if (k === "style") node.setAttribute("style", String(v));
        else if (k.startsWith("on") && typeof v === "function") {
          node.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (k === "dataset" && typeof v === "object") {
          Object.entries(v).forEach(([dk, dv]) => {
            node.dataset[dk] = String(dv);
          });
        } else if (k === "checked" || k === "disabled" || k === "hidden" || k === "required" || k === "selected") {
          node[k] = Boolean(v);
        } else {
          node.setAttribute(k, String(v));
        }
      });
    }
    if (Array.isArray(children)) {
      children.forEach((child) => {
        if (child === null || child === undefined || child === false) return;
        if (typeof child === "string" || typeof child === "number") {
          node.appendChild(document.createTextNode(String(child)));
        } else {
          node.appendChild(child);
        }
      });
    } else if (children !== null && children !== undefined && children !== false) {
      if (typeof children === "string" || typeof children === "number") {
        node.textContent = String(children);
      } else {
        node.appendChild(children);
      }
    }
    return node;
  }

  function clearNode(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function notifyToast(msg) {
    if (typeof window.showToast === "function") {
      window.showToast(msg);
    }
  }

  function formatDateTime(iso) {
    if (!iso) return "—";
    try {
      const dt = new Date(iso);
      if (Number.isNaN(dt.getTime())) return String(iso);
      return dt.toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch {
      return String(iso);
    }
  }

  function formatRole(role) {
    return ROLE_LABELS[role] || String(role || "Member");
  }

  function statusBadgeClass(status) {
    const s = String(status || "").toUpperCase();
    if (s === "APPROVED" || s === "VERIFIED" || s === "SUCCESS") return "st-badge st-badge-ok";
    if (s === "PENDING" || s === "INFO") return "st-badge st-badge-warn";
    if (s === "SUSPENDED" || s === "REJECTED" || s === "REVOKED" || s === "FAILED" || s === "HIGH") {
      return "st-badge st-badge-bad";
    }
    return "st-badge st-badge-muted";
  }

  function hasPermission(perm) {
    const u = state.currentUser;
    if (!u) return false;
    if (u.role === "super_admin") return true;
    if (u.role !== "church_admin") return false;
    if (perm === "super_admin") return false;
    return Array.isArray(u.permissions) && u.permissions.includes(perm);
  }

  function isAdminUser() {
    const u = state.currentUser;
    return Boolean(u && (u.role === "super_admin" || u.role === "church_admin"));
  }

  function getDeviceToken() {
    try {
      const existing = localStorage.getItem(DEVICE_TOKEN_KEY);
      if (existing && /^[a-zA-Z0-9_-]{16,128}$/.test(existing)) return existing;
    } catch {}
    return "";
  }

  function saveDeviceToken(tok) {
    if (!tok || typeof tok !== "string" || tok.length < 16) return;
    try {
      localStorage.setItem(DEVICE_TOKEN_KEY, tok);
    } catch {}
  }

  function copyToClipboard(text, label) {
    if (!text) return;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(text).then(
        () => notifyToast(`${label || "Code"} copied`),
        () => notifyToast("Select and copy the code manually")
      );
    } else {
      notifyToast("Select and copy the code manually");
    }
  }

  function setBoxMessage(id, message, type) {
    const box = document.getElementById(id);
    if (!box) return;
    if (!message) {
      box.hidden = true;
      box.textContent = "";
      box.className = type === "ok" ? "auth-msg auth-msg-ok" : "admin-error-box";
      return;
    }
    box.textContent = message;
    box.className = type === "ok" ? "auth-msg auth-msg-ok" : "admin-error-box";
    box.hidden = false;
  }

  /* ---------- Network & Token Management ---------- */

  async function refreshAccessToken() {
    if (state.refreshPromise) return state.refreshPromise;
    state.refreshPromise = (async () => {
      try {
        const native = isNativeAndroid();
        const storedRt = native ? await secureStoreGet(NATIVE_RT_KEY) : null;
        const appVer = native && window.shalomAppUpdater ? window.shalomAppUpdater.getInstalledVersionInfo() : null;
        const headers = {
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
          ...(native
            ? {
                "X-Client-Platform": "android",
                "Content-Type": "application/json",
                ...(appVer?.versionName ? { "X-App-Version": String(appVer.versionName) } : {}),
                ...(appVer?.versionCode ? { "X-App-Version-Code": String(appVer.versionCode) } : {})
              }
            : {})
        };
        const res = await fetch(getApiUrl("api/auth/refresh"), {
          method: "POST",
          credentials: native ? "omit" : "same-origin",
          cache: "no-store",
          headers,
          body: native
            ? JSON.stringify({
                clientPlatform: "android",
                refreshToken: storedRt || "",
                appVersion: appVer?.versionName || "",
                appVersionCode: appVer?.versionCode || undefined
              })
            : undefined
        });
        let data = {};
        try {
          data = await res.json();
        } catch {}
        if (res.ok && data.success && (data.accessToken || data.token)) {
          if (native && data.refreshToken) {
            await secureStoreSet(NATIVE_RT_KEY, data.refreshToken);
          }
          state.accessToken = data.accessToken || data.token;
          state.currentUser = data.user || state.currentUser;
          emitAuthChange();
          return { ok: true, user: state.currentUser };
        }
        if (native && (res.status === 401 || res.status === 403)) {
          await secureStoreRemove(NATIVE_RT_KEY);
        }
        return {
          ok: false,
          status: res.status,
          code: data.code || "",
          accountStatus: data.accountStatus || "",
          message: data.message || ""
        };
      } catch {
        return { ok: false, status: 0, code: "NETWORK_ERROR", message: "Unable to reach server." };
      } finally {
        state.refreshPromise = null;
      }
    })();
    return state.refreshPromise;
  }

  async function authFetch(url, options = {}, retried = false) {
    const resolvedUrl = /^https?:\/\//i.test(String(url)) ? url : getApiUrl(url);
    const native = isNativeAndroid();
    const appVer = native && window.shalomAppUpdater ? window.shalomAppUpdater.getInstalledVersionInfo() : null;
    const opts = {
      ...options,
      credentials: native ? "omit" : "same-origin",
      cache: "no-store",
      headers: {
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        ...(native
          ? {
              "X-Client-Platform": "android",
              ...(appVer?.versionName ? { "X-App-Version": String(appVer.versionName) } : {}),
              ...(appVer?.versionCode ? { "X-App-Version-Code": String(appVer.versionCode) } : {})
            }
          : {}),
        ...(options.body && !(options.body instanceof FormData) && !(options.headers && options.headers["Content-Type"])
          ? { "Content-Type": "application/json" }
          : {}),
        ...(options.headers || {})
      }
    };
    if (state.accessToken) {
      opts.headers.Authorization = `Bearer ${state.accessToken}`;
    }

    const res = await fetch(resolvedUrl, opts);

    if (res.status === 426 && !String(url).includes("/api/app-update/")) {
      const clone = res.clone();
      try {
        const errData = await clone.json();
        if (errData?.code === "APP_UPDATE_REQUIRED" && window.shalomAppUpdater?.handleBackendUpdateRequired) {
          window.shalomAppUpdater.handleBackendUpdateRequired(errData);
        }
      } catch {}
      return res;
    }

    if (res.status === 401 && !retried && !String(url).includes("/api/auth/")) {
      const refreshed = await refreshAccessToken();
      if (refreshed.ok) {
        return authFetch(url, options, true);
      }
      handleForcedSignOut(refreshed.code, refreshed.accountStatus, refreshed.message);
      return res;
    }

    if (res.status === 403 && !String(url).includes("/api/auth/")) {
      const clone = res.clone();
      try {
        const errData = await clone.json();
        const code = String(errData?.code || "");
        if (code.startsWith("ACCOUNT_")) {
          const st = errData.accountStatus || code.replace("ACCOUNT_", "");
          handleForcedSignOut(code, st, errData.message);
        }
      } catch {}
    }

    return res;
  }

  async function apiJson(url, options = {}) {
    try {
      const res = await authFetch(url, options);
      const contentType = String(res.headers.get("content-type") || "").toLowerCase();
      let data = {};
      if (contentType.includes("application/json")) {
        try {
          data = await res.json();
        } catch {
          data = { message: "Server returned malformed JSON." };
        }
      } else {
        return {
          ok: false,
          status: res.status,
          data: {
            code: "NON_JSON_RESPONSE",
            message:
              "Server returned an unexpected web page instead of the login API. Confirm the app URL points to your running Shalom Tabernacle backend (not a proxy sign-in page)."
          }
        };
      }
      return { ok: res.ok, status: res.status, data };
    } catch {
      return { ok: false, status: 0, data: { message: "Network error. Please check your connection." } };
    }
  }

  function emitAuthChange() {
    state.onAuthChangeCallbacks.forEach((cb) => {
      try {
        cb(state.currentUser, state.accessToken);
      } catch {}
    });
  }

  function applyAuthenticatedSession(token, user, deviceToken) {
    state.accessToken = token;
    state.currentUser = user;
    if (deviceToken) saveDeviceToken(deviceToken);
    hideGate();
    syncRoleUI();
    renderAccountSection();
    emitAuthChange();
    state.hasFiredAuthReady = true;
    state.onAuthenticatedCallbacks.forEach((cb) => {
      try {
        cb(user);
      } catch {}
    });
    loadMyUnreadBadge();
  }

  function clearSessionState() {
    state.accessToken = null;
    state.currentUser = null;
    state.unreadNotifications = 0;
    state.hasFiredAuthReady = false;
    secureStoreRemove(NATIVE_RT_KEY);
    syncRoleUI();
    emitAuthChange();
    state.onLogoutCallbacks.forEach((cb) => {
      try {
        cb();
      } catch {}
    });
  }

  function handleForcedSignOut(code, accountStatus, message) {
    const wasLoggedIn = Boolean(state.currentUser || state.accessToken);
    clearSessionState();
    if (accountStatus && STATUS_DENIAL_TITLES[accountStatus]) {
      showDeniedScreen(accountStatus, message);
    } else if (state.needsSetup) {
      showGateScreen("setup");
    } else {
      showGateScreen("login");
      if (wasLoggedIn && message) {
        setBoxMessage("authLoginError", message);
      }
    }
  }

  /* ---------- Gate Overlay Screen Control ---------- */

  function getGate() {
    return document.getElementById("authGate");
  }

  function showGateScreen(screenName) {
    const gate = getGate();
    if (!gate) return;
    gate.hidden = false;
    document.body.classList.add("auth-locked");

    const screens = ["loading", "setup", "login", "firstSetup", "forgot", "reset", "denied"];
    screens.forEach((name) => {
      const id = `authScreen${name.charAt(0).toUpperCase()}${name.slice(1)}`;
      const node = document.getElementById(id);
      if (node) node.hidden = name !== screenName;
    });

    if (screenName !== "loading") {
      const errIds = [
        "authSetupError",
        "authLoginError",
        "authFirstSetupError",
        "authForgotMsg",
        "authResetError"
      ];
      errIds.forEach((id) => {
        if (
          (screenName === "login" && id === "authLoginError") ||
          (screenName === "denied")
        ) {
          return;
        }
        setBoxMessage(id, "");
      });
    }
  }

  function hideGate() {
    const gate = getGate();
    if (gate) gate.hidden = true;
    document.body.classList.remove("auth-locked");
  }

  function showDeniedScreen(status, message) {
    const titleEl = document.getElementById("authDeniedTitle");
    const descEl = document.getElementById("authDeniedDesc");
    const badgeEl = document.getElementById("authDeniedBadge");
    const key = String(status || "PENDING").toUpperCase();
    if (titleEl) titleEl.textContent = STATUS_DENIAL_TITLES[key] || "Access Restricted";
    if (badgeEl) {
      badgeEl.textContent = key;
      badgeEl.className = statusBadgeClass(key);
    }
    if (descEl) {
      descEl.textContent =
        message ||
        "Your account does not currently have active access. Please contact the Shalom Tabernacle Pastor or Church Admin.";
    }
    showGateScreen("denied");
  }

  function syncRoleUI() {
    const adminBtn = document.getElementById("headerAdminBtn");
    const userChip = document.getElementById("headerMemberChip");
    const user = state.currentUser;

    if (userChip) {
      if (user) {
        userChip.hidden = false;
        userChip.textContent = user.memberId || user.fullName || "Member";
        userChip.title = `${user.fullName || ""} (${formatRole(user.role)})`;
      } else {
        userChip.hidden = true;
      }
    }

    if (adminBtn) {
      adminBtn.hidden = !isAdminUser();
    }

    // Toggle admin topbar tabs based on live permissions
    const setHidden = (id, hide) => {
      const node = document.getElementById(id);
      if (node) node.hidden = Boolean(hide);
    };

    const canManageMembers =
      hasPermission("members.create") ||
      hasPermission("members.edit") ||
      hasPermission("members.verify") ||
      hasPermission("members.approve") ||
      hasPermission("members.suspend") ||
      hasPermission("members.reset_password");

    setHidden("adminNewItemBtn", !hasPermission("videos.manage"));
    setHidden("adminRefreshBtn", !hasPermission("videos.manage"));
    setHidden("adminSheetSyncToggleBtn", !hasPermission("videos.manage"));
    setHidden("adminLiveToggleBtn", !hasPermission("live.manage"));
    setHidden("adminNavMembersBtn", !canManageMembers);
    setHidden("adminNavMonitoringBtn", !hasPermission("monitoring.view_logins"));
    setHidden("adminNavSessionsBtn", !hasPermission("sessions.manage"));
    setHidden("adminNavUpdatesBtn", !hasPermission("super_admin"));
    setHidden("adminNavAuditBtn", !hasPermission("super_admin"));

    // Show/hide Create Member, Excel Import, Google Sheets, Backups, and Sermon Upload cards
    const createWrap = document.getElementById("adminCreateMemberWrap");
    if (createWrap) createWrap.hidden = !hasPermission("members.create");
    const roleFieldWrap = document.getElementById("adminNewMemberRoleWrap");
    if (roleFieldWrap) roleFieldWrap.hidden = !hasPermission("super_admin");
    setHidden("adminExcelImportWrap", !hasPermission("members.create"));
    setHidden("adminGoogleSheetsWrap", !hasPermission("members.create"));
    setHidden("adminGoogleExportRosterBtn", !hasPermission("super_admin"));
    setHidden("adminBackupsCard", !hasPermission("super_admin"));
    setHidden("adminSermonUploadCard", !hasPermission("videos.manage"));
  }

  /* ---------- Gate Form Handlers ---------- */

  function bindPasswordToggles(root) {
    if (!root) return;
    root.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-pw-toggle]");
      if (!btn) return;
      const targetId = btn.dataset.pwToggle;
      const input = document.getElementById(targetId);
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.textContent = show ? "Hide" : "Show";
    });
  }

  function bindGateEvents() {
    const gate = getGate();
    if (!gate) return;
    bindPasswordToggles(gate);

    gate.addEventListener("click", (event) => {
      const nav = event.target.closest("[data-auth-nav]");
      if (!nav) return;
      event.preventDefault();
      const target = nav.dataset.authNav;
      if (target === "login") setBoxMessage("authLoginError", "");
      showGateScreen(target);
    });

    // Initial one-time Super Admin Setup
    document.getElementById("authSetupForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("authSetupError", "");
      const fullName = document.getElementById("authSetupName")?.value.trim() || "";
      const mobile = document.getElementById("authSetupMobile")?.value.trim() || "";
      const email = document.getElementById("authSetupEmail")?.value.trim() || "";
      const password = document.getElementById("authSetupPassword")?.value || "";
      const confirm = document.getElementById("authSetupConfirm")?.value || "";

      if (password.length < 8) {
        setBoxMessage("authSetupError", "Password must be at least 8 characters long.");
        return;
      }
      if (password !== confirm) {
        setBoxMessage("authSetupError", "Passwords do not match.");
        return;
      }

      const btn = document.getElementById("authSetupSubmitBtn");
      if (btn) btn.disabled = true;
      const { ok, data } = await apiJson("./api/auth/setup-super-admin", {
        method: "POST",
        body: JSON.stringify({
          fullName,
          mobile,
          email,
          password,
          rememberMe: true,
          deviceToken: getDeviceToken()
        })
      });
      if (btn) btn.disabled = false;

      if (ok && data.success && (data.accessToken || data.token)) {
        state.needsSetup = false;
        event.target.reset();
        notifyToast(`Welcome! Save your Member ID: ${data.user?.memberId || ""}`);
        applyAuthenticatedSession(data.accessToken || data.token, data.user, data.deviceToken);
      } else {
        setBoxMessage("authSetupError", data.message || "Could not complete Super Admin setup.");
      }
    });

    // Unified Login
    document.getElementById("authLoginForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("authLoginError", "");
      const rawId = document.getElementById("authLoginIdentifier")?.value || "";
      const identifier = rawId
        .replace(/[\u200B-\u200D\uFEFF]/g, "")
        .replace(/\u00A0/g, " ")
        .replace(/[\u2010-\u2015\u2212]/g, "-")
        .trim();
      const pwInput = document.getElementById("authLoginPassword");
      const password = pwInput?.value || "";
      const rememberMe = Boolean(document.getElementById("authRememberMe")?.checked);

      if (isNativeAndroid()) {
        const apiBase = typeof window.SHALOM_API_BASE === "string" ? window.SHALOM_API_BASE.trim() : "";
        if (!/^https:\/\/.+/i.test(apiBase)) {
          setBoxMessage(
            "authLoginError",
            "This Android APK is missing its production HTTPS server URL. Set window.SHALOM_API_BASE in app-config.js, run npm run apk:sync, and rebuild."
          );
          return;
        }
      }

      if (!identifier || !password) {
        setBoxMessage("authLoginError", "Please enter your Member ID (or mobile number) and password.");
        return;
      }

      const btn = document.getElementById("authLoginSubmitBtn");
      if (btn) btn.disabled = true;
      const loginAppVer = isNativeAndroid() && window.shalomAppUpdater ? window.shalomAppUpdater.getInstalledVersionInfo() : null;
      const { ok, data } = await apiJson("./api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          identifier,
          password,
          rememberMe: isNativeAndroid() ? true : rememberMe,
          clientPlatform: isNativeAndroid() ? "android" : "web",
          appVersion: loginAppVer?.versionName || "",
          appVersionCode: loginAppVer?.versionCode || undefined,
          deviceToken: getDeviceToken()
        })
      });
      if (btn) btn.disabled = false;

      if (ok && data.success && (data.accessToken || data.token)) {
        if (pwInput) pwInput.value = "";
        if (isNativeAndroid() && data.refreshToken) {
          await secureStoreSet(NATIVE_RT_KEY, data.refreshToken);
        }
        const greeting = data.isNewDevice
          ? `Signed in on a new device (${data.user?.fullName || data.user?.memberId})`
          : `Welcome, ${data.user?.fullName || data.user?.memberId}`;
        notifyToast(greeting);
        applyAuthenticatedSession(data.accessToken || data.token, data.user, data.deviceToken);
      } else if (data.needsSetup) {
        state.needsSetup = true;
        showGateScreen("setup");
      } else if (data.code === "PASSWORD_SETUP_REQUIRED") {
        const memberIdInput = document.getElementById("authFirstSetupMemberId");
        if (memberIdInput) memberIdInput.value = identifier;
        showGateScreen("firstSetup");
        setBoxMessage("authFirstSetupError", data.message || "Please complete first-time password setup.");
      } else if (data.accountStatus && STATUS_DENIAL_TITLES[data.accountStatus]) {
        showDeniedScreen(data.accountStatus, data.message);
      } else {
        setBoxMessage("authLoginError", data.message || "Invalid credentials.");
      }
    });

    // First-Time Password Setup
    document.getElementById("authFirstSetupForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("authFirstSetupError", "");
      const memberId = document.getElementById("authFirstSetupMemberId")?.value.trim() || "";
      const setupCode = document.getElementById("authFirstSetupCode")?.value.trim() || "";
      const newPassword = document.getElementById("authFirstSetupPassword")?.value || "";
      const confirm = document.getElementById("authFirstSetupConfirm")?.value || "";

      if (newPassword.length < 8) {
        setBoxMessage("authFirstSetupError", "Password must be at least 8 characters.");
        return;
      }
      if (newPassword !== confirm) {
        setBoxMessage("authFirstSetupError", "Passwords do not match.");
        return;
      }

      const btn = document.getElementById("authFirstSetupSubmitBtn");
      if (btn) btn.disabled = true;
      const { ok, data } = await apiJson("./api/auth/complete-setup", {
        method: "POST",
        body: JSON.stringify({
          memberId,
          setupCode,
          newPassword,
          deviceToken: getDeviceToken()
        })
      });
      if (btn) btn.disabled = false;

      if (ok && data.success) {
        event.target.reset();
        if (data.canSignIn && (data.accessToken || data.token)) {
          notifyToast("Password saved and signed in!");
          applyAuthenticatedSession(data.accessToken || data.token, data.user, data.deviceToken);
        } else {
          showDeniedScreen(data.accountStatus || "PENDING", data.message);
        }
      } else {
        setBoxMessage("authFirstSetupError", data.message || "Could not complete password setup.");
      }
    });

    // Forgot Password Request (Admin-Assisted)
    document.getElementById("authForgotForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("authForgotMsg", "");
      const identifier = document.getElementById("authForgotIdentifier")?.value.trim() || "";
      if (!identifier) {
        setBoxMessage("authForgotMsg", "Please enter your Member ID or mobile number.");
        return;
      }
      const btn = document.getElementById("authForgotSubmitBtn");
      if (btn) btn.disabled = true;
      const { ok, data } = await apiJson("./api/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ identifier })
      });
      if (btn) btn.disabled = false;
      setBoxMessage(
        "authForgotMsg",
        data.message || "Request received. Please contact church administration.",
        ok ? "ok" : "error"
      );
    });

    // Complete Reset with Admin-Issued Single-Use Code
    document.getElementById("authResetForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("authResetError", "");
      const memberId = document.getElementById("authResetMemberId")?.value.trim() || "";
      const resetCode = document.getElementById("authResetCode")?.value.trim() || "";
      const newPassword = document.getElementById("authResetPassword")?.value || "";
      const confirm = document.getElementById("authResetConfirm")?.value || "";

      if (newPassword.length < 8) {
        setBoxMessage("authResetError", "Password must be at least 8 characters.");
        return;
      }
      if (newPassword !== confirm) {
        setBoxMessage("authResetError", "Passwords do not match.");
        return;
      }

      const btn = document.getElementById("authResetSubmitBtn");
      if (btn) btn.disabled = true;
      const { ok, data } = await apiJson("./api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ memberId, resetCode, newPassword })
      });
      if (btn) btn.disabled = false;

      if (ok && data.success) {
        event.target.reset();
        showGateScreen("login");
        setBoxMessage("authLoginError", data.message || "Password updated. Please sign in.", "ok");
      } else {
        setBoxMessage("authResetError", data.message || "Invalid or expired reset code.");
      }
    });
  }

  /* ---------- Member "My Account" Section (inside #settings) ---------- */

  async function loadMyUnreadBadge() {
    if (!state.currentUser) return;
    const { ok, data } = await apiJson("./api/me");
    if (ok && data.success) {
      state.currentUser = data.user || state.currentUser;
      state.unreadNotifications = Number(data.unreadNotifications) || 0;
      const badge = document.getElementById("myAccountUnreadBadge");
      if (badge) {
        badge.textContent = String(state.unreadNotifications);
        badge.hidden = state.unreadNotifications <= 0;
      }
    }
  }

  async function renderAccountSection() {
    const user = state.currentUser;
    const card = document.getElementById("settingsAccountCard");
    if (!card || !user) return;

    const idEl = document.getElementById("myAccountMemberId");
    const nameEl = document.getElementById("myAccountName");
    const roleEl = document.getElementById("myAccountRole");
    const statusEl = document.getElementById("myAccountStatus");
    const lastLoginEl = document.getElementById("myAccountLastLogin");

    if (idEl) idEl.textContent = user.memberId || "—";
    if (nameEl) nameEl.textContent = user.fullName || "—";
    if (roleEl) roleEl.textContent = formatRole(user.role);
    if (statusEl) {
      statusEl.textContent = user.status || "APPROVED";
      statusEl.className = statusBadgeClass(user.status);
    }
    if (lastLoginEl) lastLoginEl.textContent = user.lastLoginAt ? formatDateTime(user.lastLoginAt) : "Current session";

    const editName = document.getElementById("myProfileFullName");
    const editEmail = document.getElementById("myProfileEmail");
    const editFamily = document.getElementById("myProfileFamily");
    const editPhoto = document.getElementById("myProfilePhoto");
    if (editName) editName.value = user.fullName || "";
    if (editEmail) editEmail.value = user.email || "";
    if (editFamily) editFamily.value = user.familyInfo || "";
    if (editPhoto) editPhoto.value = user.profilePhotoUrl || "";

    const changePwWrap = document.getElementById("myAccountChangePwWrap");
    if (changePwWrap) changePwWrap.hidden = Boolean(user.isEnvManaged);

    const openAdminBtn = document.getElementById("myAccountOpenAdminBtn");
    if (openAdminBtn) openAdminBtn.hidden = !isAdminUser();

    loadMySessions();
    loadMyNotifications();
  }

  async function loadMySessions() {
    const list = document.getElementById("myAccountSessionsList");
    if (!list || !state.currentUser) return;
    const { ok, data } = await apiJson("./api/me/sessions");
    clearNode(list);
    if (!ok || !Array.isArray(data.sessions) || !data.sessions.length) {
      list.appendChild(el("p", { class: "auth-muted", text: "No active sessions found." }));
      return;
    }
    data.sessions.forEach((s) => {
      const row = el("div", { class: "auth-item-row" }, [
        el("div", { class: "auth-item-meta" }, [
          el("div", { class: "auth-item-title" }, [
            `${s.deviceLabel || "Device"} `,
            s.current ? el("span", { class: "st-badge st-badge-ok", text: "This Device" }) : null
          ]),
          el("div", {
            class: "auth-item-sub",
            text: `${s.os || "Unknown OS"} · ${s.approxLocation || "Location unavailable"} · Last active ${formatDateTime(s.lastActivityAt)}`
          })
        ]),
        !s.current
          ? el("button", {
              type: "button",
              class: "admin-btn-sm admin-btn-danger",
              text: "End Session",
              onclick: async () => {
                const res = await apiJson(`./api/me/sessions/${encodeURIComponent(s.sessionId)}`, {
                  method: "DELETE"
                });
                if (res.ok) {
                  notifyToast("Device signed out");
                  loadMySessions();
                } else {
                  notifyToast(res.data.message || "Could not end session");
                }
              }
            })
          : null
      ]);
      list.appendChild(row);
    });
  }

  async function loadMyNotifications() {
    const list = document.getElementById("myAccountNotificationsList");
    if (!list || !state.currentUser) return;
    const { ok, data } = await apiJson("./api/me/notifications");
    clearNode(list);
    if (!ok || !Array.isArray(data.notifications) || !data.notifications.length) {
      list.appendChild(el("p", { class: "auth-muted", text: "No alerts right now." }));
      return;
    }
    data.notifications.slice(0, 10).forEach((n) => {
      list.appendChild(
        el("div", { class: `auth-item-row${n.readAt ? "" : " is-unread"}` }, [
          el("div", { class: "auth-item-meta" }, [
            el("div", { class: "auth-item-title", text: n.title || "Notification" }),
            el("div", { class: "auth-item-sub", text: n.message || "" }),
            el("div", { class: "auth-item-time", text: formatDateTime(n.createdAt) })
          ])
        ])
      );
    });
  }

  function bindAccountEvents() {
    const card = document.getElementById("settingsAccountCard");
    if (!card) return;
    bindPasswordToggles(card);

    document.getElementById("myAccountSignOutAllBtn")?.addEventListener("click", () => logoutAllDevices());
    document.getElementById("myAccountSignOutBtn")?.addEventListener("click", () => logout());

    document.getElementById("myAccountMarkReadBtn")?.addEventListener("click", async () => {
      const res = await apiJson("./api/me/notifications/read", { method: "POST" });
      if (res.ok) {
        loadMyNotifications();
        loadMyUnreadBadge();
      }
    });

    document.getElementById("myProfileForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("myProfileMsg", "");
      const payload = {
        fullName: document.getElementById("myProfileFullName")?.value.trim() || "",
        email: document.getElementById("myProfileEmail")?.value.trim() || "",
        familyInfo: document.getElementById("myProfileFamily")?.value.trim() || "",
        profilePhotoUrl: document.getElementById("myProfilePhoto")?.value.trim() || ""
      };
      const { ok, data } = await apiJson("./api/me", {
        method: "PUT",
        body: JSON.stringify(payload)
      });
      if (ok && data.success) {
        state.currentUser = data.user || state.currentUser;
        syncRoleUI();
        renderAccountSection();
        setBoxMessage("myProfileMsg", "Profile saved.", "ok");
      } else {
        setBoxMessage("myProfileMsg", data.message || "Could not save profile.");
      }
    });

    document.getElementById("myChangePasswordForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("myChangePwMsg", "");
      const currentPassword = document.getElementById("myCurrentPassword")?.value || "";
      const newPassword = document.getElementById("myNewPassword")?.value || "";
      const confirm = document.getElementById("myConfirmNewPassword")?.value || "";
      if (newPassword.length < 8) {
        setBoxMessage("myChangePwMsg", "New password must be at least 8 characters.");
        return;
      }
      if (newPassword !== confirm) {
        setBoxMessage("myChangePwMsg", "New passwords do not match.");
        return;
      }
      const { ok, data } = await apiJson("./api/me/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword })
      });
      if (ok && data.success) {
        if (data.accessToken || data.token) {
          state.accessToken = data.accessToken || data.token;
          emitAuthChange();
        }
        event.target.reset();
        setBoxMessage("myChangePwMsg", data.message || "Password updated.", "ok");
        loadMySessions();
      } else {
        setBoxMessage("myChangePwMsg", data.message || "Could not update password.");
      }
    });
  }

  /* ---------- Admin Dashboard Additive Sections ---------- */

  function switchAdminSection(section) {
    state.activeAdminSection = section;
    const sections = {
      library: document.getElementById("adminLibrarySection"),
      members: document.getElementById("adminMembersSection"),
      monitoring: document.getElementById("adminMonitoringSection"),
      sessions: document.getElementById("adminSessionsSection"),
      updates: document.getElementById("adminUpdatesSection"),
      audit: document.getElementById("adminAuditSection")
    };
    const buttons = {
      library: document.getElementById("adminNavLibraryBtn"),
      members: document.getElementById("adminNavMembersBtn"),
      monitoring: document.getElementById("adminNavMonitoringBtn"),
      sessions: document.getElementById("adminNavSessionsBtn"),
      updates: document.getElementById("adminNavUpdatesBtn"),
      audit: document.getElementById("adminNavAuditBtn")
    };
    Object.entries(sections).forEach(([k, node]) => {
      if (node) node.hidden = k !== section;
    });
    Object.entries(buttons).forEach(([k, btn]) => {
      if (btn) btn.classList.toggle("active", k === section);
    });

    if (section === "library") {
      if (hasPermission("videos.manage")) loadAdminSermons();
    } else if (section === "members") {
      loadAdminMembers();
      if (hasPermission("super_admin")) loadAdminBackups();
    } else if (section === "monitoring") {
      loadAdminOverview();
      loadAdminNotifications();
      loadAdminSecurityEvents();
      loadAdminLogins();
    } else if (section === "sessions") {
      loadAdminDevices();
      loadAdminSessions();
    } else if (section === "updates") {
      loadAdminAppUpdates();
    } else if (section === "audit") loadAdminAuditLogs();
  }

  function showSecretCodeModal(title, memberId, code, note) {
    const modal = document.getElementById("authSecretCodeModal");
    if (!modal) return;
    document.getElementById("authSecretModalTitle").textContent = title;
    document.getElementById("authSecretModalMemberId").textContent = memberId || "—";
    document.getElementById("authSecretModalCode").textContent = code || "—";
    document.getElementById("authSecretModalNote").textContent =
      note || "Share this single-use code privately. It will not be shown again.";
    modal.hidden = false;
  }

  async function loadAdminOverview() {
    const grid = document.getElementById("adminOverviewGrid");
    if (!grid) return;
    const { ok, data } = await apiJson("./api/admin/overview");
    if (!ok || !data.success || !data.overview) return;
    const o = data.overview;
    clearNode(grid);
    const metrics = [
      ["Total Accounts", o.totalAccounts],
      ["Approved", o.approvedMembers],
      ["Pending", o.pendingMembers],
      ["Suspended", o.suspendedAccounts],
      ["Active Sessions", o.activeSessions],
      ["Unread Alerts", o.unreadAdminNotifications]
    ];
    metrics.forEach(([label, value]) => {
      grid.appendChild(
        el("div", { class: "admin-stat-card" }, [
          el("div", { class: "admin-stat-label", text: label }),
          el("div", { class: "admin-stat-value", text: String(value ?? 0) })
        ])
      );
    });
  }

  async function loadAdminMembers() {
    const list = document.getElementById("adminMembersList");
    const countEl = document.getElementById("adminMembersSummary");
    if (!list) return;

    const q = document.getElementById("adminMemberSearch")?.value.trim() || "";
    const status = document.getElementById("adminMemberStatusFilter")?.value || "";
    const role = document.getElementById("adminMemberRoleFilter")?.value || "";

    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (status) params.set("status", status);
    if (role) params.set("role", role);
    params.set("page", String(state.membersPage));
    params.set("pageSize", "25");

    const { ok, data } = await apiJson(`./api/admin/members?${params.toString()}`);
    clearNode(list);
    if (!ok || !data.success) {
      list.appendChild(el("p", { class: "auth-muted", text: data.message || "Unable to load members." }));
      return;
    }

    if (Array.isArray(data.allPermissions) && data.allPermissions.length) {
      state.allPermissions = data.allPermissions;
    }
    state.membersTotal = Number(data.total) || 0;
    if (countEl) {
      countEl.textContent = `${state.membersTotal} account(s) · Page ${state.membersPage}`;
    }
    const isSuperAdmin = state.currentUser?.role === "super_admin";
    const exportBtn = document.getElementById("adminExportMembersXlsxBtn");
    const dlCredsBtn = document.getElementById("adminDownloadCredsXlsxBtn");
    const genCredsBtn = document.getElementById("adminGenerateCredsXlsxBtn");
    if (exportBtn) exportBtn.hidden = !isSuperAdmin;
    if (dlCredsBtn) dlCredsBtn.hidden = !isSuperAdmin;
    if (genCredsBtn) genCredsBtn.hidden = !isSuperAdmin;

    const members = Array.isArray(data.members) ? data.members : [];
    if (!members.length) {
      list.appendChild(el("p", { class: "auth-muted", text: "No matching members found." }));
      return;
    }

    members.forEach((m) => {
      const actions = [];
      actions.push(
        el("button", {
          type: "button",
          class: "admin-btn-sm",
          text: "Details",
          onclick: () => openMemberDetailModal(m.id)
        })
      );

      if (hasPermission("members.approve") && m.role !== "super_admin") {
        if (m.status !== "APPROVED") {
          actions.push(
            el("button", {
              type: "button",
              class: "admin-btn-sm admin-btn-ok",
              text: m.status === "SUSPENDED" ? "Reactivate" : "Approve",
              onclick: () => updateMemberStatus(m, "APPROVED")
            })
          );
        }
        if (m.status === "PENDING") {
          actions.push(
            el("button", {
              type: "button",
              class: "admin-btn-sm admin-btn-danger",
              text: "Reject",
              onclick: () => updateMemberStatus(m, "REJECTED")
            })
          );
        }
      }

      if (hasPermission("members.suspend") && m.role !== "super_admin" && m.id !== state.currentUser?.id) {
        if (!m.isBlocked && m.status !== "SUSPENDED" && m.status !== "REVOKED") {
          actions.push(
            el("button", {
              type: "button",
              class: "admin-btn-sm admin-btn-danger",
              text: "Block",
              onclick: () => blockMember(m)
            })
          );
        } else if (m.isBlocked) {
          actions.push(
            el("button", {
              type: "button",
              class: "admin-btn-sm admin-btn-ok",
              text: "Unblock",
              onclick: () => unblockMember(m)
            })
          );
        }
      }

      if (hasPermission("members.reset_password") && !(m.role === "super_admin" && state.currentUser?.role !== "super_admin") && !m.isEnvManaged) {
        actions.push(
          el("button", {
            type: "button",
            class: "admin-btn-sm",
            text: "Reset Code",
            onclick: () => issueMemberResetCode(m)
          })
        );
      }

      if (hasPermission("members.create") && !(m.role === "super_admin" && state.currentUser?.role !== "super_admin") && m.mustSetPassword) {
        actions.push(
          el("button", {
            type: "button",
            class: "admin-btn-sm",
            text: "Setup Code",
            onclick: () => issueMemberSetupCode(m)
          })
        );
      }

      const pwStatusText =
        m.passwordStatus === "env_managed"
          ? "Password: Env Managed"
          : m.passwordStatus === "setup_required" || m.mustSetPassword
          ? "Password: Setup Required"
          : m.passwordStatus === "set" || m.hasPassword
          ? `Password: Set${m.passwordUpdatedAt ? ` (${formatDateTime(m.passwordUpdatedAt)})` : ""}`
          : "Password: Not Set";
      const sessionBadge = Number(m.activeSessionsCount) > 0
        ? el("span", { class: "st-badge st-badge-ok", text: `${m.activeSessionsCount} Active` })
        : null;

      const row = el("div", { class: "auth-member-card" }, [
        el("div", { class: "auth-member-info" }, [
          el("div", { class: "auth-member-title" }, [
            `${m.fullName} `,
            el("span", { class: "st-badge st-badge-muted", text: m.memberId }),
            " ",
            el("span", { class: statusBadgeClass(m.status), text: m.status }),
            " ",
            el("span", { class: "st-badge st-badge-gold", text: formatRole(m.role) }),
            sessionBadge ? " " : null,
            sessionBadge
          ]),
          el("div", {
            class: "auth-item-sub",
            text: `Mobile: ${m.mobile || "No mobile"}${m.email ? ` · ${m.email}` : ""} · ${pwStatusText} · Last login: ${formatDateTime(m.lastLoginAt)}${m.lastLoginDevice ? ` (${m.lastLoginDevice})` : ""}`
          })
        ]),
        el("div", { class: "auth-member-actions" }, actions)
      ]);
      list.appendChild(row);
    });
  }

  async function updateMemberStatus(member, nextStatus) {
    const { ok, data } = await apiJson(`./api/admin/members/${encodeURIComponent(member.id)}/status`, {
      method: "POST",
      body: JSON.stringify({
        status: nextStatus,
        reason: `Status changed to ${nextStatus} from Admin Dashboard`
      })
    });
    if (ok && data.success) {
      notifyToast(data.message || `Updated to ${nextStatus}`);
      loadAdminMembers();
      loadAdminOverview();
    } else {
      notifyToast(data.message || "Could not update member status");
    }
  }

  async function blockMember(member) {
    const { ok, data } = await apiJson(`./api/admin/members/${encodeURIComponent(member.id)}/block`, {
      method: "POST",
      body: JSON.stringify({
        reason: "Blocked from Admin Dashboard"
      })
    });
    if (ok && data.success) {
      notifyToast(data.message || `${member.memberId} blocked`);
      loadAdminMembers();
      loadAdminOverview();
    } else {
      notifyToast(data.message || "Could not block member");
    }
  }

  async function unblockMember(member) {
    const { ok, data } = await apiJson(`./api/admin/members/${encodeURIComponent(member.id)}/unblock`, {
      method: "POST"
    });
    if (ok && data.success) {
      notifyToast(data.message || `${member.memberId} unblocked`);
      loadAdminMembers();
      loadAdminOverview();
    } else {
      notifyToast(data.message || "Could not unblock member");
    }
  }

  async function issueMemberSetupCode(member) {
    const { ok, data } = await apiJson(`./api/admin/members/${encodeURIComponent(member.id)}/issue-setup`, {
      method: "POST"
    });
    if (ok && data.success) {
      showSecretCodeModal(
        "New First-Time Setup Code",
        data.memberId,
        data.setupCode,
        "This replaces any earlier setup code and expires in 72 hours. Share it privately with the member."
      );
      loadAdminMembers();
    } else {
      notifyToast(data.message || "Could not issue setup code");
    }
  }

  async function issueMemberResetCode(member) {
    const { ok, data } = await apiJson(`./api/admin/members/${encodeURIComponent(member.id)}/reset-password`, {
      method: "POST"
    });
    if (ok && data.success) {
      showSecretCodeModal(
        "Single-Use Password Reset Code",
        data.memberId,
        data.resetCode,
        `Expires in 1 hour. ${data.revokedSessions || 0} active session(s) signed out immediately.`
      );
    } else {
      notifyToast(data.message || "Could not generate reset code");
    }
  }

  async function openMemberDetailModal(memberId) {
    const modal = document.getElementById("adminMemberDetailModal");
    const body = document.getElementById("adminMemberDetailBody");
    if (!modal || !body) return;
    clearNode(body);
    body.appendChild(el("p", { class: "auth-muted", text: "Loading member record..." }));
    modal.hidden = false;

    const { ok, data } = await apiJson(`./api/admin/members/${encodeURIComponent(memberId)}`);
    clearNode(body);
    if (!ok || !data.success || !data.member) {
      body.appendChild(el("p", { class: "auth-muted", text: data.message || "Member not found." }));
      return;
    }

    const m = data.member;
    const detailPwLabel =
      m.passwordStatus === "env_managed"
        ? "Env Managed"
        : m.passwordStatus === "setup_required" || m.mustSetPassword
        ? "Setup Required"
        : m.passwordStatus === "set" || m.hasPassword
        ? `Set${m.passwordUpdatedAt ? ` · Updated ${formatDateTime(m.passwordUpdatedAt)}` : ""}`
        : "Not Set";

    body.appendChild(
      el("div", { class: "auth-detail-head" }, [
        el("h3", { text: `${m.fullName} (${m.memberId})` }),
        el("div", { class: "auth-badge-row" }, [
          el("span", { class: statusBadgeClass(m.status), text: m.status }),
          el("span", { class: "st-badge st-badge-muted", text: `Verification: ${m.verificationStatus}` }),
          el("span", { class: "st-badge st-badge-gold", text: formatRole(m.role) })
        ]),
        el("div", {
          class: "auth-item-sub",
          style: "margin-top:8px;",
          text: `Mobile: ${m.mobile || "—"} · Password Status: ${detailPwLabel} · Active Sessions: ${Number(m.activeSessionsCount) || 0} · Last Login: ${formatDateTime(m.lastLoginAt)}${m.lastLoginDevice ? ` (${m.lastLoginDevice})` : ""}`
        })
      ])
    );

    // Edit form (for admins with members.edit)
    if (hasPermission("members.edit") && !(m.role === "super_admin" && state.currentUser?.role !== "super_admin")) {
      const nameInput = el("input", { class: "admin-input", value: m.fullName || "" });
      const mobileInput = el("input", { class: "admin-input", value: m.mobile || "" });
      const emailInput = el("input", { class: "admin-input", value: m.email || "" });
      const familyInput = el("input", { class: "admin-input", value: m.familyInfo || "" });
      const notesInput = el("textarea", { class: "admin-textarea", rows: "2" });
      notesInput.value = m.adminNotes || "";

      const saveMsg = el("div", { class: "auth-msg auth-msg-ok", hidden: true });
      const editForm = el("form", { class: "admin-form-grid", style: "margin-top:12px;" }, [
        el("div", { class: "admin-field" }, [el("label", { text: "Full Name" }), nameInput]),
        el("div", { class: "admin-field" }, [el("label", { text: "Mobile Number" }), mobileInput]),
        el("div", { class: "admin-field" }, [el("label", { text: "Email" }), emailInput]),
        el("div", { class: "admin-field" }, [el("label", { text: "Family Info" }), familyInput]),
        el("div", { class: "admin-field admin-form-full" }, [el("label", { text: "Internal Admin Note (hidden from member)" }), notesInput]),
        el("div", { class: "admin-form-full", style: "display:flex;gap:8px;flex-wrap:wrap;align-items:center;" }, [
          el("button", { type: "submit", class: "gold-button", text: "Save Member Details" }),
          hasPermission("members.suspend") && m.role !== "super_admin"
            ? el("button", {
                type: "button",
                class: "outline-button",
                text: "Revoke Permanently",
                onclick: async () => {
                  await updateMemberStatus(m, "REVOKED");
                  modal.hidden = true;
                }
              })
            : null,
          hasPermission("sessions.manage") && !(m.role === "super_admin" && state.currentUser?.role !== "super_admin")
            ? el("button", {
                type: "button",
                class: "outline-button",
                text: "End All Sessions",
                onclick: async () => {
                  const res = await apiJson(`./api/admin/members/${encodeURIComponent(m.id)}/terminate-sessions`, {
                    method: "POST"
                  });
                  notifyToast(res.data.message || "Sessions terminated");
                  openMemberDetailModal(m.id);
                }
              })
            : null
        ]),
        el("div", { class: "admin-form-full" }, saveMsg)
      ]);
      editForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const res = await apiJson(`./api/admin/members/${encodeURIComponent(m.id)}`, {
          method: "PUT",
          body: JSON.stringify({
            fullName: nameInput.value.trim(),
            mobile: mobileInput.value.trim(),
            email: emailInput.value.trim(),
            familyInfo: familyInput.value.trim(),
            adminNotes: notesInput.value.trim()
          })
        });
        saveMsg.hidden = false;
        saveMsg.className = res.ok ? "auth-msg auth-msg-ok" : "admin-error-box";
        saveMsg.textContent = res.data.message || (res.ok ? "Saved." : "Save failed.");
        if (res.ok) loadAdminMembers();
      });
      body.appendChild(editForm);
    }

    // Direct Password Assignment (Admin/Super Admin)
    if (
      hasPermission("members.reset_password") &&
      !m.isEnvManaged &&
      !(m.role === "super_admin" && state.currentUser?.role !== "super_admin")
    ) {
      const pwInput = el("input", {
        type: "password",
        class: "admin-input",
        minlength: "8",
        autocomplete: "new-password",
        placeholder: "New password (min 8 chars, letter + number)"
      });
      const toggleBtn = el("button", {
        type: "button",
        class: "admin-toggle-pw",
        text: "Show",
        onclick: () => {
          const show = pwInput.type === "password";
          pwInput.type = show ? "text" : "password";
          toggleBtn.textContent = show ? "Hide" : "Show";
        }
      });
      const pwMsg = el("div", { class: "auth-msg auth-msg-ok", hidden: true });
      const pwForm = el("form", { class: "auth-sub-section" }, [
        el("h4", { text: "Set / Update Password Directly" }),
        el("div", { class: "admin-password-wrap", style: "margin-bottom:10px;" }, [pwInput, toggleBtn]),
        el("div", { style: "display:flex;gap:8px;flex-wrap:wrap;align-items:center;" }, [
          el("button", { type: "submit", class: "gold-button", text: "Save Password" })
        ]),
        pwMsg
      ]);
      pwForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const nextPw = pwInput.value || "";
        if (nextPw.length < 8) {
          pwMsg.hidden = false;
          pwMsg.className = "admin-error-box";
          pwMsg.textContent = "Password must be at least 8 characters with a letter and a number.";
          return;
        }
        const res = await apiJson(`./api/admin/members/${encodeURIComponent(m.id)}/set-password`, {
          method: "POST",
          body: JSON.stringify({ password: nextPw })
        });
        pwMsg.hidden = false;
        pwMsg.className = res.ok ? "auth-msg auth-msg-ok" : "admin-error-box";
        pwMsg.textContent = res.data.message || (res.ok ? "Password updated." : "Could not update password.");
        if (res.ok) {
          pwInput.value = "";
          loadAdminMembers();
        }
      });
      body.appendChild(pwForm);
    }

    // Super Admin Role & Permissions Editor
    if (hasPermission("super_admin") && m.role !== "super_admin") {
      const roleSelect = el("select", { class: "admin-select" }, [
        el("option", { value: "member", text: "Member", selected: m.role === "member" }),
        el("option", { value: "church_admin", text: "Church Admin", selected: m.role === "church_admin" })
      ]);
      const permsWrap = el("div", { class: "auth-perm-grid" });
      const permCheckboxes = {};
      state.allPermissions.forEach((perm) => {
        const cb = el("input", {
          type: "checkbox",
          checked: Array.isArray(m.permissions) && m.permissions.includes(perm)
        });
        permCheckboxes[perm] = cb;
        permsWrap.appendChild(
          el("label", { class: "auth-perm-item" }, [
            cb,
            el("span", { text: PERMISSION_LABELS[perm] || perm })
          ])
        );
      });
      permsWrap.hidden = roleSelect.value !== "church_admin";
      roleSelect.addEventListener("change", () => {
        permsWrap.hidden = roleSelect.value !== "church_admin";
      });
      const permSection = el("div", { class: "auth-sub-section" }, [
        el("h4", { text: "Role & Permissions (Super Admin Only)" }),
        roleSelect,
        permsWrap,
        el("button", {
          type: "button",
          class: "outline-button",
          style: "margin-top:10px;",
          text: "Update Role & Permissions",
          onclick: async () => {
            const chosen = Object.entries(permCheckboxes)
              .filter(([, cb]) => cb.checked)
              .map(([p]) => p);
            const res = await apiJson(`./api/admin/members/${encodeURIComponent(m.id)}/permissions`, {
              method: "POST",
              body: JSON.stringify({ role: roleSelect.value, permissions: chosen })
            });
            notifyToast(res.data.message || (res.ok ? "Updated" : "Failed"));
            if (res.ok) loadAdminMembers();
          }
        })
      ]);
      body.appendChild(permSection);
    }

    // Active Sessions
    const sessions = Array.isArray(data.activeSessions) ? data.activeSessions : [];
    body.appendChild(
      el("div", { class: "auth-sub-section" }, [
        el("h4", { text: `Active Sessions (${sessions.length})` }),
        sessions.length
          ? el(
              "div",
              { class: "auth-stack" },
              sessions.map((s) =>
                el("div", { class: "auth-item-row" }, [
                  el("div", { class: "auth-item-meta" }, [
                    el("div", { class: "auth-item-title", text: `${s.deviceLabel || "Device"} · ${s.os || ""}` }),
                    el("div", {
                      class: "auth-item-sub",
                      text: `IP: ${s.ip || "—"} · ${s.approxLocation || "—"} · Last active ${formatDateTime(s.lastActivityAt)}`
                    })
                  ])
                ])
              )
            )
          : el("p", { class: "auth-muted", text: "No active sessions." })
      ])
    );

    // Verification History
    const hist = Array.isArray(data.verificationHistory) ? data.verificationHistory : [];
    body.appendChild(
      el("div", { class: "auth-sub-section" }, [
        el("h4", { text: `Verification History (${hist.length})` }),
        hist.length
          ? el(
              "div",
              { class: "auth-stack" },
              hist.slice(0, 12).map((h) =>
                el("div", { class: "auth-item-row" }, [
                  el("div", { class: "auth-item-meta" }, [
                    el("div", {
                      class: "auth-item-title",
                      text: `${h.previousStatus || "—"} → ${h.newStatus || "—"}`
                    }),
                    el("div", {
                      class: "auth-item-sub",
                      text: `By ${h.actorMemberId || "system"} · ${formatDateTime(h.createdAt)}${h.reason ? ` · ${h.reason}` : ""}`
                    })
                  ])
                ])
              )
            )
          : el("p", { class: "auth-muted", text: "No verification history entries." })
      ])
    );
  }

  async function loadAdminNotifications() {
    const list = document.getElementById("adminNotificationsList");
    if (!list) return;
    const { ok, data } = await apiJson("./api/admin/notifications");
    clearNode(list);
    if (!ok || !Array.isArray(data.notifications) || !data.notifications.length) {
      list.appendChild(el("p", { class: "auth-muted", text: "No admin notifications." }));
      return;
    }
    data.notifications.slice(0, 20).forEach((n) => {
      list.appendChild(
        el("div", { class: `auth-item-row${n.readAt ? "" : " is-unread"}` }, [
          el("div", { class: "auth-item-meta" }, [
            el("div", { class: "auth-item-title", text: n.title || "Alert" }),
            el("div", { class: "auth-item-sub", text: n.message || "" }),
            el("div", { class: "auth-item-time", text: formatDateTime(n.createdAt) })
          ])
        ])
      );
    });
  }

  async function loadAdminSecurityEvents() {
    const list = document.getElementById("adminSecurityEventsList");
    if (!list) return;
    const { ok, data } = await apiJson("./api/admin/security-events");
    clearNode(list);
    if (!ok || !Array.isArray(data.events) || !data.events.length) {
      list.appendChild(el("p", { class: "auth-muted", text: "No security events recorded." }));
      return;
    }
    data.events.slice(0, 25).forEach((evt) => {
      list.appendChild(
        el("div", { class: "auth-item-row" }, [
          el("div", { class: "auth-item-meta" }, [
            el("div", { class: "auth-item-title" }, [
              el("span", { class: statusBadgeClass(evt.severity === "high" ? "HIGH" : evt.severity === "warning" ? "PENDING" : "INFO"), text: evt.type }),
              " ",
              evt.memberId ? el("span", { class: "auth-muted", text: evt.memberId }) : null
            ]),
            el("div", { class: "auth-item-sub", text: evt.message || "" }),
            el("div", {
              class: "auth-item-time",
              text: `${formatDateTime(evt.createdAt)}${evt.acknowledgedAt ? ` · Ack by ${evt.acknowledgedBy}` : ""}`
            })
          ]),
          !evt.acknowledgedAt
            ? el("button", {
                type: "button",
                class: "admin-btn-sm",
                text: "Acknowledge",
                onclick: async () => {
                  await apiJson(`./api/admin/security-events/${encodeURIComponent(evt.id)}/ack`, { method: "POST" });
                  loadAdminSecurityEvents();
                }
              })
            : null
        ])
      );
    });
  }

  async function loadAdminLogins() {
    const list = document.getElementById("adminLoginsList");
    const summary = document.getElementById("adminLoginsSummary");
    if (!list) return;

    const params = new URLSearchParams();
    const q = document.getElementById("adminLoginSearch")?.value.trim() || "";
    const outcome = document.getElementById("adminLoginOutcomeFilter")?.value || "";
    const role = document.getElementById("adminLoginRoleFilter")?.value || "";
    const deviceType = document.getElementById("adminLoginDeviceFilter")?.value || "";
    const dateFrom = document.getElementById("adminLoginDateFrom")?.value || "";
    const dateTo = document.getElementById("adminLoginDateTo")?.value || "";

    if (q) params.set("q", q);
    if (outcome) params.set("outcome", outcome);
    if (role) params.set("role", role);
    if (deviceType) params.set("deviceType", deviceType);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    params.set("page", String(state.loginsPage));
    params.set("pageSize", "25");

    const { ok, data } = await apiJson(`./api/admin/logins?${params.toString()}`);
    clearNode(list);
    if (!ok || !data.success) {
      list.appendChild(el("p", { class: "auth-muted", text: data.message || "Unable to load login history." }));
      return;
    }

    state.loginsTotal = Number(data.total) || 0;
    if (summary) summary.textContent = `${state.loginsTotal} event(s) · Page ${state.loginsPage}`;

    const rows = Array.isArray(data.logins) ? data.logins : [];
    if (!rows.length) {
      list.appendChild(el("p", { class: "auth-muted", text: "No matching login records." }));
      return;
    }

    rows.forEach((r) => {
      const pwLabel =
        r.passwordStatus === "env_managed"
          ? "Env Managed"
          : r.passwordStatus === "setup_required"
          ? "Setup Required"
          : r.passwordStatus === "set"
          ? "Password Set"
          : "None";
      const pwUpdated = r.passwordUpdatedAt ? ` (${formatDateTime(r.passwordUpdatedAt)})` : "";
      const mobileText = r.mobile ? r.mobile : r.attemptedIdentifierMasked || "—";

      list.appendChild(
        el("div", { class: "auth-item-row" }, [
          el("div", { class: "auth-item-meta" }, [
            el("div", { class: "auth-item-title" }, [
              el("span", { class: statusBadgeClass(r.outcome), text: String(r.outcome || "").toUpperCase() }),
              " ",
              `${r.memberName || r.attemptedIdentifierMasked || "Unknown"} `,
              r.memberId ? el("span", { class: "auth-muted", text: `(${r.memberId})` }) : null,
              r.role ? " " : null,
              r.role ? el("span", { class: "st-badge st-badge-gold", text: formatRole(r.role) }) : null,
              r.isNewDevice ? el("span", { class: "st-badge st-badge-warn", text: "NEW DEVICE" }) : null,
              r.suspicious ? el("span", { class: "st-badge st-badge-bad", text: "SUSPICIOUS" }) : null
            ]),
            el("div", {
              class: "auth-item-sub",
              text: `Mobile/ID: ${mobileText} · Auth: ${r.authMethod || "password"} · Password: ${pwLabel}${pwUpdated}`
            }),
            el("div", {
              class: "auth-item-sub",
              text: `${r.deviceLabel || r.deviceType || "Device"} · ${r.os || "OS"}${r.appVersion ? ` · App ${r.appVersion}` : ""} · IP: ${r.ip || "—"} · ${r.approxLocation || "—"}${r.failureCategory ? ` · Reason: ${r.failureCategory}` : ""}`
            }),
            el("div", { class: "auth-item-time", text: formatDateTime(r.createdAt) })
          ])
        ])
      );
    });
  }

  async function loadAdminSessions() {
    const list = document.getElementById("adminSessionsList");
    if (!list) return;
    const { ok, data } = await apiJson("./api/admin/sessions");
    clearNode(list);
    if (!ok || !Array.isArray(data.sessions) || !data.sessions.length) {
      list.appendChild(el("p", { class: "auth-muted", text: "No active sessions found." }));
      return;
    }
    data.sessions.forEach((s) => {
      const canEnd = !(s.role === "super_admin" && state.currentUser?.role !== "super_admin");
      const pwLabel =
        s.passwordStatus === "env_managed"
          ? "Env Managed"
          : s.passwordStatus === "setup_required"
          ? "Setup Required"
          : s.passwordStatus === "set" || s.hasPassword
          ? `Set${s.passwordUpdatedAt ? ` (${formatDateTime(s.passwordUpdatedAt)})` : ""}`
          : "None";
      list.appendChild(
        el("div", { class: "auth-item-row" }, [
          el("div", { class: "auth-item-meta" }, [
            el("div", { class: "auth-item-title" }, [
              `${s.memberName} (${s.memberId}) `,
              el("span", { class: "st-badge st-badge-gold", text: formatRole(s.role) }),
              s.current ? el("span", { class: "st-badge st-badge-ok", text: "This Session" }) : null
            ]),
            el("div", {
              class: "auth-item-sub",
              text: `Mobile: ${s.mobile || "—"} · Password: ${pwLabel}`
            }),
            el("div", {
              class: "auth-item-sub",
              text: `${s.deviceLabel || "Device"} · ${s.os || ""}${s.appVersion ? ` · App ${s.appVersion}` : ""} · IP: ${s.ip || "—"} · ${s.approxLocation || "—"} · Started ${formatDateTime(s.createdAt)} · Active ${formatDateTime(s.lastActivityAt)}`
            })
          ]),
          canEnd
            ? el("button", {
                type: "button",
                class: "admin-btn-sm admin-btn-danger",
                text: "Terminate",
                onclick: async () => {
                  const res = await apiJson(`./api/admin/sessions/${encodeURIComponent(s.sessionId)}/terminate`, {
                    method: "POST"
                  });
                  notifyToast(res.data.message || "Session ended");
                  loadAdminSessions();
                }
              })
            : null
        ])
      );
    });
  }

  async function loadAdminAuditLogs() {
    const list = document.getElementById("adminAuditLogsList");
    if (!list) return;
    const { ok, data } = await apiJson("./api/admin/audit-logs");
    clearNode(list);
    if (!ok || !Array.isArray(data.auditLogs) || !data.auditLogs.length) {
      list.appendChild(el("p", { class: "auth-muted", text: "No audit logs recorded." }));
      return;
    }
    data.auditLogs.slice(0, 80).forEach((entry) => {
      list.appendChild(
        el("div", { class: "auth-item-row" }, [
          el("div", { class: "auth-item-meta" }, [
            el("div", { class: "auth-item-title", text: `${entry.action || "action"} · ${entry.actorMemberId || "system"}` }),
            el("div", { class: "auth-item-sub", text: entry.summary || "" }),
            el("div", { class: "auth-item-time", text: formatDateTime(entry.createdAt) })
          ])
        ])
      );
    });
  }

  /* ---------- Excel / Google Sheets Import Preview & Commit ---------- */

  function clearImportPreviewUI() {
    state.activeImportPreview = null;
    const summaryEl = document.getElementById("adminImportSummary");
    const wrapEl = document.getElementById("adminImportPreviewTableWrap");
    const commitBar = document.getElementById("adminImportCommitBar");
    const commitBtn = document.getElementById("adminImportCommitBtn");
    const clearBtn = document.getElementById("adminImportClearBtn");
    const overwriteChk = document.getElementById("adminImportOverwriteChk");
    if (summaryEl) {
      clearNode(summaryEl);
      summaryEl.hidden = true;
    }
    if (wrapEl) {
      clearNode(wrapEl);
      wrapEl.hidden = true;
    }
    if (commitBar) commitBar.hidden = true;
    if (commitBtn) commitBtn.disabled = true;
    if (clearBtn) clearBtn.hidden = true;
    if (overwriteChk) overwriteChk.checked = false;
  }

  function renderImportPreview(preview) {
    state.activeImportPreview = preview;
    const summaryEl = document.getElementById("adminImportSummary");
    const wrapEl = document.getElementById("adminImportPreviewTableWrap");
    const commitBar = document.getElementById("adminImportCommitBar");
    const commitBtn = document.getElementById("adminImportCommitBtn");
    const clearBtn = document.getElementById("adminImportClearBtn");
    if (!summaryEl || !wrapEl) return;

    clearNode(summaryEl);
    summaryEl.appendChild(el("span", { class: "st-badge st-badge-muted", text: `Source: ${preview.source || "Sheet"}` }));
    summaryEl.appendChild(el("span", { class: "st-badge st-badge-muted", text: `Total: ${preview.totalRows || 0}` }));
    summaryEl.appendChild(el("span", { class: "st-badge st-badge-ok", text: `New: ${preview.newCount || 0}` }));
    summaryEl.appendChild(el("span", { class: "st-badge st-badge-warn", text: `Existing: ${preview.existingCount || 0}` }));
    if (preview.duplicateCount > 0) {
      summaryEl.appendChild(el("span", { class: "st-badge st-badge-bad", text: `Duplicates: ${preview.duplicateCount}` }));
    }
    if (preview.invalidCount > 0) {
      summaryEl.appendChild(el("span", { class: "st-badge st-badge-bad", text: `Invalid: ${preview.invalidCount}` }));
    }
    summaryEl.hidden = false;

    const rows = Array.isArray(preview.rows) ? preview.rows : [];
    const tbody = el("tbody");
    rows.slice(0, 200).forEach((r) => {
      const statusLabel = r.state === "new" ? "NEW" : r.state === "existing" ? "EXISTING" : r.state === "duplicate" ? "DUPLICATE" : "INVALID";
      const badgeCls =
        r.state === "new"
          ? "st-badge st-badge-ok"
          : r.state === "existing"
          ? "st-badge st-badge-warn"
          : "st-badge st-badge-bad";
      const notes = Array.isArray(r.errors) && r.errors.length ? r.errors.join("; ") : r.isExisting ? "Will skip unless overwrite is checked" : "Ready";
      tbody.appendChild(
        el("tr", null, [
          el("td", { text: String(r.rowNumber || "") }),
          el("td", { text: r.memberId || "—" }),
          el("td", { text: r.familyName || "—" }),
          el("td", { text: r.mobile || "—" }),
          el("td", { text: r.passwordValid ? "Valid (hashed)" : "Missing/Weak" }),
          el("td", null, el("span", { class: badgeCls, text: statusLabel })),
          el("td", { text: notes })
        ])
      );
    });

    const table = el("table", { class: "st-import-table" }, [
      el(
        "thead",
        null,
        el("tr", null, [
          el("th", { text: "Row" }),
          el("th", { text: "Member ID" }),
          el("th", { text: "Family Name" }),
          el("th", { text: "Mobile" }),
          el("th", { text: "Password" }),
          el("th", { text: "Status" }),
          el("th", { text: "Validation" })
        ])
      ),
      tbody
    ]);

    clearNode(wrapEl);
    wrapEl.appendChild(table);
    wrapEl.hidden = false;
    if (clearBtn) clearBtn.hidden = false;
    const canCommit = Number(preview.validCount) > 0;
    if (commitBar) commitBar.hidden = false;
    if (commitBtn) commitBtn.disabled = !canCommit;
  }

  /* ---------- Google Sheets Controls ---------- */

  function syncGoogleSheetsUI(snapshot) {
    const signedOutEl = document.getElementById("adminGoogleSheetsSignedOut");
    const connectedEl = document.getElementById("adminGoogleSheetsConnected");
    const emailEl = document.getElementById("adminGoogleUserEmail");
    const connected = Boolean(snapshot?.connected);
    if (signedOutEl) signedOutEl.hidden = connected;
    if (connectedEl) connectedEl.hidden = !connected;
    if (emailEl && connected) {
      emailEl.textContent = snapshot.email || snapshot.displayName || "Connected Google Account";
    }
  }

  async function refreshGoogleSpreadsheets() {
    if (!window.shalomGoogleSheets?.isConnected?.()) return;
    const select = document.getElementById("adminGoogleSheetSelect");
    const tabSelect = document.getElementById("adminGoogleTabSelect");
    if (!select) return;
    setBoxMessage("adminGoogleSheetsMsg", "");
    clearNode(select);
    select.appendChild(el("option", { value: "", text: "Loading spreadsheets..." }));
    if (tabSelect) {
      clearNode(tabSelect);
      tabSelect.appendChild(el("option", { value: "", text: "Select a tab..." }));
    }
    try {
      const data = await window.shalomGoogleSheets.listSpreadsheets();
      const files = Array.isArray(data.files) ? data.files : [];
      clearNode(select);
      if (!files.length) {
        select.appendChild(el("option", { value: "", text: "No Google Sheets found in Drive" }));
        return;
      }
      select.appendChild(el("option", { value: "", text: "Select a spreadsheet..." }));
      files.forEach((f) => {
        select.appendChild(el("option", { value: f.id, text: f.name || f.id }));
      });
    } catch (err) {
      clearNode(select);
      select.appendChild(el("option", { value: "", text: "Select a spreadsheet..." }));
      setBoxMessage("adminGoogleSheetsMsg", err?.message || "Could not load spreadsheets.");
    }
  }

  async function refreshGoogleSheetTabs(spreadsheetId) {
    const tabSelect = document.getElementById("adminGoogleTabSelect");
    if (!tabSelect) return;
    clearNode(tabSelect);
    if (!spreadsheetId) {
      tabSelect.appendChild(el("option", { value: "", text: "Select a tab..." }));
      return;
    }
    tabSelect.appendChild(el("option", { value: "", text: "Loading tabs..." }));
    try {
      const data = await window.shalomGoogleSheets.getTabs(spreadsheetId);
      const tabs = Array.isArray(data.tabs) ? data.tabs : [];
      clearNode(tabSelect);
      if (!tabs.length) {
        tabSelect.appendChild(el("option", { value: "", text: "No tabs found" }));
        return;
      }
      tabs.forEach((t) => {
        tabSelect.appendChild(el("option", { value: t.title, text: t.title }));
      });
    } catch (err) {
      clearNode(tabSelect);
      tabSelect.appendChild(el("option", { value: "", text: "Select a tab..." }));
      setBoxMessage("adminGoogleSheetsMsg", err?.message || "Could not load sheet tabs.");
    }
  }

  /* ---------- JSON Backups & Restore ---------- */

  async function loadAdminBackups() {
    const list = document.getElementById("adminBackupsList");
    if (!list || !hasPermission("super_admin")) return;
    const { ok, data } = await apiJson("./api/admin/backups");
    clearNode(list);
    if (!ok || !data.success) {
      list.appendChild(el("p", { class: "auth-muted", text: data.message || "Unable to load backups." }));
      return;
    }
    const backups = Array.isArray(data.backups) ? data.backups : [];
    if (!backups.length) {
      list.appendChild(el("p", { class: "auth-muted", text: "No snapshots yet. Click 'Create Backup Now' to save one." }));
      return;
    }
    backups.slice(0, 20).forEach((b) => {
      const kb = b.sizeBytes ? `${(b.sizeBytes / 1024).toFixed(1)} KB` : "";
      const shortHash = b.sha256 ? `SHA256: ${b.sha256.slice(0, 12)}…` : "";
      list.appendChild(
        el("div", { class: "auth-item-row" }, [
          el("div", { class: "auth-item-meta" }, [
            el("div", { class: "auth-item-title", text: b.fileName || "snapshot" }),
            el("div", {
              class: "auth-item-sub",
              text: `${formatDateTime(b.createdAt)}${b.fileCount ? ` · ${b.fileCount} file(s)` : ""}${kb ? ` · ${kb}` : ""}${shortHash ? ` · ${shortHash}` : ""}`
            })
          ]),
          el("div", { class: "auth-member-actions" }, [
            el("button", {
              type: "button",
              class: "admin-btn-sm",
              text: "Download",
              onclick: async () => {
                try {
                  const res = await authFetch(`./api/admin/backups/${encodeURIComponent(b.fileName)}/download`, {
                    method: "GET"
                  });
                  if (!res.ok) {
                    notifyToast("Backup download failed");
                    return;
                  }
                  const blob = await res.blob();
                  const blobUrl = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = blobUrl;
                  a.download = `${b.fileName}.json`;
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
                  notifyToast(`Downloaded ${b.fileName}`);
                } catch {
                  notifyToast("Unable to download backup");
                }
              }
            }),
            el("button", {
              type: "button",
              class: "admin-btn-sm admin-btn-danger",
              text: "Restore",
              onclick: async () => {
                const confirmed = window.confirm(
                  `Restore accounts and auth state from "${b.fileName}"?\n\nIntegrity will be verified and a safety backup of the current live files will be created first.`
                );
                if (!confirmed) return;
                setBoxMessage("adminBackupsMsg", "");
                const res = await apiJson("./api/admin/backups/restore", {
                  method: "POST",
                  body: JSON.stringify({ fileName: b.fileName })
                });
                setBoxMessage("adminBackupsMsg", res.data.message || (res.ok ? "Backup restored." : "Restore failed."), res.ok ? "ok" : "error");
                if (res.ok) {
                  loadAdminBackups();
                  loadAdminMembers();
                }
              }
            })
          ])
        ])
      );
    });
  }

  /* ---------- Family Devices & Limit ---------- */

  async function loadAdminDevices() {
    const list = document.getElementById("adminDevicesList");
    const limitWrap = document.getElementById("adminDeviceLimitWrap");
    const limitInput = document.getElementById("adminDeviceLimitInput");
    if (!list || !hasPermission("sessions.manage")) return;
    if (limitWrap) limitWrap.hidden = !hasPermission("super_admin");
    const { ok, data } = await apiJson("./api/admin/devices");
    clearNode(list);
    if (!ok || !data.success) {
      list.appendChild(el("p", { class: "auth-muted", text: data.message || "Unable to load devices." }));
      return;
    }
    if (limitInput && data.maxDevicesPerFamily) {
      limitInput.value = String(data.maxDevicesPerFamily);
    }
    const devices = Array.isArray(data.devices) ? data.devices : [];
    if (!devices.length) {
      list.appendChild(el("p", { class: "auth-muted", text: "No devices registered yet." }));
      return;
    }
    devices.forEach((d) => {
      const isRevoked = Boolean(d.revokedAt);
      const canRevoke = !isRevoked && !(d.role === "super_admin" && state.currentUser?.role !== "super_admin");
      list.appendChild(
        el("div", { class: "auth-item-row" }, [
          el("div", { class: "auth-item-meta" }, [
            el("div", { class: "auth-item-title" }, [
              `${d.familyName || "Account"} (${d.memberId || "—"}) `,
              el("span", { class: "st-badge st-badge-muted", text: d.deviceLabel || "Device" }),
              " ",
              el("span", { class: isRevoked ? "st-badge st-badge-bad" : "st-badge st-badge-ok", text: isRevoked ? "REVOKED" : "ACTIVE" })
            ]),
            el("div", {
              class: "auth-item-sub",
              text: `${d.os || "OS"} · ${d.deviceType || "Device"} · First seen: ${formatDateTime(d.firstSeenAt)} · Last seen: ${formatDateTime(d.lastSeenAt)} · Active sessions: ${d.activeSessions || 0}${isRevoked ? ` · Revoked by ${d.revokedBy || "admin"}` : ""}`
            })
          ]),
          canRevoke
            ? el("button", {
                type: "button",
                class: "admin-btn-sm admin-btn-danger",
                text: "Revoke Device",
                onclick: async () => {
                  if (!window.confirm(`Revoke device "${d.deviceLabel}" for ${d.memberId}? All active sessions on this device will end immediately.`)) return;
                  const res = await apiJson(`./api/admin/devices/${encodeURIComponent(d.id)}/revoke`, {
                    method: "POST",
                    body: JSON.stringify({ reason: "Revoked from Admin Dashboard" })
                  });
                  setBoxMessage("adminDevicesMsg", res.data.message || (res.ok ? "Device revoked." : "Failed."), res.ok ? "ok" : "error");
                  if (res.ok) {
                    loadAdminDevices();
                    loadAdminSessions();
                  }
                }
              })
            : null
        ])
      );
    });
  }

  /* ---------- Protected Sermon Uploads ---------- */

  async function loadAdminSermons() {
    const list = document.getElementById("adminSermonsList");
    if (!list || !hasPermission("videos.manage")) return;
    const { ok, data } = await apiJson("./api/sermons?includeUnpublished=1");
    clearNode(list);
    if (!ok || !data.success) {
      list.appendChild(el("p", { class: "auth-muted", text: data.message || "Unable to load protected sermons." }));
      return;
    }
    const sermons = Array.isArray(data.sermons) ? data.sermons : [];
    if (!sermons.length) {
      list.appendChild(el("p", { class: "auth-muted", text: "No protected sermons uploaded yet." }));
      return;
    }
    sermons.forEach((s) => {
      const actions = [
        el("button", {
          type: "button",
          class: s.isPublished ? "admin-btn-sm" : "admin-btn-sm admin-btn-ok",
          text: s.isPublished ? "Unpublish" : "Publish",
          onclick: async () => {
            const action = s.isPublished ? "unpublish" : "publish";
            const res = await apiJson(`./api/admin/sermons/${encodeURIComponent(s.id)}/${action}`, { method: "POST" });
            notifyToast(res.ok ? `Sermon ${s.isPublished ? "unpublished" : "published"}` : res.data.message || "Action failed");
            if (res.ok) loadAdminSermons();
          }
        }),
        el("button", {
          type: "button",
          class: "admin-btn-sm admin-btn-danger",
          text: "Delete",
          onclick: async () => {
            if (!window.confirm(`Delete protected sermon "${s.title}"? This removes the uploaded file.`)) return;
            const res = await apiJson(`./api/admin/sermons/${encodeURIComponent(s.id)}`, { method: "DELETE" });
            notifyToast(res.ok ? "Sermon deleted" : res.data.message || "Delete failed");
            if (res.ok) loadAdminSermons();
          }
        })
      ];
      list.appendChild(
        el("div", { class: "auth-item-row" }, [
          el("div", { class: "auth-item-meta" }, [
            el("div", { class: "auth-item-title" }, [
              `${s.title} `,
              el("span", { class: s.isPublished ? "st-badge st-badge-ok" : "st-badge st-badge-warn", text: s.isPublished ? "PUBLISHED" : "DRAFT" }),
              s.category ? " " : null,
              s.category ? el("span", { class: "st-badge st-badge-muted", text: s.category }) : null
            ]),
            el("div", {
              class: "auth-item-sub",
              text: `${s.preacher ? `${s.preacher} · ` : ""}${s.sermonDate || ""} · ${s.hasProtectedFile ? "Protected Stream Ready" : "No file attached"}`
            })
          ]),
          el("div", { class: "auth-member-actions" }, actions)
        ])
      );
    });
  }

  function formatApkSize(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return "0 MB";
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  async function loadAdminAppUpdates() {
    const activeBox = document.getElementById("adminActiveApkCard");
    const list = document.getElementById("adminApkReleasesList");
    const minInput = document.getElementById("adminApkMinSupportedInput");
    const certEl = document.getElementById("adminApkPinnedCertValue");
    if (!list) return;

    const { ok, data } = await apiJson("./api/admin/app-updates");
    clearNode(list);
    if (activeBox) clearNode(activeBox);

    if (!ok || !data.success) {
      list.appendChild(el("p", { class: "auth-muted", text: data.message || "Unable to load APK releases." }));
      return;
    }

    if (minInput) minInput.value = String(data.minimumSupportedVersionCode || 1);
    if (certEl) {
      certEl.textContent = data.pinnedCertSha256Formatted
        ? data.pinnedCertSha256Formatted
        : "Not pinned yet (will auto-pin on first verified signed APK upload)";
    }

    const releases = Array.isArray(data.releases) ? data.releases : [];
    const active = releases.find((r) => r.isActive) || null;

    if (activeBox) {
      if (!active) {
        activeBox.appendChild(
          el("p", { class: "auth-muted", style: "margin:0;", text: "No APK release is currently published. Upload a signed release APK below to enable automatic update notifications." })
        );
      } else {
        activeBox.appendChild(
          el("div", { class: "auth-member-card", style: "margin:0;" }, [
            el("div", { class: "auth-member-info" }, [
              el("div", { class: "auth-member-title" }, [
                `v${active.versionName} (Build ${active.versionCode}) `,
                el("span", { class: "st-badge st-badge-ok", text: "LIVE" }),
                " ",
                el("span", {
                  class: active.isMandatory ? "st-badge st-badge-bad" : "st-badge st-badge-gold",
                  text: active.isMandatory ? "MANDATORY" : "OPTIONAL"
                }),
                " ",
                el("span", { class: "st-badge st-badge-muted", text: `Min Build ${data.minimumSupportedVersionCode}` })
              ]),
              el("div", {
                class: "auth-item-sub",
                text: `${formatApkSize(active.fileSize)} · Published ${formatDateTime(active.publishedAt)} · Scheme: ${active.signingScheme || "—"}`
              }),
              el("div", {
                class: "auth-item-sub",
                text: `SHA-256: ${active.sha256 ? `${active.sha256.slice(0, 20)}…${active.sha256.slice(-10)}` : "—"}`
              }),
              active.releaseNotes
                ? el("div", { class: "auth-item-sub", style: "margin-top:4px;white-space:pre-line;", text: active.releaseNotes })
                : null
            ])
          ])
        );
      }
    }

    if (!releases.length) {
      list.appendChild(el("p", { class: "auth-muted", text: "No APK releases uploaded yet." }));
      return;
    }

    releases.forEach((r) => {
      const actions = [];
      if (!r.isActive) {
        if (r.status === "published") {
          actions.push(
            el("button", {
              type: "button",
              class: "admin-btn-sm admin-btn-ok",
              text: "Roll Back Here",
              onclick: async () => {
                if (!window.confirm(`Roll back the active APK release to v${r.versionName} (build ${r.versionCode})?`)) return;
                const res = await apiJson(`./api/admin/app-updates/${encodeURIComponent(r.id)}/rollback`, { method: "POST" });
                setBoxMessage("adminApkMsg", res.data.message || (res.ok ? "Rolled back." : "Rollback failed."), res.ok ? "ok" : "error");
                if (res.ok) {
                  loadAdminAppUpdates();
                  window.shalomAppUpdater?.checkForUpdates({ force: true });
                }
              }
            })
          );
        } else {
          actions.push(
            el("button", {
              type: "button",
              class: "admin-btn-sm admin-btn-ok",
              text: "Publish",
              onclick: async () => {
                const res = await apiJson(`./api/admin/app-updates/${encodeURIComponent(r.id)}/publish`, { method: "POST" });
                setBoxMessage("adminApkMsg", res.data.message || (res.ok ? "Published." : "Publish failed."), res.ok ? "ok" : "error");
                if (res.ok) {
                  loadAdminAppUpdates();
                  window.shalomAppUpdater?.checkForUpdates({ force: true });
                }
              }
            })
          );
        }
      }

      actions.push(
        el("button", {
          type: "button",
          class: "admin-btn-sm",
          text: r.isMandatory ? "Make Optional" : "Make Mandatory",
          onclick: async () => {
            const res = await apiJson(`./api/admin/app-updates/${encodeURIComponent(r.id)}`, {
              method: "PUT",
              body: JSON.stringify({
                isMandatory: !r.isMandatory,
                ...(!r.isMandatory ? { minSupportedVersionCode: r.versionCode } : {})
              })
            });
            setBoxMessage("adminApkMsg", res.data.message || (res.ok ? "Updated." : "Failed."), res.ok ? "ok" : "error");
            if (res.ok) {
              loadAdminAppUpdates();
              window.shalomAppUpdater?.checkForUpdates({ force: true });
            }
          }
        })
      );

      if (!r.isActive) {
        actions.push(
          el("button", {
            type: "button",
            class: "admin-btn-sm admin-btn-danger",
            text: "Delete",
            onclick: async () => {
              if (!window.confirm(`Delete APK release v${r.versionName} (build ${r.versionCode}) from server storage?`)) return;
              const res = await apiJson(`./api/admin/app-updates/${encodeURIComponent(r.id)}`, { method: "DELETE" });
              setBoxMessage("adminApkMsg", res.data.message || (res.ok ? "Deleted." : "Failed."), res.ok ? "ok" : "error");
              if (res.ok) loadAdminAppUpdates();
            }
          })
        );
      }

      list.appendChild(
        el("div", { class: "auth-member-card" }, [
          el("div", { class: "auth-member-info" }, [
            el("div", { class: "auth-member-title" }, [
              `v${r.versionName} (Build ${r.versionCode}) `,
              r.isActive
                ? el("span", { class: "st-badge st-badge-ok", text: "ACTIVE" })
                : el("span", { class: "st-badge st-badge-muted", text: r.status.toUpperCase() }),
              " ",
              el("span", {
                class: r.isMandatory ? "st-badge st-badge-bad" : "st-badge st-badge-gold",
                text: r.isMandatory ? "MANDATORY" : "OPTIONAL"
              }),
              " ",
              el("span", {
                class: r.signatureVerified ? "st-badge st-badge-ok" : "st-badge st-badge-warn",
                text: r.signatureVerified ? `${(r.signingScheme || "v2").toUpperCase()} VERIFIED` : `${(r.signingScheme || "v1").toUpperCase()} CERT`
              })
            ]),
            el("div", {
              class: "auth-item-sub",
              text: `${formatApkSize(r.fileSize)} · Min Build ${r.minSupportedVersionCode} · ${formatDateTime(r.publishedAt || r.createdAt)} · By ${r.uploadedBy || "Admin"}`
            }),
            el("div", {
              class: "auth-item-sub",
              text: `SHA-256: ${r.sha256 ? `${r.sha256.slice(0, 18)}…${r.sha256.slice(-8)}` : "—"} · Cert: ${r.certSha256 ? `${r.certSha256.slice(0, 16)}…` : "—"}`
            }),
            r.releaseNotes
              ? el("div", { class: "auth-item-sub", style: "white-space:pre-line;", text: r.releaseNotes })
              : null
          ]),
          el("div", { class: "auth-member-actions" }, actions)
        ])
      );
    });
  }

  function bindAdminEvents() {
    document.getElementById("adminNavLibraryBtn")?.addEventListener("click", () => switchAdminSection("library"));
    document.getElementById("adminNavMembersBtn")?.addEventListener("click", () => switchAdminSection("members"));
    document.getElementById("adminNavMonitoringBtn")?.addEventListener("click", () => switchAdminSection("monitoring"));
    document.getElementById("adminNavSessionsBtn")?.addEventListener("click", () => switchAdminSection("sessions"));
    document.getElementById("adminNavUpdatesBtn")?.addEventListener("click", () => switchAdminSection("updates"));
    document.getElementById("adminNavAuditBtn")?.addEventListener("click", () => switchAdminSection("audit"));

    document.getElementById("adminMemberFilterBtn")?.addEventListener("click", () => {
      state.membersPage = 1;
      loadAdminMembers();
    });
    document.getElementById("adminMembersPrevBtn")?.addEventListener("click", () => {
      if (state.membersPage > 1) {
        state.membersPage -= 1;
        loadAdminMembers();
      }
    });
    document.getElementById("adminMembersNextBtn")?.addEventListener("click", () => {
      if (state.membersPage * 25 < state.membersTotal) {
        state.membersPage += 1;
        loadAdminMembers();
      }
    });

    async function downloadAuthedXlsx(url, method, fallbackName) {
      try {
        const res = await fetch(url, {
          method,
          credentials: "same-origin",
          headers: {
            "X-Requested-With": "ShalomTabernacle",
            ...(state.accessToken ? { Authorization: `Bearer ${state.accessToken}` } : {})
          }
        });
        if (!res.ok) {
          let msg = "Excel download failed.";
          try {
            const errJson = await res.json();
            if (errJson?.message) msg = errJson.message;
          } catch {}
          notifyToast(msg);
          return;
        }
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = fallbackName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
        notifyToast(`Downloaded ${fallbackName}`);
      } catch {
        notifyToast("Unable to download Excel sheet.");
      }
    }

    document.getElementById("adminExportMembersXlsxBtn")?.addEventListener("click", () => {
      downloadAuthedXlsx("./api/admin/members/export-xlsx", "GET", "shalom-tabernacle-members.xlsx");
    });
    document.getElementById("adminDownloadCredsXlsxBtn")?.addEventListener("click", () => {
      downloadAuthedXlsx("./api/admin/members/download-credentials-xlsx", "GET", "shalom-tabernacle-credentials.xlsx");
    });
    document.getElementById("adminGenerateCredsXlsxBtn")?.addEventListener("click", async () => {
      await downloadAuthedXlsx("./api/admin/members/generate-credentials-xlsx", "POST", "shalom-tabernacle-credentials.xlsx");
      loadAdminMembers();
    });

    document.getElementById("adminLoginFilterBtn")?.addEventListener("click", () => {
      state.loginsPage = 1;
      loadAdminLogins();
    });
    document.getElementById("adminLoginsPrevBtn")?.addEventListener("click", () => {
      if (state.loginsPage > 1) {
        state.loginsPage -= 1;
        loadAdminLogins();
      }
    });
    document.getElementById("adminLoginsNextBtn")?.addEventListener("click", () => {
      if (state.loginsPage * 25 < state.loginsTotal) {
        state.loginsPage += 1;
        loadAdminLogins();
      }
    });

    document.getElementById("adminMarkNotifReadBtn")?.addEventListener("click", async () => {
      await apiJson("./api/admin/notifications/read", { method: "POST" });
      loadAdminNotifications();
      loadAdminOverview();
    });

    document.getElementById("adminRefreshSessionsBtn")?.addEventListener("click", loadAdminSessions);
    document.getElementById("adminRefreshDevicesBtn")?.addEventListener("click", loadAdminDevices);
    document.getElementById("adminSaveDeviceLimitBtn")?.addEventListener("click", async () => {
      setBoxMessage("adminDevicesMsg", "");
      const val = Number(document.getElementById("adminDeviceLimitInput")?.value);
      const { ok, data } = await apiJson("./api/admin/config/device-limit", {
        method: "POST",
        body: JSON.stringify({ maxDevicesPerFamily: val })
      });
      setBoxMessage("adminDevicesMsg", data.message || (ok ? "Saved." : "Invalid limit."), ok ? "ok" : "error");
      if (ok) loadAdminDevices();
    });
    document.getElementById("adminRefreshAuditBtn")?.addEventListener("click", loadAdminAuditLogs);

    const createWrap = document.getElementById("adminCreateMemberWrap");
    if (createWrap) bindPasswordToggles(createWrap);

    document.getElementById("adminCreateMemberForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("adminCreateMemberMsg", "");
      const payload = {
        fullName: document.getElementById("adminNewMemberName")?.value.trim() || "",
        mobile: document.getElementById("adminNewMemberMobile")?.value.trim() || "",
        memberId: document.getElementById("adminNewMemberId")?.value.trim() || "",
        password: document.getElementById("adminNewMemberPassword")?.value || "",
        email: document.getElementById("adminNewMemberEmail")?.value.trim() || "",
        familyInfo: document.getElementById("adminNewMemberFamily")?.value.trim() || "",
        status: document.getElementById("adminNewMemberStatus")?.value || "APPROVED",
        adminNotes: document.getElementById("adminNewMemberNotes")?.value.trim() || ""
      };
      const roleEl = document.getElementById("adminNewMemberRole");
      if (hasPermission("super_admin") && roleEl) {
        payload.role = roleEl.value;
      }

      const { ok, data } = await apiJson("./api/admin/members", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      if (ok && data.success) {
        event.target.reset();
        setBoxMessage("adminCreateMemberMsg", data.message || "Member created.", "ok");
        if (data.passwordAssigned) {
          notifyToast(`Created ${data.member?.memberId || ""} — ready to sign in!`);
        } else {
          showSecretCodeModal(
            "Member Created — One-Time Setup Code",
            data.member?.memberId || "",
            data.setupCode || "",
            "Share this Member ID and one-time setup code privately so the member can set their password. This code is shown only once."
          );
        }
        loadAdminMembers();
        loadAdminOverview();
      } else {
        setBoxMessage("adminCreateMemberMsg", data.message || "Could not create member.");
      }
    });

    // Modals close & copy
    document.getElementById("authSecretModalCloseBtn")?.addEventListener("click", () => {
      const m = document.getElementById("authSecretCodeModal");
      if (m) m.hidden = true;
    });
    document.getElementById("authSecretModalCopyBtn")?.addEventListener("click", () => {
      const id = document.getElementById("authSecretModalMemberId")?.textContent || "";
      const code = document.getElementById("authSecretModalCode")?.textContent || "";
      copyToClipboard(`Member ID: ${id}\nCode: ${code}`, "Member ID & Code");
    });
    document.getElementById("adminMemberDetailCloseBtn")?.addEventListener("click", () => {
      const m = document.getElementById("adminMemberDetailModal");
      if (m) m.hidden = true;
    });

    // Excel Family Import (.xlsx / .xls)
    document.getElementById("adminImportClearBtn")?.addEventListener("click", () => {
      clearImportPreviewUI();
      setBoxMessage("adminImportMsg", "");
      const input = document.getElementById("adminImportFileInput");
      if (input) input.value = "";
    });

    document.getElementById("adminImportPreviewBtn")?.addEventListener("click", async () => {
      setBoxMessage("adminImportMsg", "");
      const fileInput = document.getElementById("adminImportFileInput");
      const file = fileInput?.files?.[0];
      if (!file) {
        setBoxMessage("adminImportMsg", "Please select an .xlsx or .xls file first.");
        return;
      }
      const formData = new FormData();
      formData.append("file", file);
      const btn = document.getElementById("adminImportPreviewBtn");
      if (btn) btn.disabled = true;
      const { ok, data } = await apiJson("./api/admin/members/import-excel/preview", {
        method: "POST",
        body: formData
      });
      if (btn) btn.disabled = false;
      if (ok && data.success && data.preview) {
        renderImportPreview(data.preview);
        setBoxMessage(
          "adminImportMsg",
          `Preview ready (${data.preview.validCount} valid, ${data.preview.duplicateCount} duplicate, ${data.preview.invalidCount} invalid). Review below before confirming.`,
          "ok"
        );
      } else {
        clearImportPreviewUI();
        setBoxMessage("adminImportMsg", data.message || "Could not preview Excel file.");
      }
    });

    document.getElementById("adminImportCommitBtn")?.addEventListener("click", async () => {
      const preview = state.activeImportPreview;
      if (!preview?.previewId) {
        setBoxMessage("adminImportMsg", "Please preview a spreadsheet first.");
        return;
      }
      const overwriteExisting = Boolean(document.getElementById("adminImportOverwriteChk")?.checked);
      const btn = document.getElementById("adminImportCommitBtn");
      if (btn) btn.disabled = true;
      const { ok, data } = await apiJson("./api/admin/members/import-excel/commit", {
        method: "POST",
        body: JSON.stringify({ previewId: preview.previewId, overwriteExisting })
      });
      if (btn) btn.disabled = false;
      if (ok && data.success) {
        clearImportPreviewUI();
        const input = document.getElementById("adminImportFileInput");
        if (input) input.value = "";
        setBoxMessage("adminImportMsg", data.message || "Import complete.", "ok");
        notifyToast(data.message || "Family import complete");
        loadAdminMembers();
        loadAdminOverview();
        if (hasPermission("super_admin")) loadAdminBackups();
      } else {
        setBoxMessage("adminImportMsg", data.message || "Import failed.");
      }
    });

    // Google Sheets Integration (client-side Firebase Auth popup, in-memory token only)
    const gsConnectCheck = () => {
      if (window.shalomGoogleSheets && typeof window.shalomGoogleSheets.onChange === "function") {
        window.shalomGoogleSheets.onChange(syncGoogleSheetsUI);
        return true;
      }
      return false;
    };
    if (!gsConnectCheck()) {
      window.addEventListener("load", () => gsConnectCheck(), { once: true });
    }

    document.getElementById("adminGoogleSignInBtn")?.addEventListener("click", async () => {
      setBoxMessage("adminGoogleSheetsMsg", "");
      if (!window.shalomGoogleSheets) {
        setBoxMessage("adminGoogleSheetsMsg", "Google Sheets module is still loading. Please try again.");
        return;
      }
      const btn = document.getElementById("adminGoogleSignInBtn");
      if (btn) btn.disabled = true;
      try {
        await window.shalomGoogleSheets.signIn();
        await refreshGoogleSpreadsheets();
        notifyToast("Google Sheets connected");
      } catch (err) {
        setBoxMessage("adminGoogleSheetsMsg", err?.message || "Google Sign-In was cancelled or blocked. Allow pop-ups and try again.");
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById("adminGoogleDisconnectBtn")?.addEventListener("click", async () => {
      if (window.shalomGoogleSheets) await window.shalomGoogleSheets.signOut();
      setBoxMessage("adminGoogleSheetsMsg", "Disconnected from Google Sheets.", "ok");
    });

    document.getElementById("adminGoogleRefreshListsBtn")?.addEventListener("click", refreshGoogleSpreadsheets);

    document.getElementById("adminGoogleSheetSelect")?.addEventListener("change", (event) => {
      refreshGoogleSheetTabs(event.target.value);
    });

    document.getElementById("adminGooglePreviewImportBtn")?.addEventListener("click", async () => {
      setBoxMessage("adminGoogleSheetsMsg", "");
      const sheetSel = document.getElementById("adminGoogleSheetSelect");
      const tabSel = document.getElementById("adminGoogleTabSelect");
      const spreadsheetId = sheetSel?.value || "";
      const tabName = tabSel?.value || "";
      if (!spreadsheetId || !tabName) {
        setBoxMessage("adminGoogleSheetsMsg", "Please select both a spreadsheet and a sheet tab.");
        return;
      }
      const sheetTitle = sheetSel?.options[sheetSel.selectedIndex]?.text || spreadsheetId;
      try {
        const readRes = await window.shalomGoogleSheets.readTab(spreadsheetId, tabName);
        const rows = Array.isArray(readRes.rows) ? readRes.rows : [];
        if (!rows.length) {
          setBoxMessage("adminGoogleSheetsMsg", "No data rows found in the selected tab.");
          return;
        }
        const { ok, data } = await apiJson("./api/admin/members/import-excel/preview", {
          method: "POST",
          body: JSON.stringify({ rows, source: `Google Sheet: ${sheetTitle} / ${tabName}` })
        });
        if (ok && data.success && data.preview) {
          renderImportPreview(data.preview);
          setBoxMessage("adminGoogleSheetsMsg", `Loaded ${rows.length} row(s) into the preview table above. Review and confirm import.`, "ok");
          document.getElementById("adminExcelImportWrap")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } else {
          setBoxMessage("adminGoogleSheetsMsg", data.message || "Could not validate Google Sheet rows.");
        }
      } catch (err) {
        setBoxMessage("adminGoogleSheetsMsg", err?.message || "Could not read Google Sheet.");
      }
    });

    document.getElementById("adminGoogleExportRosterBtn")?.addEventListener("click", async () => {
      setBoxMessage("adminGoogleSheetsMsg", "");
      const sheetSel = document.getElementById("adminGoogleSheetSelect");
      const tabSel = document.getElementById("adminGoogleTabSelect");
      const spreadsheetId = sheetSel?.value || "";
      const tabName = tabSel?.value || "";
      if (!spreadsheetId || !tabName) {
        setBoxMessage("adminGoogleSheetsMsg", "Please select both a spreadsheet and a sheet tab first.");
        return;
      }
      const sheetTitle = sheetSel?.options[sheetSel.selectedIndex]?.text || spreadsheetId;
      const confirmed = window.confirm(
        `Export the family roster (Member ID, Family Name, Mobile, Email, Family Details, Role, Status, Blocked, Last Login) to:\n\nSpreadsheet: "${sheetTitle}"\nTab: "${tabName}"\n\nExisting cells starting at A1 will be overwritten. Passwords and password hashes are NEVER exported. Continue?`
      );
      if (!confirmed) return;
      try {
        const res = await window.shalomGoogleSheets.exportFamiliesToSheet(spreadsheetId, tabName);
        setBoxMessage("adminGoogleSheetsMsg", res.message || "Exported family roster.", "ok");
        notifyToast(res.message || "Exported to Google Sheet");
      } catch (err) {
        setBoxMessage("adminGoogleSheetsMsg", err?.message || "Could not export to Google Sheet.");
      }
    });

    // JSON Backups & Restore (Super Admin)
    document.getElementById("adminRefreshBackupsBtn")?.addEventListener("click", loadAdminBackups);
    document.getElementById("adminCreateBackupBtn")?.addEventListener("click", async () => {
      setBoxMessage("adminBackupsMsg", "");
      const btn = document.getElementById("adminCreateBackupBtn");
      if (btn) btn.disabled = true;
      const { ok, data } = await apiJson("./api/admin/backups", { method: "POST" });
      if (btn) btn.disabled = false;
      setBoxMessage("adminBackupsMsg", data.message || (ok ? "Backup created." : "Backup failed."), ok ? "ok" : "error");
      if (ok) loadAdminBackups();
    });

    // Protected Sermon Upload
    document.getElementById("adminRefreshSermonsBtn")?.addEventListener("click", loadAdminSermons);
    document.getElementById("adminSermonUploadForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("adminSermonUploadMsg", "");
      const fileInput = document.getElementById("adminSermonFileInput");
      const file = fileInput?.files?.[0];
      if (!file) {
        setBoxMessage("adminSermonUploadMsg", "Please choose a video or audio file.");
        return;
      }
      const formData = new FormData();
      formData.append("file", file);
      formData.append("title", document.getElementById("adminSermonTitle")?.value.trim() || "");
      formData.append("category", document.getElementById("adminSermonCategory")?.value.trim() || "General");
      formData.append("preacher", document.getElementById("adminSermonPreacher")?.value.trim() || "");
      formData.append("description", document.getElementById("adminSermonDesc")?.value.trim() || "");
      formData.append("isPublished", document.getElementById("adminSermonPublishedChk")?.checked ? "true" : "false");

      const btn = document.getElementById("adminSermonUploadBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Uploading...";
      }
      const { ok, data } = await apiJson("./api/admin/sermons/upload", {
        method: "POST",
        body: formData
      });
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Upload Protected Sermon";
      }
      if (ok && data.success) {
        event.target.reset();
        setBoxMessage("adminSermonUploadMsg", `Uploaded "${data.sermon?.title || "sermon"}" to protected storage.`, "ok");
        notifyToast("Protected sermon uploaded");
        loadAdminSermons();
      } else {
        setBoxMessage("adminSermonUploadMsg", data.message || "Could not upload sermon.");
      }
    });

    // Android APK Release Management (Super Admin only)
    document.getElementById("adminRefreshApkBtn")?.addEventListener("click", loadAdminAppUpdates);
    document.getElementById("adminApkSavePolicyBtn")?.addEventListener("click", async () => {
      setBoxMessage("adminApkMsg", "");
      const minCode = Number(document.getElementById("adminApkMinSupportedInput")?.value);
      const { ok, data } = await apiJson("./api/admin/app-updates/policy", {
        method: "PUT",
        body: JSON.stringify({ minimumSupportedVersionCode: minCode })
      });
      setBoxMessage("adminApkMsg", data.message || (ok ? "Policy updated." : "Could not save policy."), ok ? "ok" : "error");
      if (ok) {
        loadAdminAppUpdates();
        window.shalomAppUpdater?.checkForUpdates({ force: true });
      }
    });

    document.getElementById("adminApkUploadForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("adminApkUploadMsg", "");
      const fileInput = document.getElementById("adminApkFileInput");
      const file = fileInput?.files?.[0];
      if (!file) {
        setBoxMessage("adminApkUploadMsg", "Please choose a signed .apk file.");
        return;
      }
      const fd = new FormData();
      fd.append("file", file);
      const vName = document.getElementById("adminApkVersionName")?.value.trim() || "";
      const vCode = document.getElementById("adminApkVersionCode")?.value.trim() || "";
      const minSup = document.getElementById("adminApkMinVersionCode")?.value.trim() || "";
      if (vName) fd.append("versionName", vName);
      if (vCode) fd.append("versionCode", vCode);
      if (minSup) fd.append("minSupportedVersionCode", minSup);
      fd.append("releaseNotes", document.getElementById("adminApkReleaseNotes")?.value.trim() || "");
      fd.append("isMandatory", document.getElementById("adminApkMandatoryChk")?.checked ? "true" : "false");
      fd.append("publishNow", document.getElementById("adminApkPublishNowChk")?.checked ? "true" : "false");

      const btn = document.getElementById("adminApkUploadBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Verifying & Uploading...";
      }
      const { ok, data } = await apiJson("./api/admin/app-updates/upload", {
        method: "POST",
        body: fd
      });
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Upload & Verify Signed APK";
      }
      if (ok && data.success) {
        event.target.reset();
        setBoxMessage("adminApkUploadMsg", data.message || "APK verified and saved.", "ok");
        notifyToast(data.message || "APK uploaded");
        loadAdminAppUpdates();
        window.shalomAppUpdater?.checkForUpdates({ force: true });
      } else {
        setBoxMessage("adminApkUploadMsg", data.message || "APK verification failed.");
      }
    });
  }

  /* ---------- Lifecycle ---------- */

  async function logout() {
    try {
      const native = isNativeAndroid();
      const storedRt = native ? await secureStoreGet(NATIVE_RT_KEY) : null;
      await fetch(getApiUrl("api/auth/logout"), {
        method: "POST",
        credentials: native ? "omit" : "same-origin",
        headers: {
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
          ...(native ? { "X-Client-Platform": "android", "Content-Type": "application/json" } : {}),
          ...(state.accessToken ? { Authorization: `Bearer ${state.accessToken}` } : {})
        },
        body: native ? JSON.stringify({ clientPlatform: "android", refreshToken: storedRt || "" }) : undefined
      });
    } catch {}
    await secureStoreRemove(NATIVE_RT_KEY);
    clearSessionState();
    showGateScreen(state.needsSetup ? "setup" : "login");
    notifyToast("Signed out");
  }

  async function logoutAllDevices() {
    try {
      const { ok, data } = await apiJson("./api/auth/logout-all", { method: "POST" });
      if (ok && data.success) {
        notifyToast(data.message || "Signed out from all devices");
      }
    } catch {}
    await secureStoreRemove(NATIVE_RT_KEY);
    clearSessionState();
    showGateScreen(state.needsSetup ? "setup" : "login");
  }

  async function init(options = {}) {
    if (options.onAuthenticated) state.onAuthenticatedCallbacks.push(options.onAuthenticated);
    if (options.onLogout) state.onLogoutCallbacks.push(options.onLogout);
    if (options.onAuthChange) state.onAuthChangeCallbacks.push(options.onAuthChange);

    if (state.initialized) {
      if (state.currentUser && state.accessToken && options.onAuthenticated) {
        options.onAuthenticated(state.currentUser);
      }
      return;
    }
    state.initialized = true;

    bindGateEvents();
    bindAccountEvents();
    bindAdminEvents();
    showGateScreen("loading");

    // 1. Check backend status
    const statusRes = await apiJson("./api/auth/status");
    if (statusRes.ok && statusRes.data?.success) {
      state.needsSetup = Boolean(statusRes.data.needsSetup);
      state.envManaged = Boolean(statusRes.data.envManaged);
      state.otpProviderConfigured = Boolean(statusRes.data.otpProviderConfigured);
    }

    if (state.needsSetup) {
      showGateScreen("setup");
      return;
    }

    // 2. Attempt silent session restoration via HttpOnly refresh cookie
    const refreshed = await refreshAccessToken();
    if (refreshed.ok && refreshed.user) {
      applyAuthenticatedSession(state.accessToken, refreshed.user);
      return;
    }

    if (refreshed.accountStatus && STATUS_DENIAL_TITLES[refreshed.accountStatus]) {
      showDeniedScreen(refreshed.accountStatus, refreshed.message);
      return;
    }

    showGateScreen("login");
  }

  window.shalomAuth = {
    init,
    logout,
    fetch: authFetch,
    getToken: () => state.accessToken,
    getUser: () => state.currentUser,
    isAuthenticated: () => Boolean(state.accessToken && state.currentUser),
    isAdmin: () => isAdminUser(),
    hasPermission,
    onAuthChanged: (cb) => {
      if (typeof cb === "function") state.onAuthChangeCallbacks.push(cb);
    },
    onAuthenticated: (cb) => {
      if (typeof cb === "function") {
        state.onAuthenticatedCallbacks.push(cb);
        if (state.hasFiredAuthReady && state.currentUser) cb(state.currentUser);
      }
    },
    onLogout: (cb) => {
      if (typeof cb === "function") state.onLogoutCallbacks.push(cb);
    },
    switchAdminSection,
    refreshAccountUI: renderAccountSection,
    showDenied: showDeniedScreen,
    showLogin: () => showGateScreen("login")
  };
})();
