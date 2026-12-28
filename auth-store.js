import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

export const ROLES = Object.freeze({
  SUPER_ADMIN: "super_admin",
  CHURCH_ADMIN: "church_admin",
  MEMBER: "member"
});

export const ACCOUNT_STATUSES = Object.freeze({
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  SUSPENDED: "SUSPENDED",
  REVOKED: "REVOKED",
  INACTIVE: "INACTIVE"
});

export const VERIFICATION_STATUSES = Object.freeze({
  PENDING: "PENDING",
  VERIFIED: "VERIFIED",
  REJECTED: "REJECTED"
});

export const ALL_ADMIN_PERMISSIONS = Object.freeze([
  "members.create",
  "members.edit",
  "members.verify",
  "members.approve",
  "members.suspend",
  "members.reset_password",
  "monitoring.view_logins",
  "sessions.manage",
  "videos.manage",
  "live.manage"
]);

export const DEFAULT_CHURCH_ADMIN_PERMISSIONS = Object.freeze([
  "members.create",
  "members.edit",
  "members.verify",
  "members.approve",
  "monitoring.view_logins",
  "videos.manage",
  "live.manage"
]);

export const ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000;
export const REFRESH_TTL_DEFAULT_MS = 12 * 60 * 60 * 1000;
export const REFRESH_TTL_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
export const SETUP_TOKEN_TTL_MS = 72 * 60 * 60 * 1000;
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

const MAX_LOGIN_HISTORY = 5000;
const MAX_SECURITY_EVENTS = 2000;
const MAX_AUDIT_LOGS = 5000;
const MAX_NOTIFICATIONS = 2000;

export function normalizeMobile(raw) {
  if (typeof raw !== "string") return "";
  const digits = raw.replace(/[^\d+]/g, "").trim();
  const onlyDigits = digits.replace(/\D/g, "");
  if (onlyDigits.length < 7 || onlyDigits.length > 15) return "";
  return digits.startsWith("+") ? `+${onlyDigits}` : onlyDigits;
}

export function normalizeEmail(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim().toLowerCase().slice(0, 160);
  if (!trimmed) return "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) return "";
  return trimmed;
}

export function safeHttpsPhotoUrl(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length > 500) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function sanitizeText(raw, maxLen) {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, maxLen);
}

export function maskIdentifier(raw) {
  const s = String(raw || "").trim();
  if (!s) return "(empty)";
  if (s.length <= 3) return "***";
  if (s.startsWith("ST-") && s.length >= 10) {
    return `${s.slice(0, 8)}****`;
  }
  return `${s.slice(0, 2)}${"*".repeat(Math.min(8, Math.max(2, s.length - 4)))}${s.slice(-2)}`;
}

export function hashOpaqueToken(token) {
  return crypto.createHash("sha256").update(String(token || ""), "utf8").digest("hex");
}

export function generateOpaqueToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function generateReadableCode() {
  // High-entropy (~96 bits) single-use code grouped cleanly for verbal/in-person handoff
  const raw = crypto.randomBytes(12).toString("hex").toUpperCase();
  return `${raw.slice(0, 6)}-${raw.slice(6, 12)}-${raw.slice(12, 18)}-${raw.slice(18, 24)}`;
}

export function validatePasswordStrength(password) {
  if (typeof password !== "string") {
    return "Password is required.";
  }
  if (password.length < 8 || password.length > 256) {
    return "Password must be between 8 and 256 characters.";
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Password must include at least one letter and one number.";
  }
  if (/^(.)\1+$/.test(password)) {
    return "Password is too simple. Please choose a stronger password.";
  }
  return "";
}

export function hashPasswordWithScrypt(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { scryptSalt: salt, scryptHash: hash };
}

