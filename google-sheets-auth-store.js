/* ==========================================================
   SHALOM TABERNACLE — GOOGLE SHEETS FAMILY AUTH STORE
   Backend-only authoritative Google Sheets integration using
   the official `googleapis` SDK and a Google Cloud Service Account.

   SECURITY INVARIANTS:
   - Runs strictly on the Node.js backend; never exposed to browser JS.
   - Fails closed: if configured and Google Sheets is unreachable or quota-limited,
     authentication throws SheetsUnavailableError (HTTP 503), never falling back
     to stale cached credentials and never falsely returning "Invalid Credentials".
   - Never writes plaintext passwords, private keys, or tokens into Sheets or logs.
   - Uses scrypt$<saltHex>$<hashHex> for Password_Hash values.
   ========================================================== */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { google } from "googleapis";
import {
  ACCOUNT_STATUSES,
  ALL_ADMIN_PERMISSIONS,
  DEFAULT_CHURCH_ADMIN_PERMISSIONS,
  INTENDED_13_FAMILIES,
  ROLES,
  VERIFICATION_STATUSES,
  formatScryptHashString,
  hashPasswordWithScrypt,
  normalizeEmail,
  normalizeLookupIdentifier,
  normalizeMobile,
  parseScryptHash,
  sanitizeText,
  validatePasswordStrength,
  verifyScryptHash
} from "./auth-store.js";

export const SHEETS_TABS = Object.freeze({
  FAMILIES: "Families",
  LOGIN_AUDIT: "Login_Audit",
  APP_SETTINGS: "App_Settings",
  MEMBER_STATE: "Member_State"
});

export const FAMILIES_HEADERS = Object.freeze([
  "Family_ID",
  "Family_Name",
  "Password_Hash",
  "Status",
  "Role",
  "Session_Version",
  "Created_At",
  "Updated_At",
  "Last_Login_At",
  "Mobile",
  "Email",
  "Family_Info",
  "Blocked_Reason",
  "Password_Updated_At",
  "Must_Set_Password"
]);

export const LOGIN_AUDIT_HEADERS = Object.freeze([
  "Event_ID",
  "Family_ID",
  "Event_Type",
  "Timestamp",
  "Device_Type",
  "Result",
  "Reason"
]);

export const APP_SETTINGS_HEADERS = Object.freeze([
  "Setting_Key",
  "Setting_Value",
  "Updated_At"
]);

export const MEMBER_STATE_HEADERS = Object.freeze([
  "Family_ID",
  "State_Json",
  "Updated_At"
]);

export class SheetsUnavailableError extends Error {
  constructor(message, { code = "SHEETS_UNAVAILABLE", status = 503, cause = null } = {}) {
    super(message || "Authentication store is temporarily unavailable.");
    this.name = "SheetsUnavailableError";
    this.code = code;
    this.status = status;
    if (cause) this.cause = cause;
  }
}

export class SheetsConflictError extends Error {
  constructor(message, code = "SHEETS_CONFLICT") {
    super(message);
    this.name = "SheetsConflictError";
    this.code = code;
    this.status = 409;
  }
}

function normalizePrivateKey(raw) {
  if (typeof raw !== "string") return "";
  let cleaned = raw.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1);
  }
  return cleaned.replace(/\\n/g, "\n");
}

function extractHttpStatus(err) {
  return (
    Number(err?.status) ||
    Number(err?.code) ||
    Number(err?.response?.status) ||
    Number(err?.errors?.[0]?.code) ||
    0
  );
}

