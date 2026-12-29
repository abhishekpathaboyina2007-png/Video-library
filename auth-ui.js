/* ==========================================================
   SHALOM TABERNACLE — SIMPLIFIED AUTH UI
   - Universal viewer password + display name login
   - Separate protected Admin login
   - Routes all API calls through window.SHALOM_API_BASE
   - Access tokens stored strictly in memory; refresh token in HttpOnly cookie
   - Uses textContent for all dynamic user strings (no innerHTML)
   ========================================================== */

(function () {
  "use strict";

  const CSRF_HEADER_NAME = "X-Requested-With";
  const CSRF_HEADER_VALUE = "ShalomTabernacle";
  const AI_STUDIO_PROXY_RE = /^https?:\/\/ais-(dev|pre)-[a-z0-9-]+\./i;

  const state = {
    accessToken: null,
    currentUser: null,
    viewerConfigured: true,
    viewerEnvManaged: false,
    adminConfigured: false,
    adminEnvManaged: false,
    initialized: false,
    refreshPromise: null,
    onAuthenticatedCallbacks: [],
    onLogoutCallbacks: [],
    onAuthChangeCallbacks: []
  };

  /* ---------- API Base & Misconfiguration Detection ---------- */

  function getConfiguredApiBase() {
    const raw = typeof window.SHALOM_API_BASE === "string" ? window.SHALOM_API_BASE.trim() : "";
    return raw.replace(/\/+$/, "");
  }

  function resolveApiUrl(path) {
    const rawPath = String(path || "");
    if (/^https?:\/\//i.test(rawPath)) return rawPath;
    const base = getConfiguredApiBase();
    const cleanRel = rawPath.replace(/^\.\//, "");
    const normalized = cleanRel.startsWith("/") ? cleanRel : `/${cleanRel}`;
    return base ? `${base}${normalized}` : `.${normalized}`;
  }

  function isCrossOriginApi(url) {
    const base = getConfiguredApiBase();
    if (!base) return false;
    try {
      const apiOrigin = new URL(url, window.location.href).origin;
      return apiOrigin !== window.location.origin;
    } catch {
      return false;
    }
  }

  function getConfigurationWarning() {
    const base = getConfiguredApiBase();
    const host = String(window.location.hostname || "").toLowerCase();
    const isGitHubPages = host.endsWith(".github.io");
    const isLocalFile = window.location.protocol === "file:";
    const isCapacitorHost = window.location.protocol === "capacitor:" || (host === "localhost" && window.location.port === "");

    if (base && AI_STUDIO_PROXY_RE.test(base)) {
      return "SHALOM_API_BASE points to a temporary AI Studio preview URL (ais-dev / ais-pre). Deploy server.js to a public HTTPS host and update app-config.js.";
    }
    if (!base && (isGitHubPages || isLocalFile || isCapacitorHost)) {
      return "Backend API URL is not configured yet. Deploy server.js to a public HTTPS host and set window.SHALOM_API_BASE in app-config.js.";
    }
    return "";
  }

  /* ---------- Small Safe UI Helpers ---------- */

  function notifyToast(msg) {
    if (typeof window.showToast === "function") {
      window.showToast(msg);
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
    box.textContent = String(message);
    box.className = type === "ok" ? "auth-msg auth-msg-ok" : "admin-error-box";
    box.hidden = false;
  }

  function isAdminUser() {
    return Boolean(state.currentUser && state.currentUser.role === "admin");
  }

  function formatDisplayName(user) {
    if (!user) return "";
    return String(user.displayName || user.name || (user.role === "admin" ? "Pastor / Admin" : "Viewer"));
  }

  function formatRole(role) {
    return role === "admin" ? "Pastor / Admin" : "Viewer";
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

  /* ---------- Networking & Token Refresh ---------- */

  async function parseSafeJsonResponse(res) {
    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    const text = await res.text();
    try {
      return { isJson: true, data: JSON.parse(text) };
    } catch {
      const looksHtml = ct.includes("text/html") || /^\s*<!doctype\s+html|^\s*<html/i.test(text);
      return {
        isJson: false,
        looksHtml,
        data: {
          success: false,
          code: looksHtml ? "NON_JSON_RESPONSE" : "INVALID_RESPONSE",
          message: looksHtml
            ? "Server returned an unexpected web page instead of the login API. Confirm window.SHALOM_API_BASE in app-config.js points to your running Shalom Tabernacle backend (not a proxy sign-in page)."
            : "Server returned an unexpected response."
        }
      };
    }
  }

  async function refreshAccessToken() {
    if (state.refreshPromise) return state.refreshPromise;
    state.refreshPromise = (async () => {
      try {
        const url = resolveApiUrl("./api/auth/refresh");
        const res = await fetch(url, {
          method: "POST",
          credentials: isCrossOriginApi(url) ? "include" : "same-origin",
          cache: "no-store",
          headers: {
            [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE
          }
        });
        const parsed = await parseSafeJsonResponse(res);
        const data = parsed.data || {};
        if (res.ok && data.success && (data.accessToken || data.token)) {
          state.accessToken = data.accessToken || data.token;
          state.currentUser = data.user || state.currentUser;
          emitAuthChange();
          return { ok: true, user: state.currentUser };
        }
        return {
          ok: false,
          status: res.status,
          code: data.code || "",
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

  async function authFetch(path, options = {}, retried = false) {
    const url = resolveApiUrl(path);
    const hasBody = options.body !== undefined && options.body !== null;
    const headers = {
      [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      ...(hasBody && !(options.headers && options.headers["Content-Type"])
        ? { "Content-Type": "application/json" }
        : {}),
      ...(options.headers || {})
    };
    if (state.accessToken && !headers.Authorization) {
      headers.Authorization = `Bearer ${state.accessToken}`;
    }

    const res = await fetch(url, {
      ...options,
      credentials: isCrossOriginApi(url) ? "include" : "same-origin",
      cache: "no-store",
      headers
    });

    const isAuthRoute = /\/api\/(auth|admin\/(login|setup|status))(\?|$|\/)/i.test(String(path));
    if (res.status === 401 && !retried && !isAuthRoute && state.currentUser) {
      const refreshed = await refreshAccessToken();
      if (refreshed.ok) {
        return authFetch(path, options, true);
      }
      handleForcedSignOut(refreshed.message || "Your session has expired. Please sign in again.");
      return res;
    }

    return res;
  }

  async function apiJson(path, options = {}) {
    const cfgWarn = getConfigurationWarning();
    if (cfgWarn && String(path).startsWith("./api/")) {
      return {
        ok: false,
        status: 0,
        data: { success: false, code: "API_BASE_NOT_CONFIGURED", message: cfgWarn }
      };
    }
    try {
      const res = await authFetch(path, options);
      const parsed = await parseSafeJsonResponse(res);
      return { ok: res.ok && parsed.isJson, status: res.status, data: parsed.data || {} };
    } catch {
      return {
        ok: false,
        status: 0,
        data: {
          success: false,
          code: "NETWORK_ERROR",
          message: "Unable to connect to the Shalom Tabernacle backend server. Check your internet connection and app-config.js."
        }
      };
    }
  }

  /* ---------- State & UI Sync ---------- */

  function emitAuthChange() {
    state.onAuthChangeCallbacks.forEach((cb) => {
      try {
        cb(state.currentUser, state.accessToken);
      } catch {}
    });
  }

  function applyAuthenticatedSession(token, user) {
    state.accessToken = token;
    state.currentUser = user;
    hideGate();
    syncRoleUI();
    renderAccountCard();
    emitAuthChange();
    state.onAuthenticatedCallbacks.forEach((cb) => {
      try {
        cb(user);
      } catch {}
    });
  }

  function clearSessionState() {
    state.accessToken = null;
    state.currentUser = null;
    syncRoleUI();
    renderAccountCard();
    emitAuthChange();
    state.onLogoutCallbacks.forEach((cb) => {
      try {
        cb();
      } catch {}
    });
  }

  function handleForcedSignOut(message) {
    clearSessionState();
    showGateScreen("login");
    if (message) setBoxMessage("authLoginError", message);
  }

  function getGate() {
    return document.getElementById("authGate");
  }

  function showGateScreen(screenName) {
    const gate = getGate();
    if (!gate) return;
    gate.hidden = false;
    document.body.classList.add("auth-locked");

    const screens = ["loading", "login", "adminLogin", "adminSetup", "notConfigured"];
    screens.forEach((name) => {
      const id = `authScreen${name.charAt(0).toUpperCase()}${name.slice(1)}`;
      const node = document.getElementById(id);
      if (node) node.hidden = name !== screenName;
    });

    if (screenName === "login") {
      const warn = getConfigurationWarning();
      if (warn) setBoxMessage("authLoginError", warn);
      else if (!state.viewerConfigured) {
        setBoxMessage(
          "authLoginError",
          "The universal viewer password is not set yet. Ask the Pastor / Admin to open Admin Login below and set it."
        );
      }
    }
    if (screenName === "adminLogin") {
      setBoxMessage("authAdminLoginError", "");
    }
    if (screenName === "adminSetup") {
      setBoxMessage("authAdminSetupError", "");
    }
  }

  function hideGate() {
    const gate = getGate();
    if (gate) gate.hidden = true;
    document.body.classList.remove("auth-locked");
  }

  function syncRoleUI() {
    const adminBtn = document.getElementById("headerAdminBtn");
    const userChip = document.getElementById("headerMemberChip");
    const openAdminBtn = document.getElementById("myAccountOpenAdminBtn");
    const user = state.currentUser;

    if (userChip) {
      if (user) {
        const displayName = formatDisplayName(user);
        userChip.hidden = false;
        userChip.textContent = `Welcome, ${displayName}`;
        userChip.title = `${displayName} (${formatRole(user.role)})`;
      } else {
        userChip.hidden = true;
        userChip.textContent = "";
      }
    }

    if (adminBtn) {
      adminBtn.hidden = !isAdminUser();
    }
    if (openAdminBtn) {
      openAdminBtn.hidden = !isAdminUser();
    }

    const changePwBtn = document.getElementById("adminChangePwToggleBtn");
    if (changePwBtn && isAdminUser()) {
      changePwBtn.hidden = Boolean(state.adminEnvManaged);
    }

    syncAdminViewerPasswordPanel();
  }

  function renderAccountCard() {
    const user = state.currentUser;
    const greetingEl = document.getElementById("myAccountWelcome");
    const nameEl = document.getElementById("myAccountName");
    const roleEl = document.getElementById("myAccountRole");
    const sinceEl = document.getElementById("myAccountLastLogin");

    const displayName = user ? formatDisplayName(user) : "—";
    if (greetingEl) greetingEl.textContent = user ? `Welcome, ${displayName}` : "Not signed in";
    if (nameEl) nameEl.textContent = displayName;
    if (roleEl) roleEl.textContent = user ? formatRole(user.role) : "—";
    if (sinceEl) sinceEl.textContent = user?.createdAt ? formatDateTime(user.createdAt) : "—";
  }

  function syncAdminViewerPasswordPanel() {
    const noteEl = document.getElementById("adminViewerPwStatus");
    const submitBtn = document.getElementById("adminViewerPwSaveBtn");
    const inputEl = document.getElementById("adminViewerPwInput");
    const confirmEl = document.getElementById("adminViewerPwConfirm");

    if (!noteEl) return;

    if (state.adminEnvManaged && state.viewerEnvManaged) {
      noteEl.textContent = "Universal viewer password is managed by the VIEWER_PASSWORD environment variable on the server.";
    } else if (state.viewerEnvManaged) {
      noteEl.textContent = "Universal viewer password is locked via the VIEWER_PASSWORD environment variable on the server. Update it in your hosting settings to change it.";
    } else if (state.viewerConfigured) {
      noteEl.textContent = "A universal viewer password is active. Update it below to rotate access for all regular viewers.";
    } else {
      noteEl.textContent = "No universal viewer password is set yet. Create one below so viewers can sign in.";
    }

    const disabled = Boolean(state.viewerEnvManaged);
    if (submitBtn) submitBtn.disabled = disabled;
    if (inputEl) inputEl.disabled = disabled;
    if (confirmEl) confirmEl.disabled = disabled;
  }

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

  /* ---------- Event Binding ---------- */

  function bindGateEvents() {
    const gate = getGate();
    if (!gate) return;
    bindPasswordToggles(gate);

    gate.addEventListener("click", (event) => {
      const nav = event.target.closest("[data-auth-nav]");
      if (!nav) return;
      event.preventDefault();
      const target = nav.dataset.authNav;
      if (target === "adminLogin" && !state.adminConfigured && !state.adminEnvManaged) {
        showGateScreen("adminSetup");
        return;
      }
      if (target === "login") setBoxMessage("authLoginError", "");
      showGateScreen(target);
    });

    // Viewer Universal Password Login
    document.getElementById("authLoginForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("authLoginError", "");
      const nameInput = document.getElementById("authLoginName");
      const pwInput = document.getElementById("authLoginPassword");
      const name = nameInput?.value.trim() || "";
      const password = pwInput?.value || "";
      const rememberMe = Boolean(document.getElementById("authRememberMe")?.checked);

      if (!name) {
        setBoxMessage("authLoginError", "Please enter your name.");
        return;
      }
      if (!password) {
        setBoxMessage("authLoginError", "Please enter the universal password.");
        return;
      }

      const btn = document.getElementById("authLoginSubmitBtn");
      if (btn) btn.disabled = true;
      const { ok, data } = await apiJson("./api/auth/login", {
        method: "POST",
        body: JSON.stringify({ name, password, rememberMe })
      });
      if (btn) btn.disabled = false;

      if (ok && data.success && (data.accessToken || data.token)) {
        if (pwInput) pwInput.value = "";
        const displayName = formatDisplayName(data.user || { name });
        notifyToast(`Welcome, ${displayName}`);
        applyAuthenticatedSession(data.accessToken || data.token, data.user);
      } else {
        setBoxMessage("authLoginError", data.message || "Incorrect password. Please try again.");
      }
    });

    // Gate Admin Setup (one-time when ADMIN_PASSWORD env var is not configured)
    document.getElementById("authAdminSetupForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("authAdminSetupError", "");
      const pw = document.getElementById("authAdminSetupPassword")?.value || "";
      const confirmPw = document.getElementById("authAdminSetupConfirm")?.value || "";
      if (pw.length < 8) {
        setBoxMessage("authAdminSetupError", "Admin password must be at least 8 characters long.");
        return;
      }
      if (pw !== confirmPw) {
        setBoxMessage("authAdminSetupError", "Passwords do not match.");
        return;
      }

      const btn = document.getElementById("authAdminSetupSubmitBtn");
      if (btn) btn.disabled = true;
      const { ok, data } = await apiJson("./api/admin/setup", {
        method: "POST",
        body: JSON.stringify({ password: pw })
      });
      if (btn) btn.disabled = false;

      if (ok && data.success && (data.accessToken || data.token)) {
        state.adminConfigured = true;
        event.target.reset();
        notifyToast("Admin password created. Welcome, Pastor!");
        applyAuthenticatedSession(data.accessToken || data.token, data.user);
        if (typeof window.showView === "function") window.showView("admin");
      } else {
        setBoxMessage("authAdminSetupError", data.message || "Could not create Admin password.");
      }
    });

    // Separate Admin Login from Gate
    document.getElementById("authAdminLoginForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("authAdminLoginError", "");
      const pwInput = document.getElementById("authAdminLoginPassword");
      const password = pwInput?.value || "";
      if (!password) {
        setBoxMessage("authAdminLoginError", "Please enter the Admin password.");
        return;
      }

      const btn = document.getElementById("authAdminLoginSubmitBtn");
      if (btn) btn.disabled = true;
      const { ok, data } = await apiJson("./api/admin/login", {
        method: "POST",
        body: JSON.stringify({ password, rememberMe: false })
      });
      if (btn) btn.disabled = false;

      if (ok && data.success && (data.accessToken || data.token)) {
        if (pwInput) pwInput.value = "";
        state.adminConfigured = true;
        notifyToast("Welcome, Pastor / Admin");
        applyAuthenticatedSession(data.accessToken || data.token, data.user);
        if (typeof window.showView === "function") window.showView("admin");
      } else if (data.needsSetup) {
        state.adminConfigured = false;
        showGateScreen("adminSetup");
      } else {
        setBoxMessage("authAdminLoginError", data.message || "Incorrect Admin password.");
      }
    });
  }

  function bindSettingsAndAdminEvents() {
    document.getElementById("myAccountSignOutBtn")?.addEventListener("click", () => logout());

    document.getElementById("adminViewerPwToggleBtn")?.addEventListener("click", () => {
      const panel = document.getElementById("adminViewerPwPanel");
      if (panel) panel.hidden = !panel.hidden;
      setBoxMessage("adminViewerPwMsg", "");
      syncAdminViewerPasswordPanel();
    });

    document.getElementById("adminCloseViewerPwPanelBtn")?.addEventListener("click", () => {
      const panel = document.getElementById("adminViewerPwPanel");
      if (panel) panel.hidden = true;
    });

    document.getElementById("adminViewerPwForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBoxMessage("adminViewerPwMsg", "");
      const newPassword = document.getElementById("adminViewerPwInput")?.value || "";
      const confirmPw = document.getElementById("adminViewerPwConfirm")?.value || "";
      const logoutViewers = Boolean(document.getElementById("adminViewerPwLogoutAll")?.checked);

      if (newPassword.length < 6) {
        setBoxMessage("adminViewerPwMsg", "Universal viewer password must be at least 6 characters.");
        return;
      }
      if (newPassword !== confirmPw) {
        setBoxMessage("adminViewerPwMsg", "Passwords do not match.");
        return;
      }

      const btn = document.getElementById("adminViewerPwSaveBtn");
      if (btn) btn.disabled = true;
      const { ok, data } = await apiJson("./api/admin/viewer-password", {
        method: "POST",
        body: JSON.stringify({ newPassword, logoutViewers })
      });
      if (btn) btn.disabled = false;

      if (ok && data.success) {
        state.viewerConfigured = true;
        event.target.reset();
        const chk = document.getElementById("adminViewerPwLogoutAll");
        if (chk) chk.checked = true;
        setBoxMessage("adminViewerPwMsg", data.message || "Universal viewer password updated.", "ok");
        syncAdminViewerPasswordPanel();
        notifyToast("Universal viewer password updated");
      } else {
        setBoxMessage("adminViewerPwMsg", data.message || "Could not update viewer password.");
      }
    });
  }

  /* ---------- Lifecycle ---------- */

  async function logout() {
    try {
      await apiJson("./api/auth/logout", { method: "POST" });
    } catch {}
    clearSessionState();
    showGateScreen("login");
    notifyToast("Signed out");
  }

  async function syncAdminSecurityStatus() {
    const { ok, data } = await apiJson("./api/admin/status");
    if (ok && data.success) {
      state.adminConfigured = Boolean(data.configured);
      state.adminEnvManaged = Boolean(data.envManaged);
      state.viewerConfigured = Boolean(data.viewerPasswordConfigured);
      state.viewerEnvManaged = Boolean(data.viewerEnvManaged);
      syncRoleUI();
    }
  }

  async function init(options = {}) {
    if (typeof options.onAuthenticated === "function") {
      state.onAuthenticatedCallbacks.push(options.onAuthenticated);
    }
    if (typeof options.onLogout === "function") {
      state.onLogoutCallbacks.push(options.onLogout);
    }
    if (typeof options.onAuthChange === "function") {
      state.onAuthChangeCallbacks.push(options.onAuthChange);
    }

    if (!state.initialized) {
      state.initialized = true;
      bindGateEvents();
      bindSettingsAndAdminEvents();
    }

    showGateScreen("loading");

    const cfgWarn = getConfigurationWarning();
    if (cfgWarn) {
      const msgEl = document.getElementById("authNotConfiguredMsg");
      if (msgEl) msgEl.textContent = cfgWarn;
      showGateScreen("notConfigured");
      return;
    }

    const statusRes = await apiJson("./api/auth/status");
    if (!statusRes.ok || !statusRes.data?.success) {
      showGateScreen("login");
      setBoxMessage(
        "authLoginError",
        statusRes.data?.message || "Unable to connect to the Shalom Tabernacle backend server."
      );
      return;
    }

    state.viewerConfigured = Boolean(statusRes.data.viewerPasswordConfigured);
    state.viewerEnvManaged = Boolean(statusRes.data.viewerEnvManaged);
    state.adminConfigured = Boolean(statusRes.data.adminConfigured);
    state.adminEnvManaged = Boolean(statusRes.data.adminEnvManaged);

    const refreshed = await refreshAccessToken();
    if (refreshed.ok && state.currentUser) {
      applyAuthenticatedSession(state.accessToken, state.currentUser);
      return;
    }

    showGateScreen("login");
  }

  window.shalomAuth = {
    init,
    fetch: authFetch,
    getApiUrl: resolveApiUrl,
    getToken: () => state.accessToken,
    getUser: () => state.currentUser,
    isAuthenticated: () => Boolean(state.accessToken && state.currentUser),
    isAdmin: isAdminUser,
    hasPermission: () => isAdminUser(),
    logout,
    switchAdminSection: () => {},
    syncAdminSecurityStatus,
    openAdminLogin: () => {
      if (!state.adminConfigured && !state.adminEnvManaged) {
        showGateScreen("adminSetup");
      } else {
        showGateScreen("adminLogin");
      }
    }
  };
})();
