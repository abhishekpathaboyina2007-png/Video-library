import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

export const ROLES = Object.freeze({
  ADMIN: "admin",
  VIEWER: "viewer"
});

export const ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000;
export const REFRESH_TTL_DEFAULT_MS = 12 * 60 * 60 * 1000;
export const REFRESH_TTL_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;

const MAX_SESSIONS = 1000;
const SESSION_RETENTION_MS = 24 * 60 * 60 * 1000;

export function sanitizeText(raw, maxLen) {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, maxLen);
}

export function sanitizeDisplayName(raw) {
  const cleaned = sanitizeText(raw, 60).replace(/\s+/g, " ");
  return cleaned;
}

export function hashOpaqueToken(token) {
  return crypto.createHash("sha256").update(String(token || ""), "utf8").digest("hex");
}

export function generateOpaqueToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function validatePasswordStrength(password, { minLength = 6, label = "Password" } = {}) {
  if (typeof password !== "string" || !password) {
    return `${label} is required.`;
  }
  if (password.length < minLength || password.length > 256) {
    return `${label} must be between ${minLength} and 256 characters.`;
  }
  if (/^(.)\1+$/.test(password)) {
    return `${label} is too simple. Please choose a stronger password.`;
  }
  return "";
}

export function hashPasswordWithScrypt(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { scryptSalt: salt, scryptHash: hash };
}