export function verifyScryptHash(candidate, record) {
  if (!record || typeof record.scryptSalt !== "string" || typeof record.scryptHash !== "string") {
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
  const a = crypto.createHash("sha256").update(String(candidate || ""), "utf8").digest();
  const b = crypto.createHash("sha256").update(String(expected || ""), "utf8").digest();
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

export function getApproxLocationFromHeaders(headers) {
  const country = sanitizeText(
    headers?.["cf-ipcountry"] ||
      headers?.["x-appengine-country"] ||
      headers?.["x-vercel-ip-country"] ||
      "",
    12
  );
  const region = sanitizeText(
    headers?.["x-appengine-region"] || headers?.["x-vercel-ip-country-region"] || "",
    40
  );
  const city = sanitizeText(
    headers?.["x-appengine-city"] || headers?.["x-vercel-ip-city"] || "",
    60
  );
  const parts = [city, region, country].filter((p) => p && p !== "ZZ" && p !== "XX");
  if (!parts.length) return "Unavailable (no geo header)";
  return `${parts.join(", ")} (approx., IP-derived)`;
}

export function sanitizePermissionsList(input) {
  if (!Array.isArray(input)) return [];
  const allowed = new Set(ALL_ADMIN_PERMISSIONS);
  const out = [];
  for (const item of input) {
    if (typeof item === "string" && allowed.has(item) && !out.includes(item)) {
      out.push(item);
    }
  }
  return out;
}

export function userHasPermission(user, permission) {
  if (!user) return false;
  if (user.role === ROLES.SUPER_ADMIN) return true;
  if (user.role !== ROLES.CHURCH_ADMIN) return false;
  return Array.isArray(user.permissions) && user.permissions.includes(permission);
}

export function isUserActiveApproved(user) {
  return Boolean(
    user &&
      user.status === ACCOUNT_STATUSES.APPROVED &&
      user.verificationStatus === VERIFICATION_STATUSES.VERIFIED
  );
}

export function toPublicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    memberId: user.memberId,
    fullName: user.fullName,
    mobile: user.mobile || "",
    email: user.email || "",
    profilePhotoUrl: user.profilePhotoUrl || "",
    familyInfo: user.familyInfo || "",
    role: user.role,
    permissions:
      user.role === ROLES.SUPER_ADMIN
        ? [...ALL_ADMIN_PERMISSIONS]
        : user.role === ROLES.CHURCH_ADMIN
        ? [...(user.permissions || [])]
        : [],
    status: user.status,
    verificationStatus: user.verificationStatus,
    mustSetPassword: Boolean(user.mustSetPassword),
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt || null,
    lastLoginDevice: user.lastLoginDevice || ""
  };
}

export function toAdminUser(user) {
  if (!user) return null;
  return {
    ...toPublicUser(user),
    adminNotes: user.adminNotes || "",
    createdBy: user.createdBy || "",
    updatedAt: user.updatedAt || user.createdAt,
    hasPassword: Boolean(user.passwordHash || user.isEnvManaged),
    passwordUpdatedAt: user.passwordUpdatedAt || null,
    isEnvManaged: Boolean(user.isEnvManaged)
  };
}

function emptyDb() {
  return {
    schemaVersion: 1,
    migration: null,
    counters: { memberSeqByYear: {} },
    roles: {
      super_admin: { label: "Super Admin / Pastor", permissions: [...ALL_ADMIN_PERMISSIONS] },
      church_admin: { label: "Church Admin", permissions: [...DEFAULT_CHURCH_ADMIN_PERMISSIONS] },
      member: { label: "Church Member", permissions: [] }
    },
    users: [],
    member_verification: [],
    setup_tokens: [],
    password_reset_tokens: [],
    user_sessions: [],
    registered_devices: [],
    login_history: [],
    security_events: [],
    notifications: [],
    audit_logs: []
  };
}

function normalizeDb(raw) {
  const base = emptyDb();
  if (!raw || typeof raw !== "object") return base;
  return {
    schemaVersion: Number(raw.schemaVersion) || 1,
    migration: raw.migration || null,
    counters: {
      memberSeqByYear:
        raw.counters?.memberSeqByYear && typeof raw.counters.memberSeqByYear === "object"
          ? { ...raw.counters.memberSeqByYear }
          : {}
    },
    roles: raw.roles && typeof raw.roles === "object" ? raw.roles : base.roles,
    users: Array.isArray(raw.users) ? raw.users : [],
    member_verification: Array.isArray(raw.member_verification) ? raw.member_verification : [],
    setup_tokens: Array.isArray(raw.setup_tokens) ? raw.setup_tokens : [],
    password_reset_tokens: Array.isArray(raw.password_reset_tokens) ? raw.password_reset_tokens : [],
    user_sessions: Array.isArray(raw.user_sessions) ? raw.user_sessions : [],
    registered_devices: Array.isArray(raw.registered_devices) ? raw.registered_devices : [],
    login_history: Array.isArray(raw.login_history) ? raw.login_history : [],
    security_events: Array.isArray(raw.security_events) ? raw.security_events : [],
    notifications: Array.isArray(raw.notifications) ? raw.notifications : [],
    audit_logs: Array.isArray(raw.audit_logs) ? raw.audit_logs : []
  };
}