function isRetryableSheetsError(err) {
  const status = extractHttpStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const code = String(err?.code || "").toUpperCase();
  if (["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "ENOTFOUND", "EPIPE"].includes(code)) {
    return true;
  }
  const msg = String(err?.message || "").toLowerCase();
  return msg.includes("quota") || msg.includes("rate limit") || msg.includes("timeout") || msg.includes("socket");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function maskSpreadsheetId(id) {
  const s = String(id || "").trim();
  if (!s) return "";
  if (s.length <= 10) return "***";
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

function maskEmail(email) {
  const s = String(email || "").trim();
  const at = s.indexOf("@");
  if (at <= 2) return s ? "***" : "";
  return `${s.slice(0, 3)}***${s.slice(at)}`;
}

function sheetRoleToAppRole(rawRole) {
  const r = String(rawRole || "").trim().toUpperCase();
  if (r === "SUPER_ADMIN" || r === "PASTOR") return ROLES.SUPER_ADMIN;
  if (r === "CHURCH_ADMIN" || r === "ADMIN") return ROLES.CHURCH_ADMIN;
  return ROLES.MEMBER;
}

function appRoleToSheetRole(appRole) {
  if (appRole === ROLES.SUPER_ADMIN) return "SUPER_ADMIN";
  if (appRole === ROLES.CHURCH_ADMIN) return "CHURCH_ADMIN";
  return "FAMILY";
}

function sheetStatusToAppFields(rawStatus) {
  const s = String(rawStatus || "").trim().toUpperCase();
  if (s === "ACTIVE" || s === "APPROVED" || s === "") {
    return {
      status: ACCOUNT_STATUSES.APPROVED,
      verificationStatus: VERIFICATION_STATUSES.VERIFIED,
      isBlocked: false
    };
  }
  if (s === "BLOCKED" || s === "SUSPENDED" || s === "REVOKED") {
    return {
      status: ACCOUNT_STATUSES.SUSPENDED,
      verificationStatus: VERIFICATION_STATUSES.VERIFIED,
      isBlocked: true
    };
  }
  if (s === "PENDING") {
    return {
      status: ACCOUNT_STATUSES.PENDING,
      verificationStatus: VERIFICATION_STATUSES.PENDING,
      isBlocked: false
    };
  }
  if (s === "REJECTED") {
    return {
      status: ACCOUNT_STATUSES.REJECTED,
      verificationStatus: VERIFICATION_STATUSES.REJECTED,
      isBlocked: false
    };
  }
  return {
    status: ACCOUNT_STATUSES.INACTIVE,
    verificationStatus: VERIFICATION_STATUSES.VERIFIED,
    isBlocked: false
  };
}

function appFieldsToSheetStatus(user) {
  if (user?.isBlocked || user?.status === ACCOUNT_STATUSES.SUSPENDED || user?.status === ACCOUNT_STATUSES.REVOKED) {
    return "BLOCKED";
  }
  if (user?.status === ACCOUNT_STATUSES.PENDING) return "PENDING";
  if (user?.status === ACCOUNT_STATUSES.REJECTED) return "REJECTED";
  if (user?.status === ACCOUNT_STATUSES.INACTIVE) return "INACTIVE";
  return "ACTIVE";
}

function parseBoolCell(raw) {
  const s = String(raw || "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes";
}

function columnIndexToLetter(indexOneBased) {
  let num = indexOneBased;
  let letters = "";
  while (num > 0) {
    const rem = (num - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    num = Math.floor((num - 1) / 26);
  }
  return letters || "A";
}

function sanitizeAuditReason(raw) {
  const text = sanitizeText(String(raw || ""), 220);
  return text
    .replace(/scrypt\$[0-9a-fA-F]+\$[0-9a-fA-F]+/g, "[REDACTED_HASH]")
    .replace(/-----BEGIN[^-]+PRIVATE KEY-----[\s\S]*?-----END[^-]+PRIVATE KEY-----/g, "[REDACTED_KEY]")
    .replace(/(password|token|secret|private_key)\s*[:=]\s*\S+/gi, "$1=[REDACTED]");
}

function buildStableUserIdFromFamilyId(familyId) {
  const clean = normalizeLookupIdentifier(familyId).toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  return `gs_${clean}`;
}

export function createGoogleSheetsAuthStore({
  env = process.env,
  webRootDir = path.resolve(process.cwd()),
  sheetsClient = null,
  maxRetries = 3,
  retryBaseMs = 150
} = {}) {
  const cacheTtlMs = Math.max(0, Number(env.SHEETS_CACHE_TTL_MS ?? 30000) || 0);
  const revocationRecheckMs = Math.max(1000, Number(env.SHEETS_REVOCATION_RECHECK_MS ?? 10000) || 10000);

  let writeMutex = Promise.resolve();
  let cachedFamilies = null;
  let cachedFamiliesAt = 0;
  let cachedSettings = null;
  let cachedSettingsAt = 0;
  let initializedTabs = false;

  function resolveServiceAccountConfig() {
    const spreadsheetId = String(env.GOOGLE_SHEETS_SPREADSHEET_ID || "").trim();
    const useAdc = /^(true|1|yes)$/i.test(String(env.GOOGLE_SHEETS_USE_ADC || "").trim());
    const jsonPathRaw = String(
      env.GOOGLE_SERVICE_ACCOUNT_JSON_PATH || env.GOOGLE_APPLICATION_CREDENTIALS || ""
    ).trim();

    let clientEmail = String(env.GOOGLE_SERVICE_ACCOUNT_EMAIL || "").trim();
    let privateKey = normalizePrivateKey(env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || "");
    let keySource = clientEmail && privateKey ? "env" : "none";
    let configError = "";

    if ((!clientEmail || !privateKey) && jsonPathRaw) {
      const resolvedPath = path.resolve(jsonPathRaw);
      const webPublicDir = path.resolve(webRootDir, "public");
      const inPublic = resolvedPath === webPublicDir || resolvedPath.startsWith(webPublicDir + path.sep);
      const inRootWebAssets =
        path.dirname(resolvedPath) === path.resolve(webRootDir) &&
        /\.(json)$/i.test(path.basename(resolvedPath));
      if (inPublic || inRootWebAssets) {
        configError =
          "Service account JSON path must be placed outside the web root (for example .secrets/ or /etc/secrets/).";
      } else if (!fs.existsSync(resolvedPath)) {
        configError = `Service account JSON file was not found at GOOGLE_SERVICE_ACCOUNT_JSON_PATH.`;
      } else {
        try {
          const parsed = JSON.parse(fs.readFileSync(resolvedPath, "utf8"));
          clientEmail = String(parsed.client_email || "").trim();
          privateKey = normalizePrivateKey(parsed.private_key || "");
          keySource = "json_file";
        } catch {
          configError = "Failed to parse Service Account JSON credentials file.";
        }
      }
    }

    if (keySource === "none" && !configError && useAdc) {
      keySource = "adc";
    }

    const hasSheetsClientOverride = Boolean(sheetsClient);
    const hasExplicitKey = Boolean(clientEmail && privateKey && privateKey.includes("PRIVATE KEY"));
    const configured = Boolean(
      spreadsheetId &&
        !configError &&
        (hasSheetsClientOverride || hasExplicitKey || keySource === "adc")
    );

    return {
      configured,
      useAdc,
      spreadsheetId,
      clientEmail,
      privateKey,
      keySource,
      configError
    };
  }

  function isConfigured() {
    return resolveServiceAccountConfig().configured;
  }

  function invalidateCache() {
    cachedFamilies = null;
    cachedFamiliesAt = 0;
    cachedSettings = null;
    cachedSettingsAt = 0;
  }

  function withWriteLock(fn) {
    const task = writeMutex.then(() => fn());
    writeMutex = task.catch(() => {});
    return task;
  }

  let memoizedClient = null;
  let memoizedClientSig = "";

  function getClient() {
    const cfg = resolveServiceAccountConfig();
    if (!cfg.configured) {
      throw new SheetsUnavailableError(
        cfg.configError ||
          "Google Sheets authentication is not configured. Set GOOGLE_SHEETS_SPREADSHEET_ID and Google Service Account or Cloud Run ADC credentials on the server.",
        { code: "SHEETS_NOT_CONFIGURED", status: 503 }
      );
    }
    if (sheetsClient) {
      return { api: sheetsClient, spreadsheetId: cfg.spreadsheetId };
    }
    if (cfg.keySource === "adc") {
      const sig = `${cfg.spreadsheetId}|adc`;
      if (!memoizedClient || memoizedClientSig !== sig) {
        const auth = new google.auth.GoogleAuth({
          scopes: ["https://www.googleapis.com/auth/spreadsheets"]
        });
        memoizedClient = google.sheets({ version: "v4", auth });
        memoizedClientSig = sig;
      }
      return { api: memoizedClient, spreadsheetId: cfg.spreadsheetId };
    }
    const sig = `${cfg.spreadsheetId}|${cfg.clientEmail}|${crypto
      .createHash("sha256")
      .update(cfg.privateKey)
      .digest("hex")
      .slice(0, 12)}`;
    if (!memoizedClient || memoizedClientSig !== sig) {
      const auth = new google.auth.JWT({
        email: cfg.clientEmail,
        key: cfg.privateKey,
        scopes: ["https://www.googleapis.com/auth/spreadsheets"]
      });
      memoizedClient = google.sheets({ version: "v4", auth });
      memoizedClientSig = sig;
    }
    return { api: memoizedClient, spreadsheetId: cfg.spreadsheetId };
  }

  async function callSheetsWithRetry(operationName, fn) {
    let lastErr = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        if (err instanceof SheetsUnavailableError || err instanceof SheetsConflictError) {
          throw err;
        }
        const status = extractHttpStatus(err);
        if (isRetryableSheetsError(err) && attempt < maxRetries) {
          const jitter = Math.floor(Math.random() * 60);
          const delay = retryBaseMs * Math.pow(2, attempt) + jitter;
          await sleep(delay);
          continue;
        }
        const code = status === 429 ? "SHEETS_QUOTA_EXCEEDED" : "SHEETS_UNAVAILABLE";
        const safeMsg =
          status === 429
            ? "Google Sheets rate limit reached. Please wait a moment and try again."
            : status === 403 || status === 401
            ? "Google Service Account does not have permission to access the family spreadsheet."
            : status === 404
            ? "Configured Google Spreadsheet was not found."
            : `Google Sheets unavailable during ${operationName}.`;
        throw new SheetsUnavailableError(safeMsg, { code, status: 503, cause: lastErr });
      }
    }
    throw new SheetsUnavailableError(`Google Sheets unavailable during ${operationName}.`, {
      code: "SHEETS_UNAVAILABLE",
      status: 503,
      cause: lastErr
    });
  }

  async function getSpreadsheetMetadata() {
    const { api, spreadsheetId } = getClient();
    const res = await callSheetsWithRetry("spreadsheet.get", () =>
      api.spreadsheets.get({
        spreadsheetId,
        fields: "spreadsheetId,properties(title),sheets(properties(sheetId,title,gridProperties))"
      })
    );
    return res?.data || {};
  }

  async function ensureInitialized({ force = false } = {}) {
    if (initializedTabs && !force) return;
    const { api, spreadsheetId } = getClient();
    const meta = await getSpreadsheetMetadata();
    const existingSheets = new Map(
      (meta.sheets || []).map((s) => [String(s?.properties?.title || ""), s?.properties || {}])
    );

    const needed = [
      { title: SHEETS_TABS.FAMILIES, headers: FAMILIES_HEADERS },
      { title: SHEETS_TABS.LOGIN_AUDIT, headers: LOGIN_AUDIT_HEADERS },
      { title: SHEETS_TABS.APP_SETTINGS, headers: APP_SETTINGS_HEADERS },
      { title: SHEETS_TABS.MEMBER_STATE, headers: MEMBER_STATE_HEADERS }
    ];

    const addRequests = [];
    for (const tab of needed) {
      if (!existingSheets.has(tab.title)) {
        addRequests.push({
          addSheet: {
            properties: {
              title: tab.title,
              gridProperties: { frozenRowCount: 1 }
            }
          }
        });
      }
    }

    if (addRequests.length > 0) {
      await callSheetsWithRetry("spreadsheets.batchUpdate", () =>
        api.spreadsheets.batchUpdate({
          spreadsheetId,
          requestBody: { requests: addRequests }
        })
      );
    }

    for (const tab of needed) {
      const endCol = columnIndexToLetter(tab.headers.length);
      const headerRange = `'${tab.title}'!A1:${endCol}1`;
      const existing = await callSheetsWithRetry(`values.get(${tab.title} header)`, () =>
        api.spreadsheets.values.get({
          spreadsheetId,
          range: headerRange
        })
      );
      const firstRow = Array.isArray(existing?.data?.values?.[0]) ? existing.data.values[0] : [];
      const matches = tab.headers.every((h, idx) => String(firstRow[idx] || "").trim() === h);
      if (!matches) {
        await callSheetsWithRetry(`values.update(${tab.title} header)`, () =>
          api.spreadsheets.values.update({
            spreadsheetId,
            range: headerRange,
            valueInputOption: "RAW",
            requestBody: { values: [Array.from(tab.headers)] }
          })
        );
      }
    }

    initializedTabs = true;
  }

  function rowToFamilyObject(row, rowNumber) {
    const familyId = normalizeLookupIdentifier(row[0] || "").toUpperCase();
    const familyName = sanitizeText(String(row[1] || ""), 120);
    const passwordHashRaw = String(row[2] || "").trim();
    const statusRaw = String(row[3] || "ACTIVE").trim().toUpperCase();
    const roleRaw = String(row[4] || "FAMILY").trim().toUpperCase();
    const parsedSessionVersion = Number(row[5]);
    const sessionVersion =
      Number.isInteger(parsedSessionVersion) && parsedSessionVersion >= 1 ? parsedSessionVersion : 1;
    const createdAt = sanitizeText(String(row[6] || ""), 64) || new Date().toISOString();
    const updatedAt = sanitizeText(String(row[7] || ""), 64) || createdAt;
    const lastLoginAt = sanitizeText(String(row[8] || ""), 64) || null;
    const mobile = normalizeMobile(String(row[9] || "")) || sanitizeText(String(row[9] || ""), 32);
    const email = normalizeEmail(String(row[10] || ""));
    const familyInfo = sanitizeText(String(row[11] || ""), 500);
    const blockedReason = sanitizeText(String(row[12] || ""), 240);
    const passwordUpdatedAt = sanitizeText(String(row[13] || ""), 64) || null;
    const mustSetPassword = parseBoolCell(row[14]);

    const role = sheetRoleToAppRole(roleRaw);
    const appStatus = sheetStatusToAppFields(statusRaw);
    const parsedHash = parseScryptHash(passwordHashRaw);

    return {
      rowNumber,
      id: buildStableUserIdFromFamilyId(familyId),
      memberId: familyId,
      familyId,
      fullName: familyName || familyId,
      familyName: familyName || familyId,
      mobile,
      email,
      profilePhotoUrl: "",
      familyInfo,
      role,
      sheetRole: roleRaw || appRoleToSheetRole(role),
      permissions:
        role === ROLES.SUPER_ADMIN
          ? [...ALL_ADMIN_PERMISSIONS]
          : role === ROLES.CHURCH_ADMIN
          ? [...DEFAULT_CHURCH_ADMIN_PERMISSIONS]
          : [],
      status: appStatus.status,
      sheetStatus: statusRaw || "ACTIVE",
      verificationStatus: appStatus.verificationStatus,
      isBlocked: appStatus.isBlocked,
      blockedReason,
      sessionVersion,
      mustSetPassword,
      passwordHash: parsedHash,
      passwordHashRaw: parsedHash ? formatScryptHashString(parsedHash) : "",
      hasValidHash: Boolean(parsedHash),
      createdAt,
      updatedAt,
      lastLoginAt,
      lastLoginDevice: "",
      passwordUpdatedAt,
      isEnvManaged: false,
      source: "google_sheets"
    };
  }

  function familyObjectToRow(user) {
    const familyId = normalizeLookupIdentifier(user.memberId || user.familyId || "").toUpperCase();
    const familyName = sanitizeText(user.fullName || user.familyName || familyId, 120);
    const passwordHashCell = formatScryptHashString(user.passwordHash || user.passwordHashRaw || "");
    const statusCell = appFieldsToSheetStatus(user);
    const roleCell = appRoleToSheetRole(user.role);
    const sessionVersion =
      Number.isInteger(Number(user.sessionVersion)) && Number(user.sessionVersion) >= 1
        ? Number(user.sessionVersion)
        : 1;
    const nowIso = new Date().toISOString();
    return [
      familyId,
      familyName,
      passwordHashCell,
      statusCell,
      roleCell,
      String(sessionVersion),
      user.createdAt || nowIso,
      user.updatedAt || nowIso,
      user.lastLoginAt || "",
      user.mobile || "",
      user.email || "",
      user.familyInfo || "",
      user.blockedReason || "",
      user.passwordUpdatedAt || "",
      user.mustSetPassword ? "TRUE" : "FALSE"
    ];
  }

  async function fetchFamiliesUncached() {
    await ensureInitialized();
    const { api, spreadsheetId } = getClient();
    const endCol = columnIndexToLetter(FAMILIES_HEADERS.length);
    const res = await callSheetsWithRetry("values.get(Families)", () =>
      api.spreadsheets.values.get({
        spreadsheetId,
        range: `'${SHEETS_TABS.FAMILIES}'!A2:${endCol}`
      })
    );
    const rows = Array.isArray(res?.data?.values) ? res.data.values : [];
    const list = [];
    const seenIds = new Set();
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i] || [];
      const rawId = normalizeLookupIdentifier(row[0] || "").toUpperCase();
      if (!rawId) continue;
      if (seenIds.has(rawId)) continue;
      seenIds.add(rawId);
      list.push(rowToFamilyObject(row, i + 2));
    }
    cachedFamilies = list;
    cachedFamiliesAt = Date.now();
    return list;
  }

  async function listFamilies({ forceRefresh = false, maxAgeMs = cacheTtlMs } = {}) {
    const effectiveAge = forceRefresh ? 0 : Math.max(0, Number(maxAgeMs ?? cacheTtlMs));
    if (
      !forceRefresh &&
      effectiveAge > 0 &&
      cachedFamilies &&
      Date.now() - cachedFamiliesAt <= effectiveAge
    ) {
      return cachedFamilies.map((u) => ({ ...u, permissions: [...u.permissions] }));
    }
    const fresh = await fetchFamiliesUncached();
    return fresh.map((u) => ({ ...u, permissions: [...u.permissions] }));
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

  function matchFamilyFromList(list, identifier) {
    const raw = normalizeLookupIdentifier(identifier);
    if (!raw) return null;
    const upper = raw.toUpperCase();
    const byId = list.find((u) => normalizeLookupIdentifier(u.memberId).toUpperCase() === upper);
    if (byId) return byId;

    const compactInput = upper.replace(/[\s_-]+/g, "");
    if (/^[A-Z0-9]{3,}$/.test(compactInput) && /[A-Z]/.test(compactInput) && /[0-9]/.test(compactInput)) {
      const byCompact = list.find(
        (u) => normalizeLookupIdentifier(u.memberId).toUpperCase().replace(/[\s_-]+/g, "") === compactInput
      );
      if (byCompact) return byCompact;
    }

    const inputDigits = raw.replace(/\D/g, "");
    if (inputDigits.length >= 7) {
      const byMobile = list.find((u) => mobilesMatch(u.mobile, inputDigits));
      if (byMobile) return byMobile;
    }
    return null;
  }

  async function findFamilyByIdentifier(identifier, { forceRefresh = false, maxAgeMs = cacheTtlMs } = {}) {
    const list = await listFamilies({ forceRefresh, maxAgeMs });
    return matchFamilyFromList(list, identifier);
  }

  async function getFamilyById(idOrMemberId, { forceRefresh = false, maxAgeMs = cacheTtlMs } = {}) {
    const needle = String(idOrMemberId || "").trim();
    if (!needle) return null;
    const list = await listFamilies({ forceRefresh, maxAgeMs });
    const upper = normalizeLookupIdentifier(needle).toUpperCase();
    return (
      list.find((u) => u.id === needle || normalizeLookupIdentifier(u.memberId).toUpperCase() === upper) ||
      null
    );
  }

  async function verifyCredentialsAndGetFamily({ identifier, password }) {
    if (typeof password !== "string" || !password.length || password.length > 256) {
      return { ok: false, reason: "INVALID_FORMAT", user: null };
    }
    // Always consult live Sheets (or short-TTL cache that still throws 503 if Sheets is down)
    // Wait: during login we forceRefresh when stale or always verify live if cache older than revocationRecheckMs
    const list = await listFamilies({ maxAgeMs: Math.min(cacheTtlMs, revocationRecheckMs) });
    const user = matchFamilyFromList(list, identifier);
    if (!user) {
      return { ok: false, reason: "UNKNOWN_FAMILY", user: null };
    }
    if (!user.hasValidHash) {
      return { ok: false, reason: "MISSING_OR_INVALID_HASH", user };
    }
    const valid = verifyScryptHash(password, user.passwordHash);
    if (!valid) {
      return { ok: false, reason: "PASSWORD_MISMATCH", user };
    }
    return { ok: true, reason: "VERIFIED", user };
  }

  async function recordLoginAudit({
    familyId = "",
    eventType = "LOGIN",
    deviceType = "Browser",
    result = "SUCCESS",
    reason = ""
  }) {
    try {
      await ensureInitialized();
      const { api, spreadsheetId } = getClient();
      const row = [
        `evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        normalizeLookupIdentifier(familyId).toUpperCase() || "UNKNOWN",
        sanitizeText(String(eventType || "LOGIN"), 48),
        new Date().toISOString(),
        sanitizeText(String(deviceType || "Browser"), 64),
        sanitizeText(String(result || "INFO"), 32),
        sanitizeAuditReason(reason)
      ];
      await callSheetsWithRetry("values.append(Login_Audit)", () =>
        api.spreadsheets.values.append({
          spreadsheetId,
          range: `'${SHEETS_TABS.LOGIN_AUDIT}'!A:G`,
          valueInputOption: "RAW",
          insertDataOption: "INSERT_ROWS",
          requestBody: { values: [row] }
        })
      );
      return true;
    } catch {
      // Never block an already-decided response if Login_Audit append fails,
      // unless caller needs audit durability; return false cleanly.
      return false;
    }
  }

  async function listAuditEntries({ limit = 200 } = {}) {
    await ensureInitialized();
    const { api, spreadsheetId } = getClient();
    const res = await callSheetsWithRetry("values.get(Login_Audit)", () =>
      api.spreadsheets.values.get({
        spreadsheetId,
        range: `'${SHEETS_TABS.LOGIN_AUDIT}'!A2:G`
      })
    );
    const rows = Array.isArray(res?.data?.values) ? res.data.values : [];
    const entries = rows
      .filter((r) => r && r[0])
      .map((r) => ({
        eventId: String(r[0] || ""),
        familyId: String(r[1] || ""),
        eventType: String(r[2] || ""),
        timestamp: String(r[3] || ""),
        deviceType: String(r[4] || ""),
        result: String(r[5] || ""),
        reason: sanitizeAuditReason(r[6] || "")
      }))
      .reverse();
    return entries.slice(0, Math.max(1, Math.min(1000, Number(limit) || 200)));
  }

  async function upsertFamily(record, { overwrite = false } = {}) {
    return withWriteLock(async () => {
      await ensureInitialized();
      const fresh = await fetchFamiliesUncached();
      const familyId = normalizeLookupIdentifier(record.memberId || record.familyId || "").toUpperCase();
      if (!familyId) {
        throw new Error("Family_ID is required.");
      }
      const existing = fresh.find((u) => u.familyId === familyId);
      const { api, spreadsheetId } = getClient();
      const endCol = columnIndexToLetter(FAMILIES_HEADERS.length);
      const nowIso = new Date().toISOString();

      if (existing) {
        if (!overwrite) {
          throw new SheetsConflictError(`Family account "${familyId}" already exists.`);
        }
        const merged = {
          ...existing,
          ...record,
          memberId: familyId,
          familyId,
          createdAt: existing.createdAt || nowIso,
          updatedAt: nowIso
        };
        const rowValues = familyObjectToRow(merged);
        await callSheetsWithRetry(`values.update(Families row ${existing.rowNumber})`, () =>
          api.spreadsheets.values.update({
            spreadsheetId,
            range: `'${SHEETS_TABS.FAMILIES}'!A${existing.rowNumber}:${endCol}${existing.rowNumber}`,
            valueInputOption: "RAW",
            requestBody: { values: [rowValues] }
          })
        );
        invalidateCache();
        const after = await fetchFamiliesUncached();
        return {
          action: "updated",
          user: after.find((u) => u.familyId === familyId) || merged
        };
      }

      const created = {
        ...record,
        memberId: familyId,
        familyId,
        sessionVersion: Number(record.sessionVersion) >= 1 ? Number(record.sessionVersion) : 1,
        createdAt: record.createdAt || nowIso,
        updatedAt: nowIso
      };
      const rowValues = familyObjectToRow(created);
      await callSheetsWithRetry("values.append(Families)", () =>
        api.spreadsheets.values.append({
          spreadsheetId,
          range: `'${SHEETS_TABS.FAMILIES}'!A:${endCol}`,
          valueInputOption: "RAW",
          insertDataOption: "INSERT_ROWS",
          requestBody: { values: [rowValues] }
        })
      );
      invalidateCache();
      const after = await fetchFamiliesUncached();
      return {
        action: "inserted",
        user: after.find((u) => u.familyId === familyId) || created
      };
    });
  }

  async function updateFamilyRowFields(idOrFamilyId, updaterFn) {
    return withWriteLock(async () => {
      await ensureInitialized();
      const fresh = await fetchFamiliesUncached();
      const upper = normalizeLookupIdentifier(idOrFamilyId).toUpperCase();
      const existing = fresh.find((u) => u.id === idOrFamilyId || u.familyId === upper);
      if (!existing) {
        return null;
      }
      const next = await updaterFn({ ...existing });
      if (!next) return existing;
      next.memberId = existing.familyId;
      next.familyId = existing.familyId;
      next.createdAt = existing.createdAt;
      next.updatedAt = new Date().toISOString();

      const { api, spreadsheetId } = getClient();
      const endCol = columnIndexToLetter(FAMILIES_HEADERS.length);
      const rowValues = familyObjectToRow(next);
      await callSheetsWithRetry(`values.update(Families row ${existing.rowNumber})`, () =>
        api.spreadsheets.values.update({
          spreadsheetId,
          range: `'${SHEETS_TABS.FAMILIES}'!A${existing.rowNumber}:${endCol}${existing.rowNumber}`,
          valueInputOption: "RAW",
          requestBody: { values: [rowValues] }
        })
      );
      invalidateCache();
      const after = await fetchFamiliesUncached();
      return after.find((u) => u.familyId === existing.familyId) || next;
    });
  }

  async function deleteFamilyRow(idOrFamilyId) {
    return withWriteLock(async () => {
      await ensureInitialized();
      const fresh = await fetchFamiliesUncached();
      const upper = normalizeLookupIdentifier(idOrFamilyId).toUpperCase();
      const existing = fresh.find((u) => u.id === idOrFamilyId || u.familyId === upper);
      if (!existing) return null;

      const meta = await getSpreadsheetMetadata();
      const sheetObj = (meta.sheets || []).find((s) => s?.properties?.title === SHEETS_TABS.FAMILIES);
      const sheetId = sheetObj?.properties?.sheetId;
      const { api, spreadsheetId } = getClient();

      if (Number.isInteger(sheetId)) {
        await callSheetsWithRetry("spreadsheets.batchUpdate(deleteDimension)", () =>
          api.spreadsheets.batchUpdate({
            spreadsheetId,
            requestBody: {
              requests: [
                {
                  deleteDimension: {
                    range: {
                      sheetId,
                      dimension: "ROWS",
                      startIndex: existing.rowNumber - 1,
                      endIndex: existing.rowNumber
                    }
                  }
                }
              ]
            }
          })
        );
      } else {
        const endCol = columnIndexToLetter(FAMILIES_HEADERS.length);
        await callSheetsWithRetry("values.clear(Families row)", () =>
          api.spreadsheets.values.clear({
            spreadsheetId,
            range: `'${SHEETS_TABS.FAMILIES}'!A${existing.rowNumber}:${endCol}${existing.rowNumber}`
          })
        );
      }

      invalidateCache();
      return existing;
    });
  }

  async function bulkUpsertFamilies(entries, { overwriteExisting = false } = {}) {
    return withWriteLock(async () => {
      await ensureInitialized();
      const fresh = await fetchFamiliesUncached();
      const byId = new Map(fresh.map((u) => [u.familyId, u]));
      const { api, spreadsheetId } = getClient();
      const endCol = columnIndexToLetter(FAMILIES_HEADERS.length);
      const nowIso = new Date().toISOString();

      const results = [];
      const toAppend = [];
      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      let failed = 0;

      for (const entry of entries || []) {
        const familyId = normalizeLookupIdentifier(entry?.memberId || entry?.familyId || "").toUpperCase();
        const familyName = sanitizeText(String(entry?.fullName || entry?.familyName || ""), 120);
        if (!familyId) {
          failed += 1;
          results.push({ memberId: "", status: "failed", reason: "Missing Family_ID." });
          continue;
        }

        const existing = byId.get(familyId);
        if (existing && !overwriteExisting) {
          skipped += 1;
          results.push({
            memberId: familyId,
            familyName: existing.fullName,
            status: "skipped",
            reason: "Already exists (preserved existing account)."
          });
          continue;
        }

        let passwordHashObj = parseScryptHash(entry.passwordHash);
        if (!passwordHashObj && typeof entry.password === "string" && entry.password.length > 0) {
          const strengthErr = validatePasswordStrength(entry.password);
          if (strengthErr) {
            failed += 1;
            results.push({ memberId: familyId, familyName, status: "failed", reason: strengthErr });
            continue;
          }
          passwordHashObj = hashPasswordWithScrypt(entry.password);
        }
        if (!passwordHashObj && existing?.passwordHash) {
          passwordHashObj = existing.passwordHash;
        }
        if (!passwordHashObj) {
          failed += 1;
          results.push({
            memberId: familyId,
            familyName,
            status: "failed",
            reason: "Password is required for new family accounts."
          });
          continue;
        }

        const nextUser = {
          ...(existing || {}),
          memberId: familyId,
          familyId,
          fullName: familyName || existing?.fullName || familyId,
          familyName: familyName || existing?.fullName || familyId,
          mobile:
            entry.mobile !== undefined
              ? normalizeMobile(String(entry.mobile || "")) || sanitizeText(String(entry.mobile || ""), 32)
              : existing?.mobile || "",
          email:
            entry.email !== undefined
              ? normalizeEmail(String(entry.email || ""))
              : existing?.email || "",
          familyInfo:
            entry.familyInfo !== undefined
              ? sanitizeText(String(entry.familyInfo || ""), 500)
              : existing?.familyInfo || "",
          role: entry.role || existing?.role || ROLES.MEMBER,
          status: entry.status || existing?.status || ACCOUNT_STATUSES.APPROVED,
          isBlocked: entry.isBlocked !== undefined ? Boolean(entry.isBlocked) : Boolean(existing?.isBlocked),
          blockedReason: entry.blockedReason ?? existing?.blockedReason ?? "",
          sessionVersion:
            existing
              ? entry.bumpSessionVersion
                ? (existing.sessionVersion || 1) + 1
                : existing.sessionVersion || 1
              : 1,
          passwordHash: passwordHashObj,
          passwordUpdatedAt: entry.password ? nowIso : existing?.passwordUpdatedAt || nowIso,
          mustSetPassword: false,
          createdAt: existing?.createdAt || nowIso,
          updatedAt: nowIso,
          lastLoginAt: existing?.lastLoginAt || null
        };

        const rowValues = familyObjectToRow(nextUser);
        if (existing) {
          await callSheetsWithRetry(`values.update(Families row ${existing.rowNumber})`, () =>
            api.spreadsheets.values.update({
              spreadsheetId,
              range: `'${SHEETS_TABS.FAMILIES}'!A${existing.rowNumber}:${endCol}${existing.rowNumber}`,
              valueInputOption: "RAW",
              requestBody: { values: [rowValues] }
            })
          );
          updated += 1;
          results.push({ memberId: familyId, familyName: nextUser.fullName, status: "updated" });
        } else {
          toAppend.push(rowValues);
          byId.set(familyId, { ...nextUser, rowNumber: fresh.length + toAppend.length + 1 });
          inserted += 1;
          results.push({ memberId: familyId, familyName: nextUser.fullName, status: "inserted" });
        }
      }

      if (toAppend.length > 0) {
        await callSheetsWithRetry("values.append(Families bulk)", () =>
          api.spreadsheets.values.append({
            spreadsheetId,
            range: `'${SHEETS_TABS.FAMILIES}'!A:${endCol}`,
            valueInputOption: "RAW",
            insertDataOption: "INSERT_ROWS",
            requestBody: { values: toAppend }
          })
        );
      }

      invalidateCache();
      return {
        inserted,
        updated,
        skipped,
        failed,
        results
      };
    });
  }

  async function migrate13Families({ entries = [], overwriteExisting = false } = {}) {
    const providedById = new Map();
    for (const item of entries || []) {
      const id = normalizeLookupIdentifier(item?.memberId || item?.familyId || "").toUpperCase();
      if (!id) continue;
      providedById.set(id, item);
    }

    const existingList = await listFamilies({ forceRefresh: true });
    const existingById = new Map(existingList.map((u) => [u.familyId, u]));

    const upsertBatch = [];
    const preSkipped = [];
    const preMissingPassword = [];

    for (const spec of INTENDED_13_FAMILIES) {
      const existing = existingById.get(spec.memberId);
      const supplied = providedById.get(spec.memberId);
      const password = typeof supplied?.password === "string" ? supplied.password : "";

      if (existing && existing.hasValidHash && !overwriteExisting) {
        preSkipped.push({
          memberId: spec.memberId,
          familyName: existing.fullName || spec.familyName,
          status: "skipped",
          reason: "Already present in Google Sheets with valid password hash."
        });
        continue;
      }

      if (!password) {
        preMissingPassword.push({
          memberId: spec.memberId,
          familyName: supplied?.familyName || spec.familyName,
          status: "needs_password",
          reason: "Missing password input; supply a fresh password to create this account."
        });
        continue;
      }

      upsertBatch.push({
        memberId: spec.memberId,
        familyName: sanitizeText(String(supplied?.familyName || spec.familyName), 120) || spec.familyName,
        password,
        mobile: supplied?.mobile,
        email: supplied?.email,
        familyInfo: supplied?.familyInfo,
        role: ROLES.MEMBER,
        status: ACCOUNT_STATUSES.APPROVED,
        isBlocked: false,
        bumpSessionVersion: Boolean(existing)
      });
    }

    const batchOutcome = upsertBatch.length
      ? await bulkUpsertFamilies(upsertBatch, { overwriteExisting: Boolean(overwriteExisting) })
      : { inserted: 0, updated: 0, skipped: 0, failed: 0, results: [] };

    return {
      totalIntended: INTENDED_13_FAMILIES.length,
      inserted: batchOutcome.inserted,
      updated: batchOutcome.updated,
      skipped: preSkipped.length + batchOutcome.skipped,
      needsPassword: preMissingPassword.length,
      failed: batchOutcome.failed,
      results: [...preSkipped, ...batchOutcome.results, ...preMissingPassword]
    };
  }

  async function get13FamiliesStatus() {
    const families = await listFamilies({ forceRefresh: true });
    const byId = new Map(families.map((u) => [u.familyId, u]));
    return INTENDED_13_FAMILIES.map((spec) => {
      const match = byId.get(spec.memberId);
      return {
        memberId: spec.memberId,
        expectedName: spec.familyName,
        presentInSheets: Boolean(match),
        familyName: match?.fullName || spec.familyName,
        status: match ? match.sheetStatus : "MISSING",
        role: match?.sheetRole || "FAMILY",
        hasValidHash: Boolean(match?.hasValidHash),
        sessionVersion: match?.sessionVersion || 0,
        lastLoginAt: match?.lastLoginAt || null
      };
    });
  }

  async function getAppSettings({ forceRefresh = false } = {}) {
    if (!forceRefresh && cacheTtlMs > 0 && cachedSettings && Date.now() - cachedSettingsAt <= cacheTtlMs) {
      return { ...cachedSettings };
    }
    await ensureInitialized();
    const { api, spreadsheetId } = getClient();
    const res = await callSheetsWithRetry("values.get(App_Settings)", () =>
      api.spreadsheets.values.get({
        spreadsheetId,
        range: `'${SHEETS_TABS.APP_SETTINGS}'!A2:C`
      })
    );
    const rows = Array.isArray(res?.data?.values) ? res.data.values : [];
    const out = {};
    for (const r of rows) {
      const k = sanitizeText(String(r?.[0] || ""), 100);
      if (!k) continue;
      out[k] = {
        key: k,
        value: String(r?.[1] ?? ""),
        updatedAt: String(r?.[2] || "")
      };
    }
    cachedSettings = out;
    cachedSettingsAt = Date.now();
    return { ...out };
  }

  async function setAppSetting(key, value) {
    const cleanKey = sanitizeText(String(key || ""), 100);
    if (!cleanKey) throw new Error("Setting_Key is required.");
    const cleanVal = sanitizeText(String(value ?? ""), 500);
    return withWriteLock(async () => {
      await ensureInitialized();
      const { api, spreadsheetId } = getClient();
      const res = await callSheetsWithRetry("values.get(App_Settings)", () =>
        api.spreadsheets.values.get({
          spreadsheetId,
          range: `'${SHEETS_TABS.APP_SETTINGS}'!A2:C`
        })
      );
      const rows = Array.isArray(res?.data?.values) ? res.data.values : [];
      const rowIdx = rows.findIndex((r) => String(r?.[0] || "").trim() === cleanKey);
      const nowIso = new Date().toISOString();
      if (rowIdx >= 0) {
        const sheetRow = rowIdx + 2;
        await callSheetsWithRetry("values.update(App_Settings)", () =>
          api.spreadsheets.values.update({
            spreadsheetId,
            range: `'${SHEETS_TABS.APP_SETTINGS}'!A${sheetRow}:C${sheetRow}`,
            valueInputOption: "RAW",
            requestBody: { values: [[cleanKey, cleanVal, nowIso]] }
          })
        );
      } else {
        await callSheetsWithRetry("values.append(App_Settings)", () =>
          api.spreadsheets.values.append({
            spreadsheetId,
            range: `'${SHEETS_TABS.APP_SETTINGS}'!A:C`,
            valueInputOption: "RAW",
            insertDataOption: "INSERT_ROWS",
            requestBody: { values: [[cleanKey, cleanVal, nowIso]] }
          })
        );
      }
      cachedSettings = null;
      cachedSettingsAt = 0;
      return { key: cleanKey, value: cleanVal, updatedAt: nowIso };
    });
  }

  async function probeAdcStatus(spreadsheetId) {
    if (!spreadsheetId) {
      return { checked: false, reachable: false, error: "Missing GOOGLE_SHEETS_SPREADSHEET_ID." };
    }
    try {
      const auth = new google.auth.GoogleAuth({
        scopes: ["https://www.googleapis.com/auth/spreadsheets"]
      });
      const creds = await auth.getCredentials().catch(() => ({}));
      const runtimeEmail = String(creds?.client_email || "").trim();
      const projectId = await auth.getProjectId().catch(() => "");
      const sheets = google.sheets({ version: "v4", auth });
      const meta = await sheets.spreadsheets.get({
        spreadsheetId,
        fields: "properties.title"
      });
      return {
        checked: true,
        reachable: true,
        runtimeEmailMasked: maskEmail(runtimeEmail),
        projectId: String(projectId || ""),
        spreadsheetTitle: String(meta?.data?.properties?.title || "")
      };
    } catch (err) {
      return {
        checked: true,
        reachable: false,
        status: extractHttpStatus(err) || null,
        error: String(err?.message || "Application Default Credentials could not reach Google Sheets.")
      };
    }
  }

  async function syncHashedUsers(localUsers = [], { overwriteExisting = false } = {}) {
    return withWriteLock(async () => {
      await ensureInitialized();
      const fresh = await fetchFamiliesUncached();
      const existingById = new Map(fresh.map((u) => [u.familyId, u]));
      const { api, spreadsheetId } = getClient();
      const endCol = columnIndexToLetter(FAMILIES_HEADERS.length);
      const nowIso = new Date().toISOString();

      const toAppend = [];
      const results = [];
      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      let failed = 0;

      for (const user of localUsers || []) {
        const familyId = normalizeLookupIdentifier(user?.memberId || user?.familyId || "").toUpperCase();
        if (!familyId) continue;

        const hashCell = formatScryptHashString(user?.passwordHash || user?.passwordHashRaw || "");
        if (!hashCell) {
          failed += 1;
          results.push({ memberId: familyId, role: user?.role || ROLES.MEMBER, status: "failed", reason: "Missing scrypt password hash." });
          continue;
        }

        const existing = existingById.get(familyId);
        if (existing && existing.hasValidHash && !overwriteExisting) {
          skipped += 1;
          results.push({ memberId: familyId, role: existing.role, status: "skipped" });
          continue;
        }

        const nextUser = {
          ...(existing || {}),
          memberId: familyId,
          familyId,
          fullName: sanitizeText(String(user.fullName || user.familyName || existing?.fullName || familyId), 120),
          mobile: user.mobile !== undefined ? normalizeMobile(String(user.mobile || "")) : existing?.mobile || "",
          email: user.email !== undefined ? normalizeEmail(String(user.email || "")) : existing?.email || "",
          familyInfo:
            user.familyInfo !== undefined ? sanitizeText(String(user.familyInfo || ""), 500) : existing?.familyInfo || "",
          role: user.role || existing?.role || ROLES.MEMBER,
          status: user.status || existing?.status || ACCOUNT_STATUSES.APPROVED,
          isBlocked: Boolean(user.isBlocked),
          blockedReason: sanitizeText(String(user.blockedReason || existing?.blockedReason || ""), 240),
          mustSetPassword: Boolean(user.mustSetPassword),
          passwordHash: hashCell,
          passwordUpdatedAt: user.passwordUpdatedAt || user.createdAt || nowIso,
          createdAt: existing?.createdAt || user.createdAt || nowIso,
          updatedAt: nowIso,
          lastLoginAt: existing?.lastLoginAt || user.lastLoginAt || "",
          sessionVersion: existing?.sessionVersion || 1
        };

        const rowValues = familyObjectToRow(nextUser);
        if (existing) {
          await callSheetsWithRetry(`values.update(Families row ${existing.rowNumber})`, () =>
            api.spreadsheets.values.update({
              spreadsheetId,
              range: `'${SHEETS_TABS.FAMILIES}'!A${existing.rowNumber}:${endCol}${existing.rowNumber}`,
              valueInputOption: "RAW",
              requestBody: { values: [rowValues] }
            })
          );
          updated += 1;
          results.push({ memberId: familyId, role: nextUser.role, status: "updated" });
        } else {
          toAppend.push(rowValues);
          inserted += 1;
          results.push({ memberId: familyId, role: nextUser.role, status: "inserted" });
        }
      }

      if (toAppend.length > 0) {
        await callSheetsWithRetry("values.append(Families bulk sync)", () =>
          api.spreadsheets.values.append({
            spreadsheetId,
            range: `'${SHEETS_TABS.FAMILIES}'!A:${endCol}`,
            valueInputOption: "RAW",
            insertDataOption: "INSERT_ROWS",
            requestBody: { values: toAppend }
          })
        );
      }

      invalidateCache();
      return {
        totalLocalUsers: (localUsers || []).filter((u) => Boolean(u?.memberId || u?.familyId)).length,
        inserted,
        updated,
        skipped,
        failed,
        results
      };
    });
  }

  async function verifyConnectionHealth({ checkWorksheets = true, includeAdcProbe = false } = {}) {
    const cfg = resolveServiceAccountConfig();
    if (!cfg.configured) {
      const adcProbe = includeAdcProbe && cfg.spreadsheetId ? await probeAdcStatus(cfg.spreadsheetId) : null;
      return {
        configured: false,
        reachable: false,
        keySource: cfg.keySource,
        spreadsheetIdMasked: maskSpreadsheetId(cfg.spreadsheetId),
        serviceAccountEmailMasked: maskEmail(cfg.clientEmail),
        adcProbe,
        error:
          cfg.configError ||
          (adcProbe?.error
            ? `Cloud Run ADC test: ${adcProbe.error}`
            : "Set Google Service Account credentials or authorize Cloud Run ADC (GOOGLE_SHEETS_USE_ADC=true) to activate Google Sheets.")
      };
    }

    try {
      const meta = await getSpreadsheetMetadata();
      const sheetTitles = (meta.sheets || []).map((s) => String(s?.properties?.title || ""));
      const hasRequiredTabs = {
        [SHEETS_TABS.FAMILIES]: sheetTitles.includes(SHEETS_TABS.FAMILIES),
        [SHEETS_TABS.LOGIN_AUDIT]: sheetTitles.includes(SHEETS_TABS.LOGIN_AUDIT),
        [SHEETS_TABS.APP_SETTINGS]: sheetTitles.includes(SHEETS_TABS.APP_SETTINGS),
        [SHEETS_TABS.MEMBER_STATE]: sheetTitles.includes(SHEETS_TABS.MEMBER_STATE)
      };

      let familyCount = 0;
      if (checkWorksheets && hasRequiredTabs[SHEETS_TABS.FAMILIES]) {
        const list = await listFamilies({ forceRefresh: true });
        familyCount = list.length;
      }

      return {
        configured: true,
        reachable: true,
        keySource: cfg.keySource,
        spreadsheetTitle: String(meta?.properties?.title || ""),
        spreadsheetIdMasked: maskSpreadsheetId(cfg.spreadsheetId),
        serviceAccountEmailMasked: cfg.keySource === "adc" ? "Cloud Run ADC" : maskEmail(cfg.clientEmail),
        tabs: hasRequiredTabs,
        allRequiredTabsPresent: Object.values(hasRequiredTabs).every(Boolean),
        familyCount,
        cacheTtlMs,
        revocationRecheckMs
      };
    } catch (err) {
      return {
        configured: true,
        reachable: false,
        keySource: cfg.keySource,
        spreadsheetIdMasked: maskSpreadsheetId(cfg.spreadsheetId),
        serviceAccountEmailMasked: cfg.keySource === "adc" ? "Cloud Run ADC" : maskEmail(cfg.clientEmail),
        errorCode: err?.code || "SHEETS_UNAVAILABLE",
        error: err?.message || "Failed to connect to Google Sheets."
      };
    }
  }

  async function getMemberLibraryState(familyId) {
    const cleanId = normalizeLookupIdentifier(familyId).toUpperCase();
    if (!cleanId) {
      return { favorites: [], history: [], watchedKeys: [], playbackProgress: {}, updatedAt: "" };
    }
    await ensureInitialized();
    const { api, spreadsheetId } = getClient();
    const res = await callSheetsWithRetry("values.get(Member_State)", () =>
      api.spreadsheets.values.get({
        spreadsheetId,
        range: `'${SHEETS_TABS.MEMBER_STATE}'!A2:C`
      })
    );
    const rows = Array.isArray(res?.data?.values) ? res.data.values : [];
    const match = rows.find((r) => normalizeLookupIdentifier(r?.[0] || "").toUpperCase() === cleanId);
    if (!match) {
      return { favorites: [], history: [], watchedKeys: [], playbackProgress: {}, updatedAt: "" };
    }
    try {
      const parsed = JSON.parse(String(match[1] || "{}"));
      return {
        favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
        watchedKeys: Array.isArray(parsed.watchedKeys) ? parsed.watchedKeys : [],
        playbackProgress:
          parsed.playbackProgress && typeof parsed.playbackProgress === "object" && !Array.isArray(parsed.playbackProgress)
            ? parsed.playbackProgress
            : {},
        updatedAt: String(match[2] || parsed.updatedAt || "")
      };
    } catch {
      return { favorites: [], history: [], watchedKeys: [], playbackProgress: {}, updatedAt: String(match[2] || "") };
    }
  }

  async function upsertMemberLibraryState(familyId, stateObj) {
    const cleanId = normalizeLookupIdentifier(familyId).toUpperCase();
    if (!cleanId) throw new Error("Family_ID is required.");
    const nowIso = new Date().toISOString();
    const compactPayload = {
      favorites: Array.isArray(stateObj?.favorites) ? stateObj.favorites : [],
      history: Array.isArray(stateObj?.history) ? stateObj.history : [],
      watchedKeys: Array.isArray(stateObj?.watchedKeys) ? stateObj.watchedKeys : [],
      playbackProgress:
        stateObj?.playbackProgress && typeof stateObj.playbackProgress === "object" && !Array.isArray(stateObj.playbackProgress)
          ? stateObj.playbackProgress
          : {},
      updatedAt: nowIso
    };
    let serialized = JSON.stringify(compactPayload);
    if (serialized.length > 40000) {
      compactPayload.history = compactPayload.history.slice(0, 40);
      compactPayload.favorites = compactPayload.favorites.slice(0, 80);
      compactPayload.watchedKeys = compactPayload.watchedKeys.slice(0, 200);
      serialized = JSON.stringify(compactPayload);
    }

    return withWriteLock(async () => {
      await ensureInitialized();
      const { api, spreadsheetId } = getClient();
      const res = await callSheetsWithRetry("values.get(Member_State)", () =>
        api.spreadsheets.values.get({
          spreadsheetId,
          range: `'${SHEETS_TABS.MEMBER_STATE}'!A2:C`
        })
      );
      const rows = Array.isArray(res?.data?.values) ? res.data.values : [];
      const rowIdx = rows.findIndex((r) => normalizeLookupIdentifier(r?.[0] || "").toUpperCase() === cleanId);
      if (rowIdx >= 0) {
        const sheetRow = rowIdx + 2;
        await callSheetsWithRetry("values.update(Member_State)", () =>
          api.spreadsheets.values.update({
            spreadsheetId,
            range: `'${SHEETS_TABS.MEMBER_STATE}'!A${sheetRow}:C${sheetRow}`,
            valueInputOption: "RAW",
            requestBody: { values: [[cleanId, serialized, nowIso]] }
          })
        );
      } else {
        await callSheetsWithRetry("values.append(Member_State)", () =>
          api.spreadsheets.values.append({
            spreadsheetId,
            range: `'${SHEETS_TABS.MEMBER_STATE}'!A:C`,
            valueInputOption: "RAW",
            insertDataOption: "INSERT_ROWS",
            requestBody: { values: [[cleanId, serialized, nowIso]] }
          })
        );
      }
      return compactPayload;
    });
  }

  return {
    TABS: SHEETS_TABS,
    HEADERS: {
      Families: FAMILIES_HEADERS,
      Login_Audit: LOGIN_AUDIT_HEADERS,
      App_Settings: APP_SETTINGS_HEADERS,
      Member_State: MEMBER_STATE_HEADERS
    },
    isConfigured,
    invalidateCache,
    ensureInitialized,
    listFamilies,
    findFamilyByIdentifier,
    getFamilyById,
    verifyCredentialsAndGetFamily,
    recordLoginAudit,
    listAuditEntries,
    upsertFamily,
    updateFamilyRowFields,
    deleteFamilyRow,
    bulkUpsertFamilies,
    migrate13Families,
    syncHashedUsers,
    get13FamiliesStatus,
    getAppSettings,
    setAppSetting,
    getMemberLibraryState,
    upsertMemberLibraryState,
    verifyConnectionHealth,
    revocationRecheckMs,
    cacheTtlMs
  };
}
