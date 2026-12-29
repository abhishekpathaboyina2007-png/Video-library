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

export const SPLIT_FILES = Object.freeze({
  families: "families.json",
  devices: "devices.json",
  sessions: "sessions.json",
  loginHistory: "login-history.json",
  securityEvents: "security-events.json",
  auditLogs: "audit-logs.json"
});

export function normalizeIndianMobile(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return "";
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  let digits = trimmed.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  if (/^[6-9]\d{9}$/.test(digits)) {
    return digits;
  }
  return "";
}

export function validateIndianMobile(raw) {
  const clean = normalizeIndianMobile(raw);
  if (!clean) {
    return {
      ok: false,
      mobile: "",
      error: "Enter a valid 10-digit Indian mobile number starting with 6–9 (optional +91 or 0 prefix)."
    };
  }
  return { ok: true, mobile: clean, error: "" };
}

export function indianMobilesEqual(a, b) {
  const ia = normalizeIndianMobile(a);
  const ib = normalizeIndianMobile(b);
  if (ia && ib) return ia === ib;
  const da = String(a || "").replace(/\D/g, "");
  const db = String(b || "").replace(/\D/g, "");
  if (!da || !db) return false;
  if (da === db) return true;
  const minLen = Math.min(da.length, db.length);
  return minLen >= 10 && (da.endsWith(db) || db.endsWith(da));
}