export function createAuthStore({ dataDir, legacyAdminAuthPath, getEnvAdminPassword }) {
  const dbPath = path.join(dataDir, "church-auth.json");
  const backupDir = path.join(dataDir, "backups");
  let writeChain = Promise.resolve();
  let initialized = false;

  function ensureDirsSync() {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    }
  }

  async function readRaw(filePath, fallback) {
    try {
      const text = await fsp.readFile(filePath, "utf8");
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === "object" ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  async function writeAtomic(filePath, payload) {
    ensureDirsSync();
    const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmpPath, JSON.stringify(payload, null, 2), {
      encoding: "utf8",
      mode: 0o600
    });
    await fsp.rename(tmpPath, filePath);
  }

  async function backupLegacyFileIfNeeded() {
    if (!fs.existsSync(legacyAdminAuthPath)) return null;
    try {
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const dest = path.join(backupDir, `admin-auth.${stamp}.json`);
      await fsp.copyFile(legacyAdminAuthPath, dest);
      await fsp.chmod(dest, 0o600).catch(() => {});
      return dest;
    } catch {
      return null;
    }
  }

  function allocateNextMemberId(db, year = new Date().getUTCFullYear()) {
    const key = String(year);
    const existingIds = new Set(db.users.map((u) => String(u.memberId || "").toUpperCase()));
    let seq = Number(db.counters.memberSeqByYear[key]) || 0;
    // Scan existing IDs so a counter reset or manual edit can never collide or reuse an ID
    for (const id of existingIds) {
      const match = new RegExp(`^ST-${key}-(\\d+)$`).exec(id);
      if (match) {
        seq = Math.max(seq, Number(match[1]));
      }
    }
    let candidate;
    do {
      seq += 1;
      candidate = `ST-${key}-${String(seq).padStart(4, "0")}`;
    } while (existingIds.has(candidate));
    db.counters.memberSeqByYear[key] = seq;
    return candidate;
  }

  function appendAuditLog(db, { actor, action, targetType, targetId, summary }) {
    db.audit_logs.unshift({
      id: `aud_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      actorId: actor?.id || "system",
      actorMemberId: actor?.memberId || "SYSTEM",
      actorRole: actor?.role || "system",
      action,
      targetType: targetType || "",
      targetId: targetId || "",
      summary: sanitizeText(summary, 300),
      createdAt: new Date().toISOString()
    });
    if (db.audit_logs.length > MAX_AUDIT_LOGS) {
      db.audit_logs.length = MAX_AUDIT_LOGS;
    }
  }

  function appendSecurityEvent(db, { type, severity = "info", userId = "", memberId = "", message, meta = {} }) {
    const evt = {
      id: `sec_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      type,
      severity,
      userId,
      memberId,
      message: sanitizeText(message, 300),
      meta,
      acknowledgedBy: null,
      acknowledgedAt: null,
      createdAt: new Date().toISOString()
    };
    db.security_events.unshift(evt);
    if (db.security_events.length > MAX_SECURITY_EVENTS) {
      db.security_events.length = MAX_SECURITY_EVENTS;
    }
    return evt;
  }

  function appendNotification(db, { recipientUserId = null, recipientRole = null, type, title, message }) {
    db.notifications.unshift({
      id: `ntf_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      recipientUserId,
      recipientRole,
      type,
      title: sanitizeText(title, 120),
      message: sanitizeText(message, 360),
      readAt: null,
      createdAt: new Date().toISOString()
    });
    if (db.notifications.length > MAX_NOTIFICATIONS) {
      db.notifications.length = MAX_NOTIFICATIONS;
    }
  }

  function appendVerificationRecord(
    db,
    { user, previousStatus, newStatus, previousVerification, newVerification, actor, reason = "", internalNote = "" }
  ) {
    db.member_verification.unshift({
      id: `ver_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      userId: user.id,
      memberId: user.memberId,
      previousStatus,
      newStatus,
      previousVerification,
      newVerification,
      actorId: actor?.id || "system",
      actorMemberId: actor?.memberId || "SYSTEM",
      actorRole: actor?.role || "system",
      reason: sanitizeText(reason, 240),
      internalNote: sanitizeText(internalNote, 500),
      createdAt: new Date().toISOString()
    });
  }

  function revokeSessionsForUser(db, userId, reason, actorMemberId = "SYSTEM", exceptSessionId = "") {
    const nowIso = new Date().toISOString();
    let count = 0;
    for (const s of db.user_sessions) {
      if (s.userId === userId && !s.revokedAt && s.sessionId !== exceptSessionId) {
        s.revokedAt = nowIso;
        s.revokedReason = reason;
        s.revokedBy = actorMemberId;
        count += 1;
      }
    }
    return count;
  }

  function pruneExpiredTokens(db) {
    const now = Date.now();
    const keepCutoff = now - 30 * 24 * 60 * 60 * 1000;
    db.setup_tokens = db.setup_tokens.filter((t) => !t.usedAt || new Date(t.usedAt).getTime() > keepCutoff);
    db.password_reset_tokens = db.password_reset_tokens.filter(
      (t) => !t.usedAt || new Date(t.usedAt).getTime() > keepCutoff
    );
    db.user_sessions = db.user_sessions.filter((s) => {
      if (!s.revokedAt && s.expiresAt > now) return true;
      return (s.expiresAt || 0) > keepCutoff;
    });
  }

  async function initInternal() {
    if (initialized) return;
    initialized = true;
    ensureDirsSync();
    const existing = await readRaw(dbPath, null);
    const db = normalizeDb(existing);
    let dirty = !existing;

    // Preserve existing Pastor/Admin account by migrating .data/admin-auth.json if present
    const hasSuperAdmin = db.users.some((u) => u.role === ROLES.SUPER_ADMIN);
    if (!hasSuperAdmin) {
      const legacy = await readRaw(legacyAdminAuthPath, null);
      if (
        legacy &&
        typeof legacy.scryptSalt === "string" &&
        typeof legacy.scryptHash === "string" &&
        legacy.scryptSalt.length >= 16 &&
        legacy.scryptHash.length === 128
      ) {
        await backupLegacyFileIfNeeded();
        const nowIso = new Date().toISOString();
        const memberId = allocateNextMemberId(db);
        const superUser = {
          id: `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          memberId,
          fullName: sanitizeText(process.env.SUPER_ADMIN_NAME || "Pastor / Super Admin", 120),
          mobile: normalizeMobile(process.env.SUPER_ADMIN_MOBILE || ""),
          email: normalizeEmail(process.env.SUPER_ADMIN_EMAIL || ""),
          profilePhotoUrl: "",
          familyInfo: "",
          role: ROLES.SUPER_ADMIN,
          permissions: [...ALL_ADMIN_PERMISSIONS],
          status: ACCOUNT_STATUSES.APPROVED,
          verificationStatus: VERIFICATION_STATUSES.VERIFIED,
          mustSetPassword: false,
          passwordHash: {
            scryptSalt: legacy.scryptSalt,
            scryptHash: legacy.scryptHash
          },
          passwordUpdatedAt: legacy.updatedAt || legacy.createdAt || nowIso,
          adminNotes: "Migrated automatically from legacy Pastor Admin account.",
          createdAt: legacy.createdAt || nowIso,
          createdBy: "migration",
          updatedAt: nowIso,
          lastLoginAt: null,
          lastLoginDevice: "",
          isEnvManaged: false
        };
        db.users.push(superUser);
        db.migration = {
          source: "admin-auth.json",
          migratedAt: nowIso,
          migratedMemberId: memberId
        };
        appendVerificationRecord(db, {
          user: superUser,
          previousStatus: "LEGACY",
          newStatus: ACCOUNT_STATUSES.APPROVED,
          previousVerification: "LEGACY",
          newVerification: VERIFICATION_STATUSES.VERIFIED,
          actor: null,
          reason: "Legacy Pastor Admin account preserved during auth migration"
        });
        appendAuditLog(db, {
          actor: null,
          action: "migration.legacy_super_admin",
          targetType: "user",
          targetId: superUser.id,
          summary: `Migrated existing Pastor Admin account to ${memberId}`
        });
        dirty = true;
      }
    }

    // If ADMIN_PASSWORD env secret is set and no super_admin exists yet, create a metadata-only
    // super_admin shell whose password is ALWAYS checked against process.env.ADMIN_PASSWORD.
    const envPw = getEnvAdminPassword();
    if (envPw && !db.users.some((u) => u.role === ROLES.SUPER_ADMIN)) {
      const nowIso = new Date().toISOString();
      const memberId = allocateNextMemberId(db);
      const superUser = {
        id: `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        memberId,
        fullName: sanitizeText(process.env.SUPER_ADMIN_NAME || "Pastor / Super Admin", 120),
        mobile: normalizeMobile(process.env.SUPER_ADMIN_MOBILE || ""),
        email: normalizeEmail(process.env.SUPER_ADMIN_EMAIL || ""),
        profilePhotoUrl: "",
        familyInfo: "",
        role: ROLES.SUPER_ADMIN,
        permissions: [...ALL_ADMIN_PERMISSIONS],
        status: ACCOUNT_STATUSES.APPROVED,
        verificationStatus: VERIFICATION_STATUSES.VERIFIED,
        mustSetPassword: false,
        passwordHash: null,
        passwordUpdatedAt: nowIso,
        adminNotes: "Managed via ADMIN_PASSWORD environment secret.",
        createdAt: nowIso,
        createdBy: "env",
        updatedAt: nowIso,
        lastLoginAt: null,
        lastLoginDevice: "",
        isEnvManaged: true
      };
      db.users.push(superUser);
      dirty = true;
    }

    if (dirty) {
      await writeAtomic(dbPath, db);
    }
  }

  async function readDb() {
    await initInternal();
    const raw = await readRaw(dbPath, null);
    return normalizeDb(raw);
  }

  function mutate(fn) {
    const task = writeChain.then(async () => {
      await initInternal();
      const raw = await readRaw(dbPath, null);
      const db = normalizeDb(raw);
      const result = await fn(db);
      pruneExpiredTokens(db);
      await writeAtomic(dbPath, db);
      return result;
    });
    writeChain = task.catch(() => {});
    return task;
  }

  function mobilesMatch(a, b) {
    const da = String(a || "").replace(/\D/g, "");
    const dbDigits = String(b || "").replace(/\D/g, "");
    if (!da || !dbDigits) return false;
    if (da === dbDigits) return true;
    const minLen = Math.min(da.length, dbDigits.length);
    if (minLen >= 10) {
      return da.endsWith(dbDigits) || dbDigits.endsWith(da);
    }
    return false;
  }

  function findUserByIdentifier(db, identifier) {
    const raw = String(identifier || "").trim();
    if (!raw) return null;
    const upper = raw.toUpperCase();
    // Exact Member ID match (case-insensitive)
    const byId = db.users.find((u) => String(u.memberId || "").toUpperCase() === upper);
    if (byId) return byId;

    // Compact Member ID match (ignores accidental spaces/hyphens, e.g. ST20260002 -> ST-2026-0002)
    const compactInput = upper.replace(/[\s-]+/g, "");
    if (/^[A-Z]{2,}[0-9]+$/.test(compactInput)) {
      const byCompactId = db.users.find(
        (u) => String(u.memberId || "").toUpperCase().replace(/[\s-]+/g, "") === compactInput
      );
      if (byCompactId) return byCompactId;
    }

    // Mobile number match (exact digits or >=10-digit national suffix for country code variants)
    const inputDigits = raw.replace(/\D/g, "");
    if (inputDigits.length >= 7) {
      const byMobile = db.users.find((u) => mobilesMatch(u.mobile, inputDigits));
      if (byMobile) return byMobile;
    }
    return null;
  }

  function isEnvPasswordActiveForUser(user) {
    return Boolean(user && user.role === ROLES.SUPER_ADMIN && getEnvAdminPassword().length > 0 && user.isEnvManaged);
  }

  function verifyUserPassword(user, password) {
    if (!user || typeof password !== "string" || !password.length || password.length > 256) {
      return false;
    }
    const envPw = getEnvAdminPassword();
    if (envPw && user.role === ROLES.SUPER_ADMIN) {
      if (verifyPlaintextTimingSafe(password, envPw)) return true;
      // When env secret is configured and user is strictly env-managed, reject other passwords
      if (user.isEnvManaged) return false;
    }
    if (!user.passwordHash) return false;
    return verifyScryptHash(password, user.passwordHash);
  }

  return {
    dbPath,
    readDb,
    mutate,
    allocateNextMemberId,
    appendAuditLog,
    appendSecurityEvent,
    appendNotification,
    appendVerificationRecord,
    revokeSessionsForUser,
    findUserByIdentifier,
    isEnvPasswordActiveForUser,
    verifyUserPassword,
    async init() {
      await initInternal();
    }
  };
}
