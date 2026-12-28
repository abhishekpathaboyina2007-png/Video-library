/* ==========================================================
   SHALOM TABERNACLE — UNIFIED AUTH, MEMBERSHIP & SECURITY UI
   Strictly stores access tokens in memory ONLY.
   Refresh tokens live exclusively in HttpOnly cookies.
   Uses safe DOM creation (textContent) for all dynamic data.
   ========================================================== */

(function () {
  "use strict";

  const DEVICE_TOKEN_KEY = "shalomDeviceId";
  const CSRF_HEADER_NAME = "X-Requested-With";
  const CSRF_HEADER_VALUE = "ShalomTabernacle";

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
        const res = await fetch("./api/auth/refresh", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: {
            [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE
          }
        });
        let data = {};
        try {
          data = await res.json();
        } catch {}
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
    const opts = {
      ...options,
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        ...(options.body && !(options.headers && options.headers["Content-Type"])
          ? { "Content-Type": "application/json" }
          : {}),
        ...(options.headers || {})
      }
    };
    if (state.accessToken) {
      opts.headers.Authorization = `Bearer ${state.accessToken}`;
    }

    const res = await fetch(url, opts);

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
      let data = {};
      try {
        data = await res.json();
      } catch {}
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
    setHidden("adminNavAuditBtn", !hasPermission("super_admin"));

    // Show/hide Create Member button inside Members section
    const createWrap = document.getElementById("adminCreateMemberWrap");
    if (createWrap) createWrap.hidden = !hasPermission("members.create");
    const roleFieldWrap = document.getElementById("adminNewMemberRoleWrap");
    if (roleFieldWrap) roleFieldWrap.hidden = !hasPermission("super_admin");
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
      const identifier = document.getElementById("authLoginIdentifier")?.value.trim() || "";
      const pwInput = document.getElementById("authLoginPassword");
      const password = pwInput?.value || "";
      const rememberMe = Boolean(document.getElementById("authRememberMe")?.checked);

      if (!identifier || !password) {
        setBoxMessage("authLoginError", "Please enter your Member ID (or mobile number) and password.");
        return;
      }

      const btn = document.getElementById("authLoginSubmitBtn");
      if (btn) btn.disabled = true;
      const { ok, data } = await apiJson("./api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          identifier,
          password,
          rememberMe,
          deviceToken: getDeviceToken()
        })
      });
      if (btn) btn.disabled = false;

      if (ok && data.success && (data.accessToken || data.token)) {
        if (pwInput) pwInput.value = "";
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
      audit: document.getElementById("adminAuditSection")
    };
    const buttons = {
      library: document.getElementById("adminNavLibraryBtn"),
      members: document.getElementById("adminNavMembersBtn"),
      monitoring: document.getElementById("adminNavMonitoringBtn"),
      sessions: document.getElementById("adminNavSessionsBtn"),
      audit: document.getElementById("adminNavAuditBtn")
    };
    Object.entries(sections).forEach(([k, node]) => {
      if (node) node.hidden = k !== section;
    });
    Object.entries(buttons).forEach(([k, btn]) => {
      if (btn) btn.classList.toggle("active", k === section);
    });

    if (section === "members") loadAdminMembers();
    else if (section === "monitoring") {
      loadAdminOverview();
      loadAdminNotifications();
      loadAdminSecurityEvents();
      loadAdminLogins();
    } else if (section === "sessions") loadAdminSessions();
    else if (section === "audit") loadAdminAuditLogs();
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
        if (m.status !== "SUSPENDED" && m.status !== "REVOKED") {
          actions.push(
            el("button", {
              type: "button",
              class: "admin-btn-sm admin-btn-danger",
              text: "Suspend",
              onclick: () => updateMemberStatus(m, "SUSPENDED")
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

  function bindAdminEvents() {
    document.getElementById("adminNavLibraryBtn")?.addEventListener("click", () => switchAdminSection("library"));
    document.getElementById("adminNavMembersBtn")?.addEventListener("click", () => switchAdminSection("members"));
    document.getElementById("adminNavMonitoringBtn")?.addEventListener("click", () => switchAdminSection("monitoring"));
    document.getElementById("adminNavSessionsBtn")?.addEventListener("click", () => switchAdminSection("sessions"));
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
  }

  /* ---------- Lifecycle ---------- */

  async function logout() {
    try {
      await fetch("./api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
          ...(state.accessToken ? { Authorization: `Bearer ${state.accessToken}` } : {})
        }
      });
    } catch {}
    clearSessionState();
    showGateScreen(state.needsSetup ? "setup" : "login");
    notifyToast("Signed out");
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
