/* ==========================================================
   SHALOM TABERNACLE — CLIENT-SIDE GOOGLE SHEETS OAUTH MODULE
   Uses Firebase Auth popup to obtain a Google OAuth access token.
   SECURITY: The Google access token is cached IN MEMORY ONLY.
   It is never written to localStorage, sessionStorage, or cookies.
   ========================================================== */

import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";

const SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/spreadsheets.readonly"
];

let authInstance = null;
let providerInstance = null;
let initPromise = null;
let isSigningIn = false;
let cachedAccessToken = null;
let currentGoogleUser = null;
const listeners = new Set();

function notifyListeners() {
  const snapshot = {
    connected: Boolean(cachedAccessToken && currentGoogleUser),
    email: currentGoogleUser?.email || "",
    displayName: currentGoogleUser?.displayName || ""
  };
  listeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {}
  });
}

function getApiUrl(relPath) {
  const clean = String(relPath || "").replace(/^\.\//, "");
  const base = typeof window.SHALOM_API_BASE === "string" ? window.SHALOM_API_BASE.trim() : "";
  if (base && /^https?:\/\//i.test(base)) {
    return `${base.replace(/\/+$/, "")}/${clean}`;
  }
  return `./${clean}`;
}

async function ensureInitialized() {
  if (authInstance) return authInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const res = await fetch("./firebase-applet-config.json", { cache: "no-store" });
    if (!res.ok) {
      throw new Error("Google Sheets configuration file is unavailable.");
    }
    const firebaseConfig = await res.json();
    const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
    authInstance = getAuth(app);

    providerInstance = new GoogleAuthProvider();
    SCOPES.forEach((scope) => providerInstance.addScope(scope));
    providerInstance.setCustomParameters({ prompt: "select_account" });

    onAuthStateChanged(authInstance, (user) => {
      if (user) {
        currentGoogleUser = user;
        if (!cachedAccessToken && !isSigningIn) {
          cachedAccessToken = null;
        }
      } else {
        currentGoogleUser = null;
        cachedAccessToken = null;
      }
      notifyListeners();
    });

    return authInstance;
  })();

  try {
    return await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

async function signIn() {
  const auth = await ensureInitialized();
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, providerInstance);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error("Could not obtain a Google access token. Please allow pop-ups and try again.");
    }
    cachedAccessToken = credential.accessToken;
    currentGoogleUser = result.user;
    notifyListeners();
    return {
      user: {
        email: result.user?.email || "",
        displayName: result.user?.displayName || ""
      },
      connected: true
    };
  } finally {
    isSigningIn = false;
  }
}

async function signOut() {
  cachedAccessToken = null;
  currentGoogleUser = null;
  try {
    if (authInstance) {
      await authInstance.signOut();
    }
  } catch {}
  notifyListeners();
}

function getAccessToken() {
  return cachedAccessToken;
}

function isConnected() {
  return Boolean(cachedAccessToken && currentGoogleUser);
}

function getUser() {
  if (!currentGoogleUser) return null;
  return {
    email: currentGoogleUser.email || "",
    displayName: currentGoogleUser.displayName || ""
  };
}

function onChange(cb) {
  if (typeof cb === "function") {
    listeners.add(cb);
    cb({
      connected: isConnected(),
      email: currentGoogleUser?.email || "",
      displayName: currentGoogleUser?.displayName || ""
    });
  }
  return () => listeners.delete(cb);
}

async function callProxy(relPath, options = {}) {
  if (!cachedAccessToken) {
    const err = new Error("Please sign in with Google first.");
    err.code = "GOOGLE_AUTH_REQUIRED";
    throw err;
  }
  const shalomToken = window.shalomAuth?.getToken ? window.shalomAuth.getToken() : null;
  if (!shalomToken) {
    const err = new Error("Admin session expired. Please sign in to Shalom Tabernacle again.");
    err.code = "ADMIN_AUTH_REQUIRED";
    throw err;
  }
  const headers = {
    "X-Requested-With": "ShalomTabernacle",
    Authorization: `Bearer ${shalomToken}`,
    "X-Google-Access-Token": cachedAccessToken,
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers || {})
  };
  const fetcher = window.shalomAuth?.fetch ? window.shalomAuth.fetch : fetch;
  const res = await fetcher(getApiUrl(relPath), {
    ...options,
    headers
  });
  let data = {};
  try {
    data = await res.json();
  } catch {}

  if (res.status === 401) {
    cachedAccessToken = null;
    notifyListeners();
    const err = new Error(data.message || "Google session expired. Please reconnect Google Sheets.");
    err.code = "GOOGLE_AUTH_EXPIRED";
    throw err;
  }
  if (!res.ok || data.success === false) {
    const err = new Error(data.message || "Google Sheets request failed.");
    err.status = res.status;
    throw err;
  }
  return data;
}

async function listSpreadsheets() {
  return callProxy("api/google-sheets/spreadsheets", { method: "GET" });
}

async function getTabs(spreadsheetId) {
  return callProxy(`api/google-sheets/${encodeURIComponent(spreadsheetId)}/tabs`, { method: "GET" });
}

async function readTab(spreadsheetId, tabName) {
  return callProxy(`api/google-sheets/${encodeURIComponent(spreadsheetId)}/read`, {
    method: "POST",
    body: JSON.stringify({ tabName })
  });
}

async function exportFamiliesToSheet(spreadsheetId, tabName) {
  return callProxy(`api/google-sheets/${encodeURIComponent(spreadsheetId)}/export-families`, {
    method: "POST",
    body: JSON.stringify({ tabName })
  });
}

window.shalomGoogleSheets = {
  SCOPES,
  init: ensureInitialized,
  signIn,
  signOut,
  isConnected,
  getUser,
  getAccessToken,
  onChange,
  listSpreadsheets,
  getTabs,
  readTab,
  exportFamiliesToSheet
};

// Clear Google access token automatically when Shalom admin signs out
if (window.shalomAuth && typeof window.shalomAuth.onLogout === "function") {
  window.shalomAuth.onLogout(() => {
    cachedAccessToken = null;
    currentGoogleUser = null;
    notifyListeners();
  });
}