export function verifyScryptHash(candidate, record) {
  if (
    typeof candidate !== "string" ||
    !candidate ||
    !record ||
    typeof record.scryptSalt !== "string" ||
    typeof record.scryptHash !== "string"
  ) {
    return false;
  }
  try {
    const derived = crypto.scryptSync(candidate, record.scryptSalt, 64);
    const stored = Buffer.from(record.scryptHash, "hex");
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

export function verifyPlaintextTimingSafe(candidate, expected) {
  if (typeof candidate !== "string" || typeof expected !== "string" || !expected) {
    return false;
  }
  const a = crypto.createHash("sha256").update(candidate, "utf8").digest();
  const b = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

export function parseUserAgentSummary(uaRaw) {
  const ua = String(uaRaw || "");
  let os = "Unknown OS";
  if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  let deviceType = "Desktop";
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    deviceType = "Tablet";
  } else if (/Mobile|iPhone|iPod|Android/i.test(ua)) {
    deviceType = "Mobile";
  }

  let browser = "Browser";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = "Chrome";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = "Safari";
  else if (/wv|Capacitor/i.test(ua)) browser = "Android App";

  return {
    os,
    deviceType,
    deviceLabel: `${browser} on ${os}`
  };
}

export function toPublicSessionUser(session) {
  if (!session) return null;
  const role = session.role === ROLES.ADMIN ? ROLES.ADMIN : ROLES.VIEWER;
  const displayName = sanitizeDisplayName(session.displayName) || (role === ROLES.ADMIN ? "Pastor / Admin" : "Viewer");
  return {
    id: session.sessionId,
    role,
    displayName,
    name: displayName,
    createdAt: session.createdAt || null,
    expiresAt: session.expiresAt || null
  };
}

function ensureDirSync(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
}

async function readJsonSafe(filePath, fallback) {
  try {
    const raw = await fsp.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

async function writeJsonAtomic(filePath, data) {
  ensureDirSync(path.dirname(filePath));
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(data, null, 2), {
    encoding: "utf8",
    mode: 0o600
  });
  await fsp.rename(tmpPath, filePath);
}

function isValidScryptRecord(record) {
  return Boolean(
    record &&
      typeof record === "object" &&
      typeof record.scryptSalt === "string" &&
      record.scryptSalt.length >= 16 &&
      typeof record.scryptHash === "string" &&
      record.scryptHash.length >= 64
  );
}

function emptyConfig() {
  return {
    version: 1,
    sessionSecret: "",
    viewerPasswordHash: null,
    viewerPasswordUpdatedAt: null,
    adminPasswordHash: null,
    adminPasswordUpdatedAt: null
  };
}

function emptySessionsDb() {
  return {
    version: 1,
    sessions: []
  };
}

function pruneSessionsList(list, now = Date.now()) {
  if (!Array.isArray(list)) return [];
  const filtered = list.filter((s) => {
    if (!s || typeof s !== "object" || typeof s.sessionId !== "string") return false;
    if (s.revokedAt) {
      const revokedMs = new Date(s.revokedAt).getTime();
      return Number.isFinite(revokedMs) && now - revokedMs < SESSION_RETENTION_MS;
    }
    return typeof s.expiresAt === "number" && s.expiresAt + SESSION_RETENTION_MS > now;
  });
  if (filtered.length > MAX_SESSIONS) {
    return filtered.slice(filtered.length - MAX_SESSIONS);
  }
  return filtered;
}

export function createSimpleAuthStore({
  dataDir,
  getEnvViewerPassword,
  getEnvAdminPassword,
  getEnvSessionSecret
}) {
  const configPath = path.join(dataDir, "simple-auth.json");
  const sessionsPath = path.join(dataDir, "simple-sessions.json");

  let configCache = null;
  let configQueue = Promise.resolve();
  let sessionsQueue = Promise.resolve();

  async function init() {
    ensureDirSync(dataDir);
    const loaded = await readJsonSafe(configPath, emptyConfig());
    const normalized = {
      version: 1,
      sessionSecret:
        typeof loaded.sessionSecret === "string" && loaded.sessionSecret.length >= 32
          ? loaded.sessionSecret
          : "",
      viewerPasswordHash: isValidScryptRecord(loaded.viewerPasswordHash)
        ? loaded.viewerPasswordHash
        : null,
      viewerPasswordUpdatedAt: loaded.viewerPasswordUpdatedAt || null,
      adminPasswordHash: isValidScryptRecord(loaded.adminPasswordHash)
        ? loaded.adminPasswordHash
        : null,
      adminPasswordUpdatedAt: loaded.adminPasswordUpdatedAt || null
    };

    let shouldPersist = !fs.existsSync(configPath);
    if (!normalized.sessionSecret) {
      normalized.sessionSecret = crypto.randomBytes(32).toString("hex");
      shouldPersist = true;
    }
    configCache = normalized;
    if (shouldPersist) {
      await writeJsonAtomic(configPath, normalized);
    }

    const sessionsDb = await readJsonSafe(sessionsPath, emptySessionsDb());
    const pruned = pruneSessionsList(sessionsDb.sessions);
    if (!fs.existsSync(sessionsPath) || pruned.length !== (sessionsDb.sessions || []).length) {
      await writeJsonAtomic(sessionsPath, { version: 1, sessions: pruned });
    }
  }

  async function readConfig() {
    if (!configCache) {
      await init();
    }
    return configCache;
  }

  function mutateConfig(mutator) {
    const run = configQueue.then(async () => {
      const current = await readConfig();
      const draft = { ...current };
      const result = await mutator(draft);
      configCache = draft;
      await writeJsonAtomic(configPath, draft);
      return result;
    });
    configQueue = run.catch(() => {});
    return run;
  }

  async function readSessions() {
    const db = await readJsonSafe(sessionsPath, emptySessionsDb());
    return {
      version: 1,
      sessions: Array.isArray(db.sessions) ? db.sessions : []
    };
  }

  function mutateSessions(mutator) {
    const run = sessionsQueue.then(async () => {
      const db = await readSessions();
      db.sessions = pruneSessionsList(db.sessions);
      const result = await mutator(db);
      await writeJsonAtomic(sessionsPath, db);
      return result;
    });
    sessionsQueue = run.catch(() => {});
    return run;
  }

  function getSessionSecret() {
    const envSecret = typeof getEnvSessionSecret === "function" ? getEnvSessionSecret() : "";
    if (envSecret && envSecret.length >= 16) return envSecret;
    return configCache?.sessionSecret || "";
  }

  function isViewerEnvManaged() {
    const envPw = typeof getEnvViewerPassword === "function" ? getEnvViewerPassword() : "";
    return envPw.length > 0;
  }

  function isAdminEnvManaged() {
    const envPw = typeof getEnvAdminPassword === "function" ? getEnvAdminPassword() : "";
    return envPw.length > 0;
  }

  async function isViewerConfigured() {
    if (isViewerEnvManaged()) return true;
    const cfg = await readConfig();
    return isValidScryptRecord(cfg.viewerPasswordHash);
  }

  async function isAdminConfigured() {
    if (isAdminEnvManaged()) return true;
    const cfg = await readConfig();
    return isValidScryptRecord(cfg.adminPasswordHash);
  }

  async function verifyViewerPassword(candidate) {
    if (typeof candidate !== "string" || !candidate) return false;
    if (isViewerEnvManaged()) {
      return verifyPlaintextTimingSafe(candidate, getEnvViewerPassword());
    }
    const cfg = await readConfig();
    return verifyScryptHash(candidate, cfg.viewerPasswordHash);
  }

  async function verifyAdminPassword(candidate) {
    if (typeof candidate !== "string" || !candidate) return false;
    if (isAdminEnvManaged()) {
      return verifyPlaintextTimingSafe(candidate, getEnvAdminPassword());
    }
    const cfg = await readConfig();
    return verifyScryptHash(candidate, cfg.adminPasswordHash);
  }

  async function setViewerPassword(newPassword) {
    const hash = hashPasswordWithScrypt(newPassword);
    const nowIso = new Date().toISOString();
    await mutateConfig((draft) => {
      draft.viewerPasswordHash = hash;
      draft.viewerPasswordUpdatedAt = nowIso;
    });
    return { updatedAt: nowIso };
  }

  async function setAdminPassword(newPassword) {
    const hash = hashPasswordWithScrypt(newPassword);
    const nowIso = new Date().toISOString();
    await mutateConfig((draft) => {
      draft.adminPasswordHash = hash;
      draft.adminPasswordUpdatedAt = nowIso;
    });
    return { updatedAt: nowIso };
  }

  async function claimInitialAdminPassword(newPassword) {
    return mutateConfig((draft) => {
      if (isAdminEnvManaged() || isValidScryptRecord(draft.adminPasswordHash)) {
        return { alreadyClaimed: true };
      }
      const nowIso = new Date().toISOString();
      draft.adminPasswordHash = hashPasswordWithScrypt(newPassword);
      draft.adminPasswordUpdatedAt = nowIso;
      return { alreadyClaimed: false, updatedAt: nowIso };
    });
  }

  async function createSession({ role, displayName, rememberMe = false, userAgent = "" }) {
    const safeRole = role === ROLES.ADMIN ? ROLES.ADMIN : ROLES.VIEWER;
    const safeName =
      sanitizeDisplayName(displayName) || (safeRole === ROLES.ADMIN ? "Pastor / Admin" : "Viewer");
    const ua = parseUserAgentSummary(userAgent);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const refreshTtl = rememberMe ? REFRESH_TTL_REMEMBER_MS : REFRESH_TTL_DEFAULT_MS;
    const refreshToken = generateOpaqueToken(32);
    const session = {
      sessionId: `ses_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
      role: safeRole,
      displayName: safeName,
      refreshTokenHash: hashOpaqueToken(refreshToken),
      accessJti: crypto.randomUUID(),
      rememberMe: Boolean(rememberMe),
      deviceLabel: ua.deviceLabel,
      deviceType: ua.deviceType,
      os: ua.os,
      createdAt: nowIso,
      lastActivityAt: nowIso,
      expiresAt: nowMs + refreshTtl,
      revokedAt: null,
      revokedReason: ""
    };

    await mutateSessions((db) => {
      db.sessions.push(session);
    });

    return { session, refreshToken, refreshTtl };
  }

  async function findActiveSessionById(sessionId) {
    if (!sessionId || typeof sessionId !== "string") return null;
    const db = await readSessions();
    const now = Date.now();
    return (
      db.sessions.find((s) => s.sessionId === sessionId && !s.revokedAt && s.expiresAt > now) || null
    );
  }

  async function rotateSessionByRefreshToken(refreshToken) {
    if (!refreshToken || typeof refreshToken !== "string") return null;
    const incomingHash = hashOpaqueToken(refreshToken);
    const now = Date.now();
    return mutateSessions((db) => {
      const target = db.sessions.find((s) => s.refreshTokenHash === incomingHash);
      if (!target || target.revokedAt || target.expiresAt <= now) {
        return null;
      }
      const nextRefresh = generateOpaqueToken(32);
      const refreshTtl = target.rememberMe ? REFRESH_TTL_REMEMBER_MS : REFRESH_TTL_DEFAULT_MS;
      target.refreshTokenHash = hashOpaqueToken(nextRefresh);
      target.accessJti = crypto.randomUUID();
      target.lastActivityAt = new Date(now).toISOString();
      target.expiresAt = now + refreshTtl;
      return {
        session: { ...target },
        refreshToken: nextRefresh,
        refreshTtl
      };
    });
  }

  async function touchSessionActivity(sessionId) {
    if (!sessionId) return;
    await mutateSessions((db) => {
      const target = db.sessions.find((s) => s.sessionId === sessionId && !s.revokedAt);
      if (target) target.lastActivityAt = new Date().toISOString();
    }).catch(() => {});
  }

  async function revokeSessionById(sessionId, reason = "logout") {
    if (!sessionId) return false;
    return mutateSessions((db) => {
      const target = db.sessions.find((s) => s.sessionId === sessionId && !s.revokedAt);
      if (!target) return false;
      target.revokedAt = new Date().toISOString();
      target.revokedReason = reason;
      return true;
    });
  }

  async function revokeSessionByRefreshToken(refreshToken, reason = "logout") {
    if (!refreshToken) return false;
    const hash = hashOpaqueToken(refreshToken);
    return mutateSessions((db) => {
      const target = db.sessions.find((s) => s.refreshTokenHash === hash && !s.revokedAt);
      if (!target) return false;
      target.revokedAt = new Date().toISOString();
      target.revokedReason = reason;
      return true;
    });
  }

  async function revokeSessionsByRole(role, reason = "password_changed", exceptSessionId = "") {
    return mutateSessions((db) => {
      let count = 0;
      const nowIso = new Date().toISOString();
      for (const s of db.sessions) {
        if (s.role === role && !s.revokedAt && s.sessionId !== exceptSessionId) {
          s.revokedAt = nowIso;
          s.revokedReason = reason;
          count += 1;
        }
      }
      return count;
    });
  }

  return {
    init,
    readConfig,
    getSessionSecret,
    isViewerEnvManaged,
    isAdminEnvManaged,
    isViewerConfigured,
    isAdminConfigured,
    verifyViewerPassword,
    verifyAdminPassword,
    setViewerPassword,
    setAdminPassword,
    claimInitialAdminPassword,
    createSession,
    findActiveSessionById,
    rotateSessionByRefreshToken,
    touchSessionActivity,
    revokeSessionById,
    revokeSessionByRefreshToken,
    revokeSessionsByRole
  };
}