export function normalizeMobile(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return "";
  const indian = normalizeIndianMobile(raw);
  if (indian) return indian;
  const str = String(raw || "");
  const digits = str.replace(/[^\d+]/g, "").trim();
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

export function sha256Buffer(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

export function generateOpaqueToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function generateReadableCode() {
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
  if (!/[A-Za-z]/.test(password) || (!/\d/.test(password) && !/[^A-Za-z0-9\s]/.test(password))) {
    return "Password must include letters plus at least one number or symbol (such as @).";
  }
  if (/^(.)\1+$/.test(password)) {
    return "Password is too simple. Please choose a stronger password.";
  }
  return "";
}

export const INTENDED_13_FAMILIES = Object.freeze([
  Object.freeze({ memberId: "FAM-001", familyName: "WILLIAM" }),
  Object.freeze({ memberId: "FAM-002", familyName: "SAMUEL" }),
  Object.freeze({ memberId: "FAM-003", familyName: "ANADH" }),
  Object.freeze({ memberId: "FAM-004", familyName: "AMOS" }),
  Object.freeze({ memberId: "FAM-005", familyName: "ANDREWS" }),
  Object.freeze({ memberId: "FAM-006", familyName: "YOHAN" }),
  Object.freeze({ memberId: "FAM-007", familyName: "JASHUVA" }),
  Object.freeze({ memberId: "FAM-008", familyName: "MOSES" }),
  Object.freeze({ memberId: "FAM-009", familyName: "ISRAEL" }),
  Object.freeze({ memberId: "FAM-010", familyName: "RAJENDERA" }),
  Object.freeze({ memberId: "FAM-011", familyName: "RAJKUMAR" }),
  Object.freeze({ memberId: "FAM-012", familyName: "ESTHER" }),
  Object.freeze({ memberId: "FAM-013", familyName: "SAROJINI" })
]);

export function normalizeLookupIdentifier(raw) {
  return String(raw || "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .trim();
}

export function hashPasswordWithScrypt(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { scryptSalt: salt, scryptHash: hash };
}

export function formatScryptHashString(record) {
  if (!record) return "";
  if (typeof record === "string") {
    const parsed = parseScryptHash(record);
    return parsed ? `scrypt$${parsed.scryptSalt}$${parsed.scryptHash}` : "";
  }
  if (typeof record.scryptSalt === "string" && typeof record.scryptHash === "string") {
    return `scrypt$${record.scryptSalt.trim()}$${record.scryptHash.trim()}`;
  }
  return "";
}

export function parseScryptHash(input) {
  if (!input) return null;
  if (typeof input === "object" && typeof input.scryptSalt === "string" && typeof input.scryptHash === "string") {
    const salt = input.scryptSalt.trim();
    const hash = input.scryptHash.trim();
    if (/^[0-9a-fA-F]{16,}$/.test(salt) && /^[0-9a-fA-F]{64,}$/.test(hash)) {
      return { scryptSalt: salt, scryptHash: hash };
    }
    return null;
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    const dollarMatch = /^scrypt\$([0-9a-fA-F]{16,})\$([0-9a-fA-F]{64,})$/.exec(trimmed);
    if (dollarMatch) {
      return { scryptSalt: dollarMatch[1], scryptHash: dollarMatch[2] };
    }
    const colonMatch = /^([0-9a-fA-F]{16,}):([0-9a-fA-F]{64,})$/.exec(trimmed);
    if (colonMatch) {
      return { scryptSalt: colonMatch[1], scryptHash: colonMatch[2] };
    }
  }
  return null;
}

export function verifyScryptHash(candidate, record) {
  const parsed = parseScryptHash(record);
  if (!parsed || typeof candidate !== "string") {
    return false;
  }
  try {
    const derived = crypto.scryptSync(candidate, parsed.scryptSalt, 64);
    const stored = Buffer.from(parsed.scryptHash, "hex");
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
      !user.isBlocked &&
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
    isBlocked: Boolean(user.isBlocked),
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
    blockedReason: user.blockedReason || "",
    blockedAt: user.blockedAt || null,
    blockedBy: user.blockedBy || "",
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
    schemaVersion: 2,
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
    schemaVersion: Number(raw.schemaVersion) || 2,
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

function dbToSplitPayloads(db) {
  return {
    [SPLIT_FILES.families]: {
      schemaVersion: db.schemaVersion || 2,
      migration: db.migration || null,
      counters: db.counters || { memberSeqByYear: {} },
      roles: db.roles,
      users: db.users,
      member_verification: db.member_verification,
      setup_tokens: db.setup_tokens,
      password_reset_tokens: db.password_reset_tokens,
      notifications: db.notifications
    },
    [SPLIT_FILES.devices]: {
      schemaVersion: 2,
      devices: db.registered_devices
    },
    [SPLIT_FILES.sessions]: {
      schemaVersion: 2,
      sessions: db.user_sessions
    },
    [SPLIT_FILES.loginHistory]: {
      schemaVersion: 2,
      entries: db.login_history
    },
    [SPLIT_FILES.securityEvents]: {
      schemaVersion: 2,
      events: db.security_events
    },
    [SPLIT_FILES.auditLogs]: {
      schemaVersion: 2,
      logs: db.audit_logs
    }
  };
}

const BACKUP_FILE_ALLOWLIST = [
  SPLIT_FILES.families,
  SPLIT_FILES.devices,
  SPLIT_FILES.sessions,
  SPLIT_FILES.loginHistory,
  SPLIT_FILES.securityEvents,
  SPLIT_FILES.auditLogs,
  "sermons.json",
  "app-config.json",
  "app-updates.json",
  "live-settings.json",
  "library-store.json"
];

export function createAuthStore({
  dataDir,
  legacyAdminAuthPath,
  getEnvAdminPassword = () => "",
  getBackupKeepCount = () => 30
}) {
  const legacyDbPath = path.join(dataDir, "church-auth.json");
  const familiesPath = path.join(dataDir, SPLIT_FILES.families);
  const devicesPath = path.join(dataDir, SPLIT_FILES.devices);
  const sessionsPath = path.join(dataDir, SPLIT_FILES.sessions);
  const loginHistoryPath = path.join(dataDir, SPLIT_FILES.loginHistory);
  const securityEventsPath = path.join(dataDir, SPLIT_FILES.securityEvents);
  const auditLogsPath = path.join(dataDir, SPLIT_FILES.auditLogs);
  const lockPath = path.join(dataDir, "church-auth.lock");
  const backupDir = path.join(dataDir, "backups");

  let writeChain = Promise.resolve();
  let initialized = false;
  let lastAutoBackupAt = 0;

  function maxBackups() {
    const n = Number(getBackupKeepCount());
    return Number.isInteger(n) && n >= 1 && n <= 500 ? n : 30;
  }

  function ensureDirsSync() {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    } else {
      try {
        fs.chmodSync(dataDir, 0o700);
      } catch {}
    }
  }

  function ensureBackupDirSync() {
    ensureDirsSync();
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    }
  }

  async function acquireFileLock(timeoutMs = 8000) {
    ensureDirsSync();
    const start = Date.now();
    while (true) {
      try {
        const handle = await fsp.open(lockPath, "wx", 0o600);
        await handle.writeFile(JSON.stringify({ pid: process.pid, at: Date.now() }), "utf8");
        return handle;
      } catch (err) {
        if (err?.code !== "EEXIST") throw err;
        try {
          const st = await fsp.stat(lockPath);
          if (Date.now() - st.mtimeMs > 15000) {
            await fsp.unlink(lockPath).catch(() => {});
            continue;
          }
        } catch {}
        if (Date.now() - start > timeoutMs) {
          throw new Error("Timed out acquiring storage lock.");
        }
        await new Promise((r) => setTimeout(r, 20));
      }
    }
  }

  async function releaseFileLock(handle) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    await fsp.unlink(lockPath).catch(() => {});
  }

  async function readStrictJson(filePath, requiredLabel) {
    if (!fs.existsSync(filePath)) return null;
    const text = await fsp.readFile(filePath, "utf8");
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Expected a JSON object");
      }
      return parsed;
    } catch (err) {
      throw new Error(
        `Corrupted data file "${requiredLabel}" (${filePath}): ${err.message}. ` +
          `Recovery: restore from a snapshot folder in .data/backups/ before restarting.`
      );
    }
  }

  async function writeAtomicText(filePath, text) {
    ensureDirsSync();
    const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmpPath, text, { encoding: "utf8", mode: 0o600 });
    await fsp.chmod(tmpPath, 0o600).catch(() => {});
    await fsp.rename(tmpPath, filePath);
    await fsp.chmod(filePath, 0o600).catch(() => {});
  }

  async function writeSplitDb(db, prevSerialized = null) {
    const payloads = dbToSplitPayloads(db);
    for (const [fileName, obj] of Object.entries(payloads)) {
      const text = JSON.stringify(obj, null, 2);
      if (prevSerialized && prevSerialized[fileName] === text) continue;
      await writeAtomicText(path.join(dataDir, fileName), text);
    }
  }

  async function loadSplitDbStrict() {
    const families = await readStrictJson(familiesPath, SPLIT_FILES.families);
    if (!families) return null;
    if (!Array.isArray(families.users)) {
      throw new Error(`Invalid ${SPLIT_FILES.families}: missing users array. Restore from .data/backups/.`);
    }
    const devices = (await readStrictJson(devicesPath, SPLIT_FILES.devices)) || { devices: [] };
    const sessions = (await readStrictJson(sessionsPath, SPLIT_FILES.sessions)) || { sessions: [] };
    const loginHistory = (await readStrictJson(loginHistoryPath, SPLIT_FILES.loginHistory)) || { entries: [] };
    const securityEvents = (await readStrictJson(securityEventsPath, SPLIT_FILES.securityEvents)) || { events: [] };
    const auditLogs = (await readStrictJson(auditLogsPath, SPLIT_FILES.auditLogs)) || { logs: [] };

    const db = normalizeDb({
      schemaVersion: families.schemaVersion || 2,
      migration: families.migration || null,
      counters: families.counters,
      roles: families.roles,
      users: families.users,
      member_verification: families.member_verification,
      setup_tokens: families.setup_tokens,
      password_reset_tokens: families.password_reset_tokens,
      notifications: families.notifications,
      registered_devices: Array.isArray(devices.devices) ? devices.devices : [],
      user_sessions: Array.isArray(sessions.sessions) ? sessions.sessions : [],
      login_history: Array.isArray(loginHistory.entries) ? loginHistory.entries : [],
      security_events: Array.isArray(securityEvents.events) ? securityEvents.events : [],
      audit_logs: Array.isArray(auditLogs.logs) ? auditLogs.logs : []
    });
    return db;
  }

  async function createBackup(label = "auto") {
    ensureBackupDirSync();
    const safeLabel = String(label || "auto").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "auto";
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const folderName = `snapshot-${safeLabel}-${stamp}`;
    const destDir = path.join(backupDir, folderName);
    await fsp.mkdir(destDir, { recursive: true, mode: 0o700 });

    const manifestFiles = {};
    let totalBytes = 0;
    for (const fileName of BACKUP_FILE_ALLOWLIST) {
      const src = path.join(dataDir, fileName);
      if (!fs.existsSync(src)) continue;
      const buf = await fsp.readFile(src);
      const dest = path.join(destDir, fileName);
      await fsp.writeFile(dest, buf, { mode: 0o600 });
      await fsp.chmod(dest, 0o600).catch(() => {});
      manifestFiles[fileName] = {
        sizeBytes: buf.length,
        sha256: sha256Buffer(buf)
      };
      totalBytes += buf.length;
    }

    if (Object.keys(manifestFiles).length === 0) {
      await fsp.rm(destDir, { recursive: true, force: true }).catch(() => {});
      return null;
    }

    const createdAt = new Date().toISOString();
    const manifest = {
      snapshotName: folderName,
      label: safeLabel,
      createdAt,
      fileCount: Object.keys(manifestFiles).length,
      totalBytes,
      files: manifestFiles
    };
    const manifestText = JSON.stringify(manifest, null, 2);
    await fsp.writeFile(path.join(destDir, "manifest.json"), manifestText, { encoding: "utf8", mode: 0o600 });
    await fsp.chmod(path.join(destDir, "manifest.json"), 0o600).catch(() => {});

    // Prune older snapshots ONLY while keeping at least 1 valid snapshot
    try {
      const keep = maxBackups();
      const allEntries = await fsp.readdir(backupDir, { withFileTypes: true });
      const snapDirs = allEntries
        .filter((e) => e.isDirectory() && /^snapshot-[a-zA-Z0-9_-]+$/.test(e.name))
        .map((e) => e.name)
        .sort()
        .reverse();
      if (snapDirs.length > Math.max(1, keep)) {
        for (const old of snapDirs.slice(Math.max(1, keep))) {
          await fsp.rm(path.join(backupDir, old), { recursive: true, force: true }).catch(() => {});
        }
      }
    } catch {}

    lastAutoBackupAt = Date.now();
    return {
      fileName: folderName,
      type: "snapshot",
      createdAt,
      fileCount: manifest.fileCount,
      sizeBytes: totalBytes,
      sha256: sha256Buffer(Buffer.from(manifestText, "utf8"))
    };
  }

  async function listBackups() {
    ensureBackupDirSync();
    const entries = await fsp.readdir(backupDir, { withFileTypes: true });
    const out = [];
    for (const ent of entries) {
      if (ent.isDirectory() && /^snapshot-[a-zA-Z0-9_-]+$/.test(ent.name)) {
        const manifestPath = path.join(backupDir, ent.name, "manifest.json");
        try {
          const text = await fsp.readFile(manifestPath, "utf8");
          const m = JSON.parse(text);
          out.push({
            fileName: ent.name,
            type: "snapshot",
            fileCount: m.fileCount || Object.keys(m.files || {}).length,
            sizeBytes: m.totalBytes || 0,
            sha256: sha256Buffer(Buffer.from(text, "utf8")),
            createdAt: m.createdAt || (await fsp.stat(manifestPath)).mtime.toISOString()
          });
        } catch {}
      } else if (ent.isFile() && /^church-auth-[a-zA-Z0-9_-]+\.json$/.test(ent.name)) {
        try {
          const full = path.join(backupDir, ent.name);
          const buf = await fsp.readFile(full);
          const st = await fsp.stat(full);
          out.push({
            fileName: ent.name,
            type: "legacy_json",
            fileCount: 1,
            sizeBytes: st.size,
            sha256: sha256Buffer(buf),
            createdAt: st.mtime.toISOString()
          });
        } catch {}
      }
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  function resolveSafeBackupPath(fileName) {
    const cleanName = path.basename(String(fileName || "").trim());
    if (!/^(snapshot-[a-zA-Z0-9_-]+|church-auth-[a-zA-Z0-9_-]+\.json)$/.test(cleanName)) {
      throw new Error("Invalid backup name.");
    }
    ensureBackupDirSync();
    const resolved = path.resolve(backupDir, cleanName);
    const basePrefix = backupDir.endsWith(path.sep) ? backupDir : backupDir + path.sep;
    if (!resolved.startsWith(basePrefix) || !fs.existsSync(resolved)) {
      throw new Error("Backup not found.");
    }
    return { cleanName, resolved };
  }

  async function verifyAndBuildBundle(fileName) {
    const { cleanName, resolved } = resolveSafeBackupPath(fileName);
    const st = await fsp.stat(resolved);
    if (st.isFile()) {
      const text = await fsp.readFile(resolved, "utf8");
      const parsed = JSON.parse(text);
      if (!parsed || !Array.isArray(parsed.users)) {
        throw new Error("Backup JSON is corrupted or invalid.");
      }
      return {
        name: cleanName,
        type: "legacy_json",
        createdAt: st.mtime.toISOString(),
        sha256: sha256Buffer(Buffer.from(text, "utf8")),
        data: parsed
      };
    }

    const manifestPath = path.join(resolved, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error("Snapshot manifest.json is missing.");
    }
    const manifest = JSON.parse(await fsp.readFile(manifestPath, "utf8"));
    const filesOut = {};
    for (const [fname, meta] of Object.entries(manifest.files || {})) {
      if (!BACKUP_FILE_ALLOWLIST.includes(fname)) continue;
      const fp = path.resolve(resolved, fname);
      if (!fp.startsWith(resolved + path.sep) || !fs.existsSync(fp)) {
        throw new Error(`Snapshot file missing: ${fname}`);
      }
      const buf = await fsp.readFile(fp);
      const actualHash = sha256Buffer(buf);
      if (meta?.sha256 && actualHash !== meta.sha256) {
        throw new Error(`Backup integrity check failed for ${fname}.`);
      }
      filesOut[fname] = JSON.parse(buf.toString("utf8"));
    }
    return {
      name: cleanName,
      type: "snapshot",
      createdAt: manifest.createdAt,
      fileCount: Object.keys(filesOut).length,
      files: filesOut
    };
  }

  async function restoreBackup(fileName) {
    const { cleanName, resolved } = resolveSafeBackupPath(fileName);
    const st = await fsp.stat(resolved);
    const lockHandle = await acquireFileLock();
    try {
      const safety = await createBackup("pre-restore");
      if (st.isFile()) {
        const raw = await fsp.readFile(resolved, "utf8");
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.users)) {
          throw new Error("Backup file is invalid or corrupted.");
        }
        await writeSplitDb(normalizeDb(parsed));
        return { restoredFrom: cleanName, safetyBackup: safety?.fileName || null, userCount: parsed.users.length };
      }

      const bundle = await verifyAndBuildBundle(cleanName);
      const fam = bundle.files[SPLIT_FILES.families];
      if (!fam || !Array.isArray(fam.users)) {
        throw new Error("Snapshot is missing a valid families.json file.");
      }
      for (const [fname, obj] of Object.entries(bundle.files)) {
        if (!BACKUP_FILE_ALLOWLIST.includes(fname)) continue;
        await writeAtomicText(path.join(dataDir, fname), JSON.stringify(obj, null, 2));
      }
      return {
        restoredFrom: cleanName,
        safetyBackup: safety?.fileName || null,
        userCount: fam.users.length,
        verifiedFiles: Object.keys(bundle.files).length
      };
    } finally {
      await releaseFileLock(lockHandle);
    }
  }

  async function backupLegacyFileIfNeeded() {
    if (!legacyAdminAuthPath || !fs.existsSync(legacyAdminAuthPath)) return null;
    try {
      ensureBackupDirSync();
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

  function revokeSessionsForDevice(db, deviceId, reason, actorMemberId = "SYSTEM") {
    const nowIso = new Date().toISOString();
    let count = 0;
    for (const s of db.user_sessions) {
      if (s.deviceId === deviceId && !s.revokedAt) {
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

    let db = await loadSplitDbStrict();
    let dirty = false;

    if (!db) {
      // Automatically migrate legacy single-file church-auth.json if present
      if (fs.existsSync(legacyDbPath)) {
        const legacyRaw = await readStrictJson(legacyDbPath, "church-auth.json");
        db = normalizeDb(legacyRaw);
        db.schemaVersion = 2;
        db.migration = {
          ...(db.migration || {}),
          splitMigratedFrom: "church-auth.json",
          splitMigratedAt: new Date().toISOString()
        };
        dirty = true;
      } else {
        db = emptyDb();
        dirty = true;
      }
    } else if (fs.existsSync(legacyDbPath)) {
      // Safe recovery: if families.json only contains a passwordless env shell
      // and a populated legacy church-auth.json was restored into DATA_DIR,
      // merge missing accounts without overwriting any existing records.
      const hasAnyHashedUser = db.users.some((u) => Boolean(u.passwordHash));
      if (!hasAnyHashedUser) {
        const legacyRaw = await readStrictJson(legacyDbPath, "church-auth.json").catch(() => null);
        const legacyDb = legacyRaw ? normalizeDb(legacyRaw) : null;
        if (legacyDb && legacyDb.users.length > 0) {
          const existingIds = new Set(db.users.map((u) => String(u.memberId || "").toUpperCase()));
          let mergedCount = 0;
          for (const lu of legacyDb.users) {
            const key = String(lu.memberId || "").toUpperCase();
            if (!key || existingIds.has(key)) continue;
            db.users.push(lu);
            existingIds.add(key);
            mergedCount += 1;
          }
          if (mergedCount > 0) {
            db.migration = {
              ...(db.migration || {}),
              legacyMergedFrom: "church-auth.json",
              legacyMergedCount: mergedCount,
              legacyMergedAt: new Date().toISOString()
            };
            dirty = true;
          }
        }
      }
    }

    // Safe recovery for Cloud Run/preview DATA_DIR=data when only a passwordless env shell
    // exists in data/families.json while .data/families.json holds the 14 preserved accounts.
    // Never modifies or overwrites .data/families.json (read-only source).
    const defaultDotDataFamilies = path.resolve(process.cwd(), ".data", "families.json");
    if (
      path.resolve(dataDir) === path.resolve(process.cwd(), "data") &&
      !db.users.some((u) => Boolean(u.passwordHash)) &&
      fs.existsSync(defaultDotDataFamilies)
    ) {
      const seedRaw = await readStrictJson(defaultDotDataFamilies, ".data/families.json").catch(() => null);
      const seedDb = seedRaw ? normalizeDb(seedRaw) : null;
      if (seedDb && seedDb.users.some((u) => Boolean(u.passwordHash))) {
        const hasImportedSuperAdmin = seedDb.users.some(
          (u) => u.role === ROLES.SUPER_ADMIN && Boolean(u.passwordHash)
        );
        if (hasImportedSuperAdmin) {
          db.users = db.users.filter((u) => !(u.isEnvManaged && !u.passwordHash));
        }
        const existingIds = new Set(db.users.map((u) => String(u.memberId || "").toUpperCase()));
        let importedCount = 0;
        for (const su of seedDb.users) {
          const key = String(su.memberId || "").toUpperCase();
          if (!key || existingIds.has(key)) continue;
          db.users.push(su);
          existingIds.add(key);
          importedCount += 1;
        }
        if (seedDb.counters?.memberSeqByYear && typeof seedDb.counters.memberSeqByYear === "object") {
          db.counters = {
            ...(db.counters || {}),
            memberSeqByYear: {
              ...(seedDb.counters.memberSeqByYear || {}),
              ...((db.counters && db.counters.memberSeqByYear) || {})
            }
          };
        }
        if (importedCount > 0) {
          db.migration = {
            ...(db.migration || {}),
            recoveredFromDotDataAt: new Date().toISOString(),
            recoveredAccountsCount: importedCount
          };
          dirty = true;
        }
      }
    }

    // Preserve existing legacy Pastor/Admin account if present and no super_admin exists yet
    const hasSuperAdmin = db.users.some((u) => u.role === ROLES.SUPER_ADMIN);
    if (!hasSuperAdmin && legacyAdminAuthPath && fs.existsSync(legacyAdminAuthPath)) {
      const legacy = await readStrictJson(legacyAdminAuthPath, "admin-auth.json").catch(() => null);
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
          fullName: "Pastor / Super Admin",
          mobile: "",
          email: "",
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
        dirty = true;
      }
    }

    // Optional env override (never required)
    const envPw = getEnvAdminPassword();
    if (envPw && !db.users.some((u) => u.role === ROLES.SUPER_ADMIN)) {
      const nowIso = new Date().toISOString();
      const memberId = allocateNextMemberId(db);
      db.users.push({
        id: `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        memberId,
        fullName: "Pastor / Super Admin",
        mobile: "",
        email: "",
        profilePhotoUrl: "",
        familyInfo: "",
        role: ROLES.SUPER_ADMIN,
        permissions: [...ALL_ADMIN_PERMISSIONS],
        status: ACCOUNT_STATUSES.APPROVED,
        verificationStatus: VERIFICATION_STATUSES.VERIFIED,
        mustSetPassword: false,
        passwordHash: null,
        passwordUpdatedAt: nowIso,
        adminNotes: "Managed via optional ADMIN_PASSWORD override.",
        createdAt: nowIso,
        createdBy: "env",
        updatedAt: nowIso,
        lastLoginAt: null,
        lastLoginDevice: "",
        isEnvManaged: true
      });
      dirty = true;
    }

    if (dirty) {
      await writeSplitDb(db);
    }
    // Ensure all split files exist on disk with 0600 permissions
    const payloads = dbToSplitPayloads(db);
    for (const [fileName, obj] of Object.entries(payloads)) {
      const fp = path.join(dataDir, fileName);
      if (!fs.existsSync(fp)) {
        await writeAtomicText(fp, JSON.stringify(obj, null, 2));
      } else {
        await fsp.chmod(fp, 0o600).catch(() => {});
      }
    }
  }

  async function readDb() {
    await initInternal();
    const db = await loadSplitDbStrict();
    return db || emptyDb();
  }

  function mutate(fn) {
    const task = writeChain.then(async () => {
      await initInternal();
      const lockHandle = await acquireFileLock();
      try {
        const db = (await loadSplitDbStrict()) || emptyDb();
        const prevPayloads = dbToSplitPayloads(db);
        const prevSerialized = {};
        for (const [k, v] of Object.entries(prevPayloads)) {
          prevSerialized[k] = JSON.stringify(v, null, 2);
        }

        const result = await fn(db);
        pruneExpiredTokens(db);
        if (Date.now() - lastAutoBackupAt > 30 * 60 * 1000 && fs.existsSync(familiesPath)) {
          await createBackup("auto").catch(() => {});
        }
        await writeSplitDb(db, prevSerialized);
        return result;
      } finally {
        await releaseFileLock(lockHandle);
      }
    });
    writeChain = task.catch(() => {});
    return task;
  }

  async function detectReusedRefreshToken(presentedRawToken) {
    const tokenHash = hashOpaqueToken(presentedRawToken);
    const db = await readDb();
    for (const s of db.user_sessions) {
      if (
        Array.isArray(s.usedRefreshTokenHashes) &&
        s.usedRefreshTokenHashes.includes(tokenHash) &&
        s.refreshTokenHash !== tokenHash
      ) {
        return { reused: true, sessionId: s.sessionId, userId: s.userId };
      }
    }
    return { reused: false };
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

  function normalizeLookupIdentifier(raw) {
    return String(raw || "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\u00A0/g, " ")
      .replace(/[\u2010-\u2015\u2212]/g, "-")
      .trim();
  }

  function findUserByIdentifier(db, identifier) {
    const raw = normalizeLookupIdentifier(identifier);
    if (!raw) return null;
    const upper = raw.toUpperCase();
    const byId = db.users.find((u) => normalizeLookupIdentifier(u.memberId).toUpperCase() === upper);
    if (byId) return byId;

    const compactInput = upper.replace(/[\s_-]+/g, "");
    if (/^[A-Z0-9]{3,}$/.test(compactInput) && /[A-Z]/.test(compactInput) && /[0-9]/.test(compactInput)) {
      const byCompactId = db.users.find(
        (u) => normalizeLookupIdentifier(u.memberId).toUpperCase().replace(/[\s_-]+/g, "") === compactInput
      );
      if (byCompactId) return byCompactId;
    }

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
      if (user.isEnvManaged) return false;
    }
    if (!user.passwordHash) return false;
    return verifyScryptHash(password, user.passwordHash);
  }

  return {
    engine: "json",
    dbPath: familiesPath,
    files: {
      families: familiesPath,
      devices: devicesPath,
      sessions: sessionsPath,
      loginHistory: loginHistoryPath,
      securityEvents: securityEventsPath,
      auditLogs: auditLogsPath
    },
    readDb,
    mutate,
    allocateNextMemberId,
    appendAuditLog,
    appendSecurityEvent,
    appendNotification,
    appendVerificationRecord,
    revokeSessionsForUser,
    revokeSessionsForDevice,
    findUserByIdentifier,
    isEnvPasswordActiveForUser,
    verifyUserPassword,
    detectReusedRefreshToken,
    createBackup,
    listBackups,
    verifyAndBuildBundle,
    restoreBackup,
    async init() {
      await initInternal();
    }
  };
}
