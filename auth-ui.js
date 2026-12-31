/* ==========================================================
   SHALOM TABERNACLE — UNIVERSAL VIEWER LOGIN + PROTECTED ADMIN
   - Viewer login runs locally with NO backend or database required:
       if (enteredPassword === UNIVERSAL_PASSWORD)
   - Login state (displayName + signedInAt ONLY) persists in
     localStorage (never stores the universal password).
   - Admin login remains strictly backend-protected and NEVER
     grants Admin rights based on display name or viewer password.
   - Uses textContent for all dynamic user strings (no innerHTML).
   ========================================================== */

(function () {
  "use strict";

  const VIEWER_SESSION_KEY = "shalomViewerSession";
  const CSRF_HEADER_NAME = "X-Requested-With";
  const CSRF_HEADER_VALUE = "ShalomTabernacle";
  const AI_STUDIO_PROXY_RE = /^https?:\/\/ais-(dev|pre)-[a-z0-9-]+\./i;

  const UNIVERSAL_PASSWORD =
    typeof window.UNIVERSAL_PASSWORD === "string" ? window.UNIVERSAL_PASSWORD : "";

  const state = {
    accessToken: null,       // In-memory ONLY for backend Admin sessions
    currentUser: null,       // { role: "viewer" | "admin", displayName, createdAt, isLocalViewer? }
    adminConfigured: false,
    adminEnvManaged: false,
    backendAvailable: false,
    initialized: false,
    onAuthenticatedCallbacks: [],
    onLogoutCallbacks: [],
    onAuthChangeCallbacks: []
  };

  /* ---------- Persistent Local Viewer Storage ---------- */

  function readLocalViewerSession() {
    try {
      const raw = localStorage.getItem(VIEWER_SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.loggedIn === true && typeof parsed.displayName === "string" && parsed.displayName.trim()) {
        return {
          role: "viewer",
          displayName: parsed.displayName.trim().slice(0, 60),
          name: parsed.displayName.trim().slice(0, 60),
          createdAt: typeof parsed.signedInAt === "string" ? parsed.signedInAt : new Date().toISOString(),
          isLocalViewer: true
        };
      }
    } catch {}
    return null;
  }

  function saveLocalViewerSession(displayName) {
    const cleanName = String(displayName || "").replace(/\s+/g, " ").trim().slice(0, 60);
    const signedInAt = new Date().toISOString();
    // Explicitly NEVER store the universal password in localStorage.
    const payload = {
      loggedIn: true,
      displayName: cleanName,
      signedInAt
    };
    try {
      localStorage.setItem(VIEWER_SESSION_KEY, JSON.stringify(payload));
    } catch {}
    // Optional Capacitor Preferences mirror if installed on Android APK
    try {
      if (window.Capacitor?.Plugins?.Preferences?.set) {
        window.Capacitor.Plugins.Preferences.set({
          key: VIEWER_SESSION_KEY,
          value: JSON.stringify(payload)
        }).catch(() => {});
      }
    } catch {}
    return {
      role: "viewer",
      displayName: cleanName,
      name: cleanName,
      createdAt: signedInAt,
      isLocalViewer: true
    };
  }

  function clearLocalViewerSession() {
    try {
      localStorage.removeItem(VIEWER_SESSION_KEY);
    } catch {}
    try {
      if (window.Capacitor?.Plugins?.Preferences?.remove) {
        window.Capacitor.Plugins.Preferences.remove({ key: VIEWER_SESSION_KEY }).catch(() => {});
      }
    } catch {}
  }

  async function restoreViewerSessionAsync() {
    const fromLs = readLocalViewerSession();
    if (fromLs) return fromLs;
    try {
      if (window.Capacitor?.Plugins?.Preferences?.get) {
        const res = await window.Capacitor.Plugins.Preferences.get({ key: VIEWER_SESSION_KEY });
        if (res && res.value) {
          const parsed = JSON.parse(res.value);
          if (parsed && parsed.loggedIn === true && typeof parsed.displayName === "string" && parsed.displayName.trim()) {
            const cleanName = parsed.displayName.trim().slice(0, 60);
            try { localStorage.setItem(VIEWER_SESSION_KEY, res.value); } catch {}
            return {
              role: "viewer",
              displayName: cleanName,
              name: cleanName,
              createdAt: typeof parsed.signedInAt === "string" ? parsed.signedInAt : new Date().toISOString(),
              isLocalViewer: true
            };
          }
        }
      }
    } catch {}
    return null;
  }

  /* ---------- Optional Backend API Helpers (Admin Only) ---------- */

  function getConfiguredApiBase() {
    const raw = typeof window.SHALOM_API_BASE === "string" ? window.SHALOM_API_BASE.trim() : "";
    return raw.replace(/\/+$/, "");
  }

  function isStaticFrontendHost() {
    const host = String(window.location.hostname || "").toLowerCase();
    return (
      host.endsWith(".github.io") ||
      window.location.protocol === "file:" ||
      window.location.protocol === "capacitor:" ||
      (host === "localhost" && window.location.port === "")
    );
  }

  function hasConfiguredBackend() {
    const base = getConfiguredApiBase();
    if (base) return !AI_STUDIO_PROXY_RE.test(base);
    return !isStaticFrontendHost();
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
      return new URL(url, window.location.href).origin !== window.location.origin;
    } catch {
      return false;
    }
  }

  async function parseSafeJsonResponse(res) {
    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    const text = await res.text();
    try {
      return { isJson: true, data: JSON.parse(text) };
    } catch {
      const looksHtml = ct.includes("text/html") || /^\s*<!doctype\s+html|^\s*<html/i.test(text);
      return {
        isJson: false,
        data: {
          success: false,
          code: looksHtml ? "NON_JSON_RESPONSE" : "INVALID_RESPONSE",
          message: looksHtml
            ? "Admin login requires a running Shalom Tabernacle backend server. Regular viewer login works offline/on GitHub Pages without a server."
            : "Backend returned an unexpected response."
        }
      };
    }
  }

  async function authFetch(path, options = {}) {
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

    return fetch(url, {
      ...options,
      credentials: isCrossOriginApi(url) ? "include" : "same-origin",
      cache: "no-store",
      headers
    });
  }

  async function apiJson(path, options = {}) {
    const base = getConfiguredApiBase();
    if (base && AI_STUDIO_PROXY_RE.test(base)) {
      return {
        ok: false,
        status: 0,
        data: {
          success: false,
          message: "Admin login cannot use a temporary AI Studio preview URL. Configure a permanent backend HTTPS URL in app-config.js."
        }
      };
    }
    if (!hasConfiguredBackend()) {
      return {
        ok: false,
        status: 0,
        data: {
          success: false,
          code: "NO_ADMIN_BACKEND",
          message: "Admin login requires a hosted backend server (server.js). Viewer access works directly on GitHub Pages and Android APK."
        }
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
          message: "Unable to reach the Admin backend server."
        }
      };
    }
  }

  /* ---------- UI Helpers ---------- */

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
    return Boolean(state.currentUser && state.currentUser.role === "admin" && state.accessToken);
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

  function emitAuthChange() {
    state.onAuthChangeCallbacks.forEach((cb) => {
      try {
        cb(state.currentUser, state.accessToken);
      } catch {}
    });
  }

  function applyAuthenticatedSession(user, token = null, meta = {}) {
    state.currentUser = user;
    state.accessToken = token || null;
    hideGate();
    syncRoleUI();
    renderAccountCard();
    emitAuthChange();
    state.onAuthenticatedCallbacks.forEach((cb) => {
      try {
        cb(user, meta);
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

    if (screenName === "login" && !UNIVERSAL_PASSWORD) {
      setBoxMessage("authLoginError", "Universal password is not configured in app-config.js.");
    }
    if (screenName === "adminLogin") {
      setBoxMessage("authAdminLoginError", hasConfiguredBackend()
        ? ""
        : "Admin editing requires the hosted Express backend (server.js). Viewer login works directly without a server.");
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

    // Only backend-authenticated Admin sessions ever see Admin buttons.
    if (adminBtn) adminBtn.hidden = !isAdminUser();
    if (openAdminBtn) openAdminBtn.hidden = !isAdminUser();

    const changePwBtn = document.getElementById("adminChangePwToggleBtn");
    if (changePwBtn && isAdminUser()) {
      changePwBtn.hidden = Boolean(state.adminEnvManaged);
    }

    const viewerPwBtn = document.getElementById("adminViewerPwToggleBtn");
    if (viewerPwBtn) viewerPwBtn.hidden = true;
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

    gate.addEventListener("click", async (event) => {
      const nav = event.target.closest("[data-auth-nav]");
      if (!nav) return;
      event.preventDefault();
      const target = nav.dataset.authNav;
      if (target === "adminLogin") {
        await syncAdminSecurityStatus();
        if (hasConfiguredBackend() && state.backendAvailable && !state.adminConfigured && !state.adminEnvManaged) {
          showGateScreen("adminSetup");
          return;
        }
      }
      if (target === "login") setBoxMessage("authLoginError", "");
      showGateScreen(target);
    });

    // Simple Local Universal-Password Viewer Login (NO backend required)
    document.getElementById("authLoginForm")?.addEventListener("submit", (event) => {
      event.preventDefault();
      setBoxMessage("authLoginError", "");
      const nameInput = document.getElementById("authLoginName");
      const pwInput = document.getElementById("authLoginPassword");
      const displayName = (nameInput?.value || "").replace(/\s+/g, " ").trim().slice(0, 60);
      const enteredPassword = pwInput?.value || "";

      if (!displayName) {
        setBoxMessage("authLoginError", "Please enter your display name.");
        return;
      }
      if (!UNIVERSAL_PASSWORD) {
        setBoxMessage("authLoginError", "Universal password is not configured yet.");
        return;
      }

      if (enteredPassword === UNIVERSAL_PASSWORD) {
        if (pwInput) pwInput.value = "";
        const viewerUser = saveLocalViewerSession(displayName);
        notifyToast(`Welcome, ${viewerUser.displayName}`);
        applyAuthenticatedSession(viewerUser, null, { isFreshLogin: true });
      } else {
        setBoxMessage("authLoginError", "Invalid password. Please check the universal password and try again.");
      }
    });

    // Backend-Protected Admin Setup (only when backend is running & unset)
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
        applyAuthenticatedSession(data.user, data.accessToken || data.token, { isFreshLogin: true });
        if (typeof window.showView === "function") window.showView("admin");
      } else {
        setBoxMessage("authAdminSetupError", data.message || "Could not create Admin password.");
      }
    });

    // Separate Backend-Protected Admin Login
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
        applyAuthenticatedSession(data.user, data.accessToken || data.token, { isFreshLogin: true });
        if (typeof window.showView === "function") window.showView("admin");
      } else if (data.needsSetup) {
        state.adminConfigured = false;
        showGateScreen("adminSetup");
      } else {
        setBoxMessage("authAdminLoginError", data.message || "Incorrect Admin password.");
      }
    });
  }

  function bindSettingsEvents() {
    document.getElementById("myAccountSignOutBtn")?.addEventListener("click", () => logout());
  }

  /* ---------- Lifecycle ---------- */

  async function logout() {
    const wasAdmin = isAdminUser();
    if (wasAdmin) {
      await apiJson("./api/admin/logout", { method: "POST" }).catch(() => {});
    }
    clearLocalViewerSession();
    clearSessionState();
    setBoxMessage("authLoginError", "");
    showGateScreen("login");
    notifyToast("Signed out");
  }

  async function syncAdminSecurityStatus() {
    if (!hasConfiguredBackend()) {
      state.backendAvailable = false;
      return;
    }
    const { ok, data } = await apiJson("./api/admin/status");
    if (ok && data.success) {
      state.backendAvailable = true;
      state.adminConfigured = Boolean(data.configured);
      state.adminEnvManaged = Boolean(data.envManaged);
      syncRoleUI();
    } else {
      state.backendAvailable = false;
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
      bindSettingsEvents();
    }

    // Check persistent local viewer login first (zero network/server required)
    const savedViewer = await restoreViewerSessionAsync();
    if (savedViewer) {
      applyAuthenticatedSession(savedViewer, null, { isFreshLogin: false });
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
    isAuthenticated: () => Boolean(state.currentUser),
    isLocalViewerSession: () => Boolean(state.currentUser && state.currentUser.isLocalViewer),
    hasConfiguredBackend,
    isAdmin: isAdminUser,
    hasPermission: () => isAdminUser(),
    logout,
    switchAdminSection: () => {},
    syncAdminSecurityStatus,
    openAdminLogin: () => showGateScreen("adminLogin")
  };
})();
