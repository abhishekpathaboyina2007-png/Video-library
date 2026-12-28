import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import ExcelJS from "exceljs";
import multer from "multer";
import * as XLSX from "xlsx";
import {
  ACCESS_TOKEN_TTL_MS,
  ACCOUNT_STATUSES,
  ALL_ADMIN_PERMISSIONS,
  DEFAULT_CHURCH_ADMIN_PERMISSIONS,
  REFRESH_TTL_DEFAULT_MS,
  REFRESH_TTL_REMEMBER_MS,
  RESET_TOKEN_TTL_MS,
  ROLES,
  SETUP_TOKEN_TTL_MS,
  VERIFICATION_STATUSES,
  createAuthStore,
  generateOpaqueToken,
  generateReadableCode,
  getApproxLocationFromHeaders,
  hashOpaqueToken,
  hashPasswordWithScrypt,
  isUserActiveApproved,
  maskIdentifier,
  normalizeEmail,
  normalizeMobile,
  parseUserAgentSummary,
  safeHttpsPhotoUrl,
  sanitizePermissionsList,
  sanitizeText,
  toAdminUser,
  toPublicUser,
  userHasPermission,
  validatePasswordStrength
} from "./auth-store.js";
import { createServerConfig } from "./server-config.js";
import { EXPECTED_PACKAGE_NAME, inspectAndVerifyApk } from "./apk-verifier.js";
import { createAppUpdateStore } from "./app-update-store.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const UPSTREAM_BASE_URL =
  "https://script.google.com/macros/s/AKfycby_Lxcf0X0bDVZF6hqKcl42YB8AelRc8EoFENbz1D61LaJ9UxZHeqiu7jNtJosgtx05/exec";
const UPSTREAM_API_URL = `${UPSTREAM_BASE_URL}?action=publicData`;
const UPSTREAM_CACHE_MS = 60 * 1000;

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, ".data");
const PROTECTED_VIDEO_DIR = process.env.PROTECTED_VIDEO_DIR
  ? path.resolve(process.env.PROTECTED_VIDEO_DIR)
  : path.join(DATA_DIR, "protected-videos");
const EXPORTS_DIR = path.join(DATA_DIR, "exports");
const CREDENTIALS_XLSX_PATH = path.join(EXPORTS_DIR, "shalom-tabernacle-credentials.xlsx");
const AUTH_STORE_PATH = path.join(DATA_DIR, "admin-auth.json");
const LIBRARY_STORE_PATH = path.join(DATA_DIR, "library-store.json");
const LIVE_SETTINGS_PATH = path.join(DATA_DIR, "live-settings.json");
const SERMON_STORE_PATH = path.join(DATA_DIR, "sermons.json");
const LEGACY_SERMON_STORE_PATH = path.join(DATA_DIR, "private-sermons.json");

const serverConfig = createServerConfig(DATA_DIR);
const loadedServerConfig = serverConfig.loadSync();
const SESSION_SECRET = loadedServerConfig.sessionSecret;

const TOKEN_TTL_MS = ACCESS_TOKEN_TTL_MS;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 15;
const IDENT_RATE_LIMIT_MAX_ATTEMPTS = 8;
const REFRESH_COOKIE_NAME = "shalom_rt";

const loginAttemptMap = new Map();
const identAttemptMap = new Map();

let upstreamCache = {
  fetchedAt: 0,
  videos: []
};
let upstreamPromise = null;

app.set("trust proxy", true);
app.disable("x-powered-by");
app.use(express.json({ limit: "256kb" }));

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

/* ==========================================
   DATA DIRECTORY & ATOMIC FILE HELPERS
========================================== */

function ensureDataDirSync() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

async function readJsonFile(filePath, fallback) {
  try {
    const raw = await fsp.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

async function writeJsonFileAtomic(filePath, payload) {
  ensureDataDirSync();
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(payload, null, 2), {
    encoding: "utf8",
    mode: 0o600
  });
  await fsp.rename(tmpPath, filePath);
}

function emptyLibraryStore() {
  return {
    addedVideos: [],
    videoOverrides: {},
    deletedVideoIds: []
  };
}

async function getLibraryStore() {
  const store = await readJsonFile(LIBRARY_STORE_PATH, emptyLibraryStore());
  return {
    addedVideos: Array.isArray(store.addedVideos) ? store.addedVideos : [],
    videoOverrides:
      store.videoOverrides && typeof store.videoOverrides === "object" && !Array.isArray(store.videoOverrides)
        ? store.videoOverrides
        : {},
    deletedVideoIds: Array.isArray(store.deletedVideoIds) ? store.deletedVideoIds : []
  };
}

const DAY_NAMES_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_SHORT_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_NAMES_TE = ["ఆదివారం", "సోమవారం", "మంగళవారం", "బుధవారం", "గురువారం", "శుక్రవారం", "శనివారం"];

function formatTime12h(hhmm) {
  const [hStr, mStr] = String(hhmm || "09:30").split(":");
  let h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return "09:30 AM";
  const period = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")} ${period}`;
}

function formatTime12hCompact(hhmm) {
  const [hStr, mStr] = String(hhmm || "09:30").split(":");
  let h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return "9:30 AM";
  const period = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, "0")} ${period}`;
}

function formatTeluguTimePhrase(hhmm) {
  const [hStr] = String(hhmm || "09:30").split(":");
  const h = Number(hStr);
  const time12 = formatTime12h(hhmm).replace(/\s*(AM|PM)$/, "");
  if (h < 12) return `ఉదయం ${time12} IST`;
  if (h < 16) return `మధ్యాహ్నం ${time12} IST`;
  if (h < 20) return `సాయంత్రం ${time12} IST`;
  return `రాత్రి ${time12} IST`;
}

function buildDefaultServices() {
  return [
    {
      id: "sunday_morning",
      scheduleType: "weekly",
      specificDate: "",
      day: 0,
      startTime: "09:30",
      endTime: "13:00",
      startHour: 9,
      startMin: 30,
      endHour: 13,
      endMin: 0,
      tabLabel: "Sun 9:30 AM",
      nameEn: "Sunday Morning Service",
      nameTe: "ఆదివారం ఉదయకాల ఆరాధన",
      descEn: "Worship & Ministry Service",
      descTe: "ఉదయకాల ఆరాధన & వాక్య పరిచర్య",
      preacher: "",
      visible: true
    },
    {
      id: "sunday_evening",
      scheduleType: "weekly",
      specificDate: "",
      day: 0,
      startTime: "18:30",
      endTime: "20:30",
      startHour: 18,
      startMin: 30,
      endHour: 20,
      endMin: 30,
      tabLabel: "Sun 6:30 PM",
      nameEn: "Sunday Evening Service",
      nameTe: "ఆదివారం సాయంకాల ఆరాధన",
      descEn: "Evening Praise & Word",
      descTe: "సాయంకాల స్తుతి & వాక్యం",
      preacher: "",
      visible: true
    },
    {
      id: "wednesday_fasting",
      scheduleType: "weekly",
      specificDate: "",
      day: 3,
      startTime: "10:30",
      endTime: "13:00",
      startHour: 10,
      startMin: 30,
      endHour: 13,
      endMin: 0,
      tabLabel: "Wed 10:30 AM",
      nameEn: "Wednesday Fasting & Prayer",
      nameTe: "బుధవారం ఉపవాస ప్రార్థన",
      descEn: "Fasting & Intercession Prayer",
      descTe: "ఉపవాస & మధ్యవర్తిత్వ ప్రార్థన",
      preacher: "",
      visible: true
    },
    {
      id: "friday_cottage",
      scheduleType: "weekly",
      specificDate: "",
      day: 5,
      startTime: "19:00",
      endTime: "21:00",
      startHour: 19,
      startMin: 0,
      endHour: 21,
      endMin: 0,
      tabLabel: "Fri 7:00 PM",
      nameEn: "Friday Cottage Meeting",
      nameTe: "శుక్రవారం ప్రార్థన కూటం",
      descEn: "Cottage Prayer & Fellowship",
      descTe: "కాటేజ్ కూటం & సహవాసం",
      preacher: "",
      visible: true
    }
  ];
}

function parseTimeHHMM(raw) {
  if (typeof raw !== "string") return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const min = Number(m[2]);
  return {
    hour,
    min,
    hhmm: `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`
  };
}

function validateServicePayload(body, existingId = "") {
  if (!body || typeof body !== "object") {
    return { error: "Invalid service payload." };
  }
  const nameEn = sanitizeShortText(body.nameEn, 120);
  if (!nameEn) {
    return { error: "Service title is required." };
  }
  const nameTe = sanitizeShortText(body.nameTe, 120) || nameEn;
  const descEn = sanitizeShortText(body.descEn, 200) || "Worship & Ministry Service";
  const descTe = sanitizeShortText(body.descTe, 200) || descEn;
  const preacher = sanitizeShortText(body.preacher, 100);

  const startParsed = parseTimeHHMM(body.startTime);
  if (!startParsed) {
    return { error: "Valid start time (HH:MM) is required." };
  }
  let endParsed = parseTimeHHMM(body.endTime);
  if (!endParsed) {
    const fallbackHour = Math.min(23, startParsed.hour + 2);
    endParsed = {
      hour: fallbackHour,
      min: startParsed.min,
      hhmm: `${String(fallbackHour).padStart(2, "0")}:${String(startParsed.min).padStart(2, "0")}`
    };
  }
  if (endParsed.hour * 60 + endParsed.min <= startParsed.hour * 60 + startParsed.min) {
    const adjHour = Math.min(23, startParsed.hour + 1);
    const adjMin = adjHour === startParsed.hour ? 59 : startParsed.min;
    endParsed = {
      hour: adjHour,
      min: adjMin,
      hhmm: `${String(adjHour).padStart(2, "0")}:${String(adjMin).padStart(2, "0")}`
    };
  }

  const scheduleType = body.scheduleType === "date" ? "date" : "weekly";
  let specificDate = "";
  let day = Number(body.day);

  if (scheduleType === "date") {
    const rawDate = sanitizeShortText(body.specificDate, 20);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      return { error: "Please choose a valid service date." };
    }
    const [y, m, d] = rawDate.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      return { error: "Invalid calendar date." };
    }
    specificDate = rawDate;
    day = dt.getUTCDay();
  } else {
    if (!Number.isInteger(day) || day < 0 || day > 6) {
      day = 0;
    }
  }

  let tabLabel = sanitizeShortText(body.tabLabel, 32);
  if (!tabLabel) {
    if (scheduleType === "date") {
      const [, mStr, dStr] = specificDate.split("-");
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const mon = months[Number(mStr) - 1] || mStr;
      tabLabel = `${mon} ${Number(dStr)} · ${formatTime12hCompact(startParsed.hhmm)}`;
    } else {
      tabLabel = `${DAY_SHORT_EN[day]} ${formatTime12hCompact(startParsed.hhmm)}`;
    }
  }

  const id = existingId && isSafeRecordId(existingId)
    ? existingId
    : `svc_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

  return {
    data: {
      id,
      scheduleType,
      specificDate,
      day,
      startTime: startParsed.hhmm,
      endTime: endParsed.hhmm,
      startHour: startParsed.hour,
      startMin: startParsed.min,
      endHour: endParsed.hour,
      endMin: endParsed.min,
      tabLabel,
      nameEn,
      nameTe,
      descEn,
      descTe,
      preacher,
      visible: body.visible === undefined ? true : Boolean(body.visible)
    }
  };
}

function sanitizeStoredServices(rawList) {
  if (!Array.isArray(rawList)) {
    return buildDefaultServices();
  }
  const clean = [];
  const seen = new Set();
  for (const item of rawList.slice(0, 24)) {
    if (!item || typeof item !== "object") continue;
    const rawId = typeof item.id === "string" && isSafeRecordId(item.id) ? item.id : "";
    const checked = validateServicePayload(item, rawId);
    if (checked.data && !seen.has(checked.data.id)) {
      seen.add(checked.data.id);
      clean.push(checked.data);
    }
  }
  return clean;
}

function defaultLiveSettings() {
  return {
    mode: "auto",
    liveUrl: "",
    liveTitle: "Sunday Morning Worship & Ministry Service",
    preacher: "Pas. Joel. P",
    location: "Visakhapatnam",
    services: buildDefaultServices(),
    updatedAt: new Date().toISOString()
  };
}

async function getLiveSettings() {
  const settings = await readJsonFile(LIVE_SETTINGS_PATH, defaultLiveSettings());
  return {
    mode: settings.mode === "live" || settings.mode === "off" ? settings.mode : "auto",
    liveUrl: typeof settings.liveUrl === "string" ? settings.liveUrl.trim() : "",
    liveTitle:
      typeof settings.liveTitle === "string" && settings.liveTitle.trim()
        ? settings.liveTitle.trim().slice(0, 200)
        : "Sunday Morning Worship & Ministry Service",
    preacher:
      typeof settings.preacher === "string" && settings.preacher.trim()
        ? settings.preacher.trim().slice(0, 100)
        : "Pas. Joel. P",
    location:
      typeof settings.location === "string" && settings.location.trim()
        ? settings.location.trim().slice(0, 100)
        : "Visakhapatnam",
    services: sanitizeStoredServices(settings.services),
    updatedAt: settings.updatedAt || new Date().toISOString()
  };
}

/* ==========================================
   UNIFIED AUTHENTICATION, RBAC & SESSIONS
========================================== */

function getEnvAdminPassword() {
  const value = process.env.ADMIN_PASSWORD;
  return typeof value === "string" ? value.trim() : "";
}

function isEnvManaged() {
  return getEnvAdminPassword().length > 0;
}

const authStore = createAuthStore({
  dataDir: DATA_DIR,
  legacyAdminAuthPath: AUTH_STORE_PATH,
  getEnvAdminPassword,
  getBackupKeepCount: () => serverConfig.get().backupKeepCount
});

const appUpdateStore = createAppUpdateStore({ dataDir: DATA_DIR });

const apkUploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    appUpdateStore.ensureApkDirSync();
    cb(null, appUpdateStore.apkDir);
  },
  filename: (_req, _file, cb) => {
    cb(null, `shalom_release_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}.apk`);
  }
});

const apkUpload = multer({
  storage: apkUploadStorage,
  limits: { fileSize: 150 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(String(file.originalname || "")).toLowerCase();
    if (ext !== ".apk") {
      return cb(new Error("Only signed Android .apk files are allowed."));
    }
    cb(null, true);
  }
});

const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 }
});

const sermonUploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureProtectedVideoDirSync();
    cb(null, PROTECTED_VIDEO_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(String(file.originalname || "")).toLowerCase();
    const safeExt = Object.prototype.hasOwnProperty.call(MIME_BY_EXT, ext) ? ext : ".mp4";
    cb(null, `sermon_${crypto.randomUUID().replace(/-/g, "")}${safeExt}`);
  }
});

const sermonUpload = multer({
  storage: sermonUploadStorage,
  limits: { fileSize: 250 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(String(file.originalname || "")).toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(MIME_BY_EXT, ext)) {
      return cb(new Error("Only video/audio files (.mp4, .m4v, .webm, .mov, .mkv, .mp3, .m4a) are allowed."));
    }
    cb(null, true);
  }
});

// Short-lived in-memory Excel/Sheets import previews (stores scrypt hashes ONLY, never plaintext passwords)
const importPreviewMap = new Map();
const IMPORT_PREVIEW_TTL_MS = 15 * 60 * 1000;

function pruneImportPreviews() {
  const now = Date.now();
  for (const [key, val] of importPreviewMap.entries()) {
    if (!val || now > val.expiresAt) {
      importPreviewMap.delete(key);
    }
  }
}

function normalizeHeaderKey(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function extractMappedImportRow(obj) {
  const norm = {};
  for (const [k, v] of Object.entries(obj || {})) {
    norm[normalizeHeaderKey(k)] = v === null || v === undefined ? "" : String(v).trim();
  }
  const familyName =
    norm.familyname || norm.fullname || norm.name || norm.headname || norm.membername || "";
  const memberId =
    norm.familymemberid || norm.memberid || norm.familyid || norm.id || "";
  const password = norm.password || norm.passcode || norm.pin || "";
  const mobile =
    norm.mobilenumber || norm.mobile || norm.phone || norm.phonenumber || norm.contact || "";
  const email = norm.email || norm.emailaddress || "";
  const familyInfo =
    norm.familydetails || norm.familyinfo || norm.details || norm.notes || norm.members || "";
  const roleRaw = (norm.role || "").toLowerCase();
  const role = roleRaw === "church_admin" || roleRaw === "church admin" ? ROLES.CHURCH_ADMIN : ROLES.MEMBER;
  return { familyName, memberId, password, mobile, email, familyInfo, role };
}

function buildImportPreviewFromObjects(rawRows, db, sourceLabel) {
  pruneImportPreviews();
  const existingById = new Map();
  for (const u of db.users) {
    existingById.set(String(u.memberId || "").toUpperCase(), u);
    existingById.set(String(u.memberId || "").toUpperCase().replace(/[\s-]+/g, ""), u);
  }
  const seenInBatch = new Set();
  const previewRows = [];
  const preparedEntries = [];
  let validCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  rawRows.forEach((raw, idx) => {
    const rowNumber = idx + 2;
    const mapped = extractMappedImportRow(raw);
    const cleanName = sanitizeText(mapped.familyName, 120);
    const cleanMemberId = sanitizeText(mapped.memberId, 40).toUpperCase();
    const compactId = cleanMemberId.replace(/[\s-]+/g, "");
    const cleanMobile = mapped.mobile ? normalizeMobile(mapped.mobile) : "";
    const cleanEmail = mapped.email ? normalizeEmail(mapped.email) : "";
    const cleanFamilyInfo = sanitizeText(mapped.familyInfo, 300);

    const errors = [];
    if (!cleanName) errors.push("Missing Family Name");
    if (!cleanMemberId) errors.push("Missing Family Member ID");
    else if (!/^[A-Z0-9_-]{3,40}$/.test(cleanMemberId)) {
      errors.push("Member ID must use letters, numbers, dashes, or underscores (3–40 chars)");
    }

    if (compactId && seenInBatch.has(compactId)) {
      errors.push("Duplicate Member ID in uploaded file");
    }
    if (compactId) seenInBatch.add(compactId);

    const existingUser = compactId ? existingById.get(cleanMemberId) || existingById.get(compactId) || null : null;
    const isExisting = Boolean(existingUser);
    if (existingUser && existingUser.role === ROLES.SUPER_ADMIN) {
      errors.push("Cannot overwrite Super Admin account via spreadsheet import");
    }

    const hasPassword = Boolean(mapped.password);
    let passwordValid = false;
    if (!hasPassword) {
      errors.push("Missing Password");
    } else {
      const pwErr = validatePasswordStrength(mapped.password);
      if (pwErr) errors.push(pwErr);
      else passwordValid = true;
    }

    if (mapped.mobile && !cleanMobile) {
      errors.push("Invalid mobile number format");
    }
    if (mapped.email && !cleanEmail) {
      errors.push("Invalid email format");
    }

    const rowState = errors.length
      ? errors.some((e) => e.includes("Duplicate"))
        ? "duplicate"
        : "invalid"
      : isExisting
      ? "existing"
      : "new";

    if (rowState === "duplicate") duplicateCount += 1;
    else if (rowState === "invalid") invalidCount += 1;
    else validCount += 1;

    previewRows.push({
      rowNumber,
      familyName: cleanName,
      memberId: cleanMemberId,
      mobile: cleanMobile || mapped.mobile || "",
      email: cleanEmail || "",
      familyInfo: cleanFamilyInfo,
      role: mapped.role,
      passwordValid,
      isExisting,
      state: rowState,
      errors
    });

    if (!errors.length && passwordValid) {
      // Hash IMMEDIATELY on preview so plaintext passwords never persist in memory or on disk
      const hashed = hashPasswordWithScrypt(mapped.password);
      preparedEntries.push({
        rowNumber,
        familyName: cleanName,
        memberId: cleanMemberId,
        mobile: cleanMobile,
        email: cleanEmail,
        familyInfo: cleanFamilyInfo,
        role: mapped.role,
        passwordHash: hashed,
        isExisting
      });
    }
  });

  const previewId = `imp_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  importPreviewMap.set(previewId, {
    previewId,
    source: sourceLabel,
    preparedEntries,
    expiresAt: Date.now() + IMPORT_PREVIEW_TTL_MS
  });

  return {
    previewId,
    source: sourceLabel,
    totalRows: rawRows.length,
    validCount,
    newCount: preparedEntries.filter((e) => !e.isExisting).length,
    existingCount: preparedEntries.filter((e) => e.isExisting).length,
    duplicateCount,
    invalidCount,
    rows: previewRows
  };
}

function getGoogleBearerToken(req) {
  const token = String(req.headers["x-google-access-token"] || "").trim();
  if (!token || token.length < 20 || token.length > 4096) return "";
  return token;
}

function isValidGoogleResourceId(id) {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{10,120}$/.test(id);
}

function isNativeAndroidClient(req) {
  const headerVal = String(req.headers["x-client-platform"] || "").trim().toLowerCase();
  const bodyVal = String(req.body?.clientPlatform || "").trim().toLowerCase();
  return headerVal === "android" || bodyVal === "android";
}

function getEffectiveRefreshTtlRememberMs() {
  const days = Number(process.env.REFRESH_TTL_REMEMBER_DAYS);
  if (Number.isFinite(days) && days >= 1 && days <= 365) {
    return Math.floor(days) * 24 * 60 * 60 * 1000;
  }
  return REFRESH_TTL_REMEMBER_MS;
}

function ensureProtectedVideoDirSync() {
  if (!fs.existsSync(PROTECTED_VIDEO_DIR)) {
    fs.mkdirSync(PROTECTED_VIDEO_DIR, { recursive: true, mode: 0o700 });
  }
}

function resolveSafeProtectedVideoPath(storageKey) {
  const cleanName = path.basename(String(storageKey || "").trim());
  if (!cleanName || cleanName === "." || cleanName === ".." || cleanName.includes("\0")) {
    return null;
  }
  ensureProtectedVideoDirSync();
  const resolved = path.resolve(PROTECTED_VIDEO_DIR, cleanName);
  const basePrefix = PROTECTED_VIDEO_DIR.endsWith(path.sep)
    ? PROTECTED_VIDEO_DIR
    : PROTECTED_VIDEO_DIR + path.sep;
  if (!resolved.startsWith(basePrefix)) {
    return null;
  }
  return resolved;
}

const MIME_BY_EXT = Object.freeze({
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4"
});

function isRequestHttps(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  return Boolean(req.secure || proto === "https");
}

function parseCookies(header) {
  const out = {};
  if (typeof header !== "string" || !header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function setRefreshCookie(req, res, token, maxAgeMs) {
  const parts = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/api/auth",
    "HttpOnly",
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`
  ];
  if (isRequestHttps(req)) {
    parts.push("SameSite=None", "Secure", "Partitioned");
  } else {
    parts.push("SameSite=Lax");
  }
  res.setHeader("Set-Cookie", parts.join("; "));
}

function clearRefreshCookie(req, res) {
  const parts = [
    `${REFRESH_COOKIE_NAME}=`,
    "Path=/api/auth",
    "HttpOnly",
    "Max-Age=0"
  ];
  if (isRequestHttps(req)) {
    parts.push("SameSite=None", "Secure", "Partitioned");
  } else {
    parts.push("SameSite=Lax");
  }
  res.setHeader("Set-Cookie", parts.join("; "));
}

function verifyCookieCsrf(req) {
  const xrw = String(req.headers["x-requested-with"] || "").trim();
  if (xrw === "ShalomTabernacle") return true;

  const origin = String(req.headers.origin || "").trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

function signAccessToken({ user, sessionId, accessJti }) {
  const now = Date.now();
  const payload = {
    sub: user.id,
    memberId: user.memberId,
    role: user.role,
    sid: sessionId,
    jti: accessJti,
    iat: now,
    exp: now + TOKEN_TTL_MS
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigB64 = crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(payloadB64)
    .digest("base64url");
  return `${payloadB64}.${sigB64}`;
}

function decodeAndVerifyAccessToken(authHeader) {
  if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(payloadB64)
    .digest();

  let providedSig;
  try {
    providedSig = Buffer.from(sigB64, "base64url");
  } catch {
    return null;
  }
  if (providedSig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(providedSig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (
      !payload ||
      typeof payload.sub !== "string" ||
      typeof payload.sid !== "string" ||
      typeof payload.exp !== "number" ||
      Date.now() > payload.exp
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

async function resolveActiveSession(req) {
  const payload = decodeAndVerifyAccessToken(req.headers.authorization);
  if (!payload) return null;

  const db = await authStore.readDb();
  const session = db.user_sessions.find(
    (s) => s.sessionId === payload.sid && s.userId === payload.sub
  );
  const user = db.users.find((u) => u.id === payload.sub);
  if (!user) {
    return { error: "ACCOUNT_NOT_FOUND", status: 401, message: "Account not found. Please sign in again." };
  }
  if (user.isBlocked) {
    return {
      error: "ACCOUNT_BLOCKED",
      accountStatus: ACCOUNT_STATUSES.SUSPENDED,
      status: 403,
      message: user.blockedReason
        ? `Your account has been blocked by administration: ${user.blockedReason}`
        : "Your account has been blocked by Shalom Tabernacle administration."
    };
  }
  if (!isUserActiveApproved(user)) {
    return {
      error: `ACCOUNT_${user.status}`,
      accountStatus: user.status,
      status: 403,
      message: statusDenialMessage(user.status)
    };
  }
  if (!session || session.revokedAt || Date.now() > session.expiresAt) {
    return { error: "SESSION_REVOKED", status: 401, message: "Your session has ended. Please sign in again." };
  }
  if (session.deviceId) {
    const dev = db.registered_devices.find((d) => d.id === session.deviceId);
    if (dev && dev.revokedAt) {
      return {
        error: "DEVICE_REVOKED",
        status: 401,
        message: "This device has been revoked by administration. Please contact the Pastor/Admin."
      };
    }
  }
  if (user.mustSetPassword) {
    return {
      error: "PASSWORD_SETUP_REQUIRED",
      status: 403,
      message: "Please complete your first-time password setup before continuing."
    };
  }

  // Throttle lastActivityAt disk updates to once every 2 minutes
  if (!session.lastActivityAt || Date.now() - new Date(session.lastActivityAt).getTime() > 120000) {
    authStore
      .mutate((mDb) => {
        const target = mDb.user_sessions.find((s) => s.sessionId === session.sessionId);
        if (target && !target.revokedAt) {
          target.lastActivityAt = new Date().toISOString();
        }
      })
      .catch(() => {});
  }

  return { payload, session, user };
}

function statusDenialMessage(status) {
  switch (status) {
    case ACCOUNT_STATUSES.PENDING:
      return "Your membership is pending verification by the Pastor/Admin.";
    case ACCOUNT_STATUSES.REJECTED:
      return "Your membership access request was declined. Please contact Shalom Tabernacle administration.";
    case ACCOUNT_STATUSES.SUSPENDED:
      return "Your account is temporarily suspended. Please contact the Pastor/Admin.";
    case ACCOUNT_STATUSES.REVOKED:
      return "Your membership access has been revoked by administration.";
    case ACCOUNT_STATUSES.INACTIVE:
      return "Your account is not yet active. Please complete first-time setup or contact administration.";
    default:
      return "Access denied.";
  }
}

async function requireAuth(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const resolved = await resolveActiveSession(req);
    if (!resolved) {
      return res.status(401).json({
        success: false,
        code: "AUTH_REQUIRED",
        message: "Please sign in with your Shalom Tabernacle account."
      });
    }
    if (resolved.error) {
      return res.status(resolved.status || 401).json({
        success: false,
        code: resolved.error,
        accountStatus: resolved.accountStatus || undefined,
        message: resolved.message
      });
    }
    req.auth = {
      user: resolved.user,
      session: resolved.session,
      tokenPayload: resolved.payload
    };
    req.adminSession = resolved.session;

    // Enforce minimum_supported_version_code for Android clients on protected APIs
    const reqPath = String(req.path || "").toLowerCase();
    const isVersionExempt =
      reqPath.startsWith("/api/auth/") ||
      reqPath === "/api/me" ||
      reqPath.startsWith("/api/me/sessions") ||
      reqPath.startsWith("/api/me/notifications") ||
      reqPath.startsWith("/api/app-update/") ||
      reqPath.startsWith("/api/admin/app-updates");
    if (!isVersionExempt) {
      const verCheck = await appUpdateStore.checkVersionAllowed(req);
      if (!verCheck.allowed) {
        return res.status(426).json({
          success: false,
          code: verCheck.code,
          installedVersionCode: verCheck.installedVersionCode,
          minimumSupportedVersionCode: verCheck.minimumSupportedVersionCode,
          latestVersion: verCheck.latestVersion,
          latestVersionCode: verCheck.latestVersionCode,
          message: verCheck.message
        });
      }
    }

    next();
  } catch {
    return res.status(500).json({ success: false, message: "Authentication check failed." });
  }
}

function requirePermission(permission) {
  return async (req, res, next) => {
    await requireAuth(req, res, () => {
      const user = req.auth?.user;
      const allowed =
        permission === "any_admin"
          ? user?.role === ROLES.SUPER_ADMIN || user?.role === ROLES.CHURCH_ADMIN
          : permission === "super_admin"
          ? user?.role === ROLES.SUPER_ADMIN
          : userHasPermission(user, permission);

      if (!allowed) {
        return res.status(403).json({
          success: false,
          code: "FORBIDDEN",
          message: "You do not have permission to perform this action."
        });
      }
      next();
    });
  };
}

const requireAdminAuth = requirePermission("any_admin");

function getClientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || "unknown").slice(0, 64);
}

function isRateLimited(map, key, maxAttempts) {
  const now = Date.now();
  const entry = map.get(key);
  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    map.set(key, { windowStart: now, count: 1 });
    return { limited: false, count: 1 };
  }
  entry.count += 1;
  return { limited: entry.count > maxAttempts, count: entry.count };
}

function clearRateLimitFor(map, key) {
  map.delete(key);
}

function checkRateLimit(req, res, next) {
  const clientIp = getClientIp(req);
  const resIp = isRateLimited(loginAttemptMap, clientIp, RATE_LIMIT_MAX_ATTEMPTS);
  if (resIp.limited) {
    return res.status(429).json({
      success: false,
      code: "RATE_LIMITED",
      message: "Too many authentication attempts. Please wait a few minutes and try again."
    });
  }
  return next();
}

function checkForgotRateLimit(req, res, next) {
  const clientIp = getClientIp(req);
  const resIp = isRateLimited(loginAttemptMap, `fp:${clientIp}`, 6);
  if (resIp.limited) {
    return res.status(429).json({
      success: false,
      code: "RATE_LIMITED",
      message: "Too many recovery requests. Please wait a few minutes and try again."
    });
  }
  return next();
}

function getPasswordStatus(user) {
  if (!user) return "none";
  if (user.isEnvManaged) return "env_managed";
  if (user.mustSetPassword) return "setup_required";
  if (user.passwordHash) return "set";
  return "none";
}

// Structured redacted server auth logger — strictly strips any credential/token fields.
const REDACTED_LOG_KEYS = new Set([
  "password",
  "newpassword",
  "currentpassword",
  "confirmpassword",
  "passwordhash",
  "salt",
  "hash",
  "token",
  "accesstoken",
  "refreshtoken",
  "devicetoken",
  "setupcode",
  "resetcode",
  "code",
  "secret",
  "apikey",
  "authorization",
  "cookie"
]);

function sanitizeLogMeta(meta) {
  if (!meta || typeof meta !== "object") return {};
  const clean = {};
  for (const [k, v] of Object.entries(meta)) {
    if (REDACTED_LOG_KEYS.has(String(k).toLowerCase())) continue;
    if (v === undefined) continue;
    if (typeof v === "string") clean[k] = v.slice(0, 240);
    else if (typeof v === "number" || typeof v === "boolean" || v === null) clean[k] = v;
  }
  return clean;
}

function logAuthEvent(event, meta = {}) {
  try {
    const entry = {
      ts: new Date().toISOString(),
      event: String(event || "auth.event"),
      ...sanitizeLogMeta(meta)
    };
    console.log(`[AUTH_LOG] ${JSON.stringify(entry)}`);
  } catch {}
}

function getSafeAppVersion(req) {
  return sanitizeText(req.body?.appVersion || req.headers["x-app-version"] || "", 32);
}

function getSafeAppVersionCode(req) {
  const raw = req.body?.appVersionCode ?? req.headers["x-app-version-code"];
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 2_000_000_000 ? n : null;
}

function issueSessionRecords(db, { user, req, rememberMe = false, suppliedDeviceToken = "", authMethod = "password" }) {
  const ua = parseUserAgentSummary(req.headers["user-agent"]);
  const appVersion = getSafeAppVersion(req);
  const appVersionCode = getSafeAppVersionCode(req);
  const ip = getClientIp(req);
  const approxLocation = getApproxLocationFromHeaders(req.headers);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const passwordStatus = getPasswordStatus(user);
  const passwordUpdatedAt = user?.passwordUpdatedAt || null;

  let isNewDevice = false;
  let deviceTokenToReturn = "";
  let deviceRecord = null;

  const cleanDeviceToken = typeof suppliedDeviceToken === "string" ? suppliedDeviceToken.trim() : "";
  if (cleanDeviceToken && cleanDeviceToken.length >= 24 && cleanDeviceToken.length <= 128) {
    const tokenHash = hashOpaqueToken(cleanDeviceToken);
    const matched = db.registered_devices.find((d) => d.userId === user.id && d.deviceTokenHash === tokenHash);
    if (matched && !matched.revokedAt) {
      deviceRecord = matched;
      deviceRecord.lastSeenAt = nowIso;
      deviceRecord.deviceLabel = ua.deviceLabel;
      deviceRecord.deviceType = ua.deviceType;
      deviceRecord.os = ua.os;
    }
  }

  if (!deviceRecord) {
    const maxDevices = serverConfig.get().maxDevicesPerFamily || 3;
    const activeDevices = db.registered_devices.filter((d) => d.userId === user.id && !d.revokedAt);
    if (user.role === ROLES.MEMBER && activeDevices.length >= maxDevices) {
      return {
        deviceLimitReached: true,
        limit: maxDevices,
        activeCount: activeDevices.length
      };
    }
    const hadPriorDevices = activeDevices.length > 0;
    isNewDevice = hadPriorDevices;
    deviceTokenToReturn = generateOpaqueToken(24);
    deviceRecord = {
      id: `dev_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      userId: user.id,
      memberId: user.memberId,
      deviceTokenHash: hashOpaqueToken(deviceTokenToReturn),
      deviceLabel: ua.deviceLabel,
      deviceType: ua.deviceType,
      os: ua.os,
      firstSeenAt: nowIso,
      lastSeenAt: nowIso,
      trusted: !hadPriorDevices,
      revokedAt: null,
      revokedBy: "",
      revokedReason: ""
    };
    db.registered_devices.push(deviceRecord);
  }

  const refreshTtl = rememberMe ? getEffectiveRefreshTtlRememberMs() : REFRESH_TTL_DEFAULT_MS;
  const refreshToken = generateOpaqueToken(32);
  const sessionId = `ses_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`;
  const accessJti = crypto.randomUUID();
  const clientPlatform = isNativeAndroidClient(req) ? "android" : "web";

  const session = {
    sessionId,
    userId: user.id,
    memberId: user.memberId,
    role: user.role,
    refreshTokenHash: hashOpaqueToken(refreshToken),
    accessJti,
    deviceId: deviceRecord.id,
    deviceLabel: ua.deviceLabel,
    deviceType: ua.deviceType,
    os: ua.os,
    clientPlatform,
    appVersion,
    appVersionCode,
    ip,
    approxLocation,
    rememberMe: Boolean(rememberMe),
    createdAt: nowIso,
    lastActivityAt: nowIso,
    expiresAt: nowMs + refreshTtl,
    revokedAt: null,
    revokedReason: "",
    revokedBy: ""
  };

  db.user_sessions.unshift(session);
  user.lastLoginAt = nowIso;
  user.lastLoginDevice = ua.deviceLabel;

  // Record successful login (password status metadata only — never plaintext passwords or hashes)
  db.login_history.unshift({
    id: `log_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
    outcome: "success",
    userId: user.id,
    memberId: user.memberId,
    memberName: user.fullName,
    mobile: user.mobile || "",
    role: user.role,
    authMethod,
    passwordStatus,
    passwordUpdatedAt,
    attemptedIdentifierMasked: user.memberId,
    failureCategory: "",
    deviceLabel: ua.deviceLabel,
    deviceType: ua.deviceType,
    os: ua.os,
    appVersion,
    sessionId,
    ip,
    approxLocation,
    isNewDevice,
    suspicious: false,
    rateLimited: false,
    createdAt: nowIso
  });
  if (db.login_history.length > 5000) db.login_history.length = 5000;

  logAuthEvent("auth.login.success", {
    memberId: user.memberId,
    role: user.role,
    mobile: user.mobile || "",
    authMethod,
    passwordStatus,
    passwordUpdatedAt,
    deviceLabel: ua.deviceLabel,
    deviceType: ua.deviceType,
    os: ua.os,
    appVersion,
    ip,
    approxLocation,
    isNewDevice,
    sessionId
  });

  if (isNewDevice) {
    authStore.appendSecurityEvent(db, {
      type: "new_device_login",
      severity: "warning",
      userId: user.id,
      memberId: user.memberId,
      message: `New device login detected for ${user.fullName} (${user.memberId}) from ${ua.deviceLabel}.`,
      meta: { sessionId, deviceType: ua.deviceType, os: ua.os, approxLocation }
    });
    authStore.appendNotification(db, {
      recipientUserId: user.id,
      type: "new_device_login",
      title: "New device sign-in detected",
      message: `Your account was signed in from ${ua.deviceLabel}. If this wasn't you, change your password and contact the Pastor/Admin.`
    });
    authStore.appendNotification(db, {
      recipientRole: "admin",
      type: "new_device_login",
      title: `New device login: ${user.memberId}`,
      message: `${user.fullName} (${user.memberId}) signed in from an unrecognized device (${ua.deviceLabel}).`
    });
  }

  const accessToken = signAccessToken({ user, sessionId, accessJti });
  return {
    accessToken,
    refreshToken,
    refreshTtl,
    session,
    deviceToken: deviceTokenToReturn,
    isNewDevice
  };
}

function recordFailedLogin(db, { identifier, user, failureCategory, req, rateLimited = false, suspicious = false, authMethod = "password" }) {
  const ua = parseUserAgentSummary(req.headers["user-agent"]);
  const appVersion = getSafeAppVersion(req);
  const ip = getClientIp(req);
  const approxLocation = getApproxLocationFromHeaders(req.headers);
  const nowIso = new Date().toISOString();
  const maskedIdentifier = maskIdentifier(identifier);
  const passwordStatus = getPasswordStatus(user);
  const passwordUpdatedAt = user?.passwordUpdatedAt || null;

  db.login_history.unshift({
    id: `log_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
    outcome: "failed",
    userId: user?.id || "",
    memberId: user?.memberId || "",
    memberName: user?.fullName || "",
    mobile: user?.mobile || "",
    role: user?.role || "",
    authMethod,
    passwordStatus,
    passwordUpdatedAt,
    attemptedIdentifierMasked: maskedIdentifier,
    failureCategory,
    deviceLabel: ua.deviceLabel,
    deviceType: ua.deviceType,
    os: ua.os,
    appVersion,
    sessionId: "",
    ip,
    approxLocation,
    isNewDevice: false,
    suspicious: Boolean(suspicious || rateLimited),
    rateLimited: Boolean(rateLimited),
    createdAt: nowIso
  });
  if (db.login_history.length > 5000) db.login_history.length = 5000;

  logAuthEvent("auth.login.failed", {
    memberId: user?.memberId || "",
    role: user?.role || "",
    mobile: user?.mobile || "",
    attemptedIdentifierMasked: maskedIdentifier,
    authMethod,
    passwordStatus,
    failureCategory,
    deviceLabel: ua.deviceLabel,
    deviceType: ua.deviceType,
    os: ua.os,
    appVersion,
    ip,
    approxLocation,
    rateLimited: Boolean(rateLimited),
    suspicious: Boolean(suspicious || rateLimited)
  });

  if (suspicious || rateLimited) {
    authStore.appendSecurityEvent(db, {
      type: rateLimited ? "failed_rate_limit" : "suspicious_login",
      severity: "high",
      userId: user?.id || "",
      memberId: user?.memberId || "",
      message: `Suspicious/repeated failed login attempt (${failureCategory}) from ${ua.deviceLabel}.`,
      meta: { attemptedIdentifierMasked: maskIdentifier(identifier), ip, approxLocation }
    });
    authStore.appendNotification(db, {
      recipientRole: "admin",
      type: "suspicious_login",
      title: "Suspicious login activity",
      message: `Repeated failed sign-in attempts (${failureCategory}) for ${maskIdentifier(identifier)}.`
    });
  }
}

/* ==========================================
   YOUTUBE & INPUT VALIDATION HELPERS
========================================== */

const YOUTUBE_ALLOWED_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be"
]);

function safeHttpsYouTubeUrl(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return "";
    const host = parsed.hostname.toLowerCase();
    if (!YOUTUBE_ALLOWED_HOSTS.has(host)) return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function safeHttpsAudioUrl(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length > 1000) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function extractYouTubeVideoId(urlValue) {
  if (typeof urlValue !== "string") return "";
  const trimmed = urlValue.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (!YOUTUBE_ALLOWED_HOSTS.has(host)) return "";

    if (host === "youtu.be") {
      const id = parsed.pathname.replace(/^\/+/, "").split("/")[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : "";
    }

    const v = parsed.searchParams.get("v");
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;

    const parts = parsed.pathname.split("/").filter(Boolean);
    const markerIdx = parts.findIndex((p) => p === "embed" || p === "shorts" || p === "live" || p === "v");
    if (markerIdx !== -1 && parts[markerIdx + 1] && /^[A-Za-z0-9_-]{11}$/.test(parts[markerIdx + 1])) {
      return parts[markerIdx + 1];
    }
  } catch {
    return "";
  }
  return "";
}

function sanitizeShortText(value, maxLen) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

function isSafeRecordId(id) {
  if (typeof id !== "string") return false;
  if (!/^[A-Za-z0-9_-]{2,120}$/.test(id)) return false;
  if (id === "__proto__" || id === "constructor" || id === "prototype") return false;
  return true;
}

function validateVideoPayload(body) {
  if (!body || typeof body !== "object") {
    return { error: "Invalid request payload." };
  }
  const title = sanitizeShortText(body.Title, 200);
  if (!title) {
    return { error: "Video title is required." };
  }

  const safeUrl = safeHttpsYouTubeUrl(body.YouTube_URL);
  if (!safeUrl) {
    return { error: "Please enter a valid https:// YouTube video URL (youtube.com or youtu.be)." };
  }

  const videoId = extractYouTubeVideoId(safeUrl);
  if (!videoId) {
    return { error: "Could not find a valid 11-character YouTube video ID in that URL." };
  }

  const audioChecked = safeHttpsAudioUrl(body.Audio_URL || "");
  if (audioChecked === null) {
    return { error: "Audio URL must be a valid https:// link (e.g., https://.../sermon.mp3)." };
  }

  return {
    data: {
      Title: title,
      YouTube_URL: safeUrl,
      YouTube_ID: videoId,
      Audio_URL: audioChecked,
      Category: sanitizeShortText(body.Category, 80) || "Message",
      Preacher: sanitizeShortText(body.Preacher, 100),
      Description: sanitizeShortText(body.Description, 2000),
      Date_Added: sanitizeShortText(body.Date_Added, 40) || new Date().toISOString().slice(0, 10),
      Featured: Boolean(body.Featured),
      Visible: body.Visible === undefined ? true : Boolean(body.Visible)
    }
  };
}

/* ==========================================
   UPSTREAM GOOGLE SHEETS SYNC + MERGE
========================================== */

function getSafeEnvHttpsUrl(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1000) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

function getSheetsReadUrl() {
  return getSafeEnvHttpsUrl(process.env.SHEETS_READ_URL) || UPSTREAM_API_URL;
}

function getSheetsSyncConfig() {
  const token = typeof process.env.SHEETS_SYNC_TOKEN === "string"
    ? process.env.SHEETS_SYNC_TOKEN.trim()
    : "";
  const customSyncUrl = getSafeEnvHttpsUrl(process.env.SHEETS_SYNC_URL);
  const readUrl = getSheetsReadUrl();
  const defaultExecUrl = readUrl.split("?")[0] || UPSTREAM_BASE_URL;
  return {
    configured: token.length > 0,
    syncUrl: customSyncUrl || defaultExecUrl,
    token
  };
}

async function syncChangeToGoogleSheet({ action, type, item = null, id = "" }) {
  const cfg = getSheetsSyncConfig();
  if (!cfg.configured) {
    return {
      configured: false,
      synced: false,
      message: "Saved on app server. Configure SHEETS_SYNC_TOKEN to sync writes back to your Google Sheet."
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(cfg.syncUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: cfg.token,
        action,
        type,
        id,
        item
      }),
      signal: controller.signal
    });
    clearTimeout(timer);

    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}

    if (res.ok && json && json.success) {
      upstreamCache.fetchedAt = 0;
      return {
        configured: true,
        synced: true,
        message: "Saved and synced with Google Sheet."
      };
    }

    return {
      configured: true,
      synced: false,
      message: json?.error || json?.message || `Google Sheet returned HTTP ${res.status}.`
    };
  } catch {
    return {
      configured: true,
      synced: false,
      message: "Saved on app server, but could not reach the Google Sheet sync endpoint."
    };
  }
}

async function fetchUpstreamLibrary(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && upstreamCache.fetchedAt > 0 && now - upstreamCache.fetchedAt < UPSTREAM_CACHE_MS) {
    return upstreamCache;
  }

  if (upstreamPromise && !forceRefresh) {
    return upstreamPromise;
  }

  upstreamPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      const res = await fetch(getSheetsReadUrl(), { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json && json.success) {
        upstreamCache = {
          fetchedAt: Date.now(),
          videos: Array.isArray(json.videos) ? json.videos : []
        };
      }
    } catch (err) {
      console.warn("Upstream library refresh skipped:", err?.message || err);
    } finally {
      upstreamPromise = null;
    }
    return upstreamCache;
  })();

  return upstreamPromise;
}

function resolveItemId(item, fallbackPrefix, idx) {
  const raw = item?.ID || item?.id || "";
  if (typeof raw === "string" && isSafeRecordId(raw)) return raw;
  const ytId = item?.YouTube_ID || "";
  if (ytId && isSafeRecordId(String(ytId))) return `${fallbackPrefix}_${ytId}`;
  return `${fallbackPrefix}_row_${idx}`;
}

async function getMergedLibrary({ includeHidden = false, forceRefresh = false } = {}) {
  const [upstream, store] = await Promise.all([
    fetchUpstreamLibrary(forceRefresh),
    getLibraryStore()
  ]);

  const deletedVideoSet = new Set(store.deletedVideoIds);

  const mergedVideos = [];
  const seenVideoIds = new Set();

  for (const custom of store.addedVideos) {
    const id = resolveItemId(custom, "vid", mergedVideos.length);
    if (deletedVideoSet.has(id) || seenVideoIds.has(id)) continue;
    seenVideoIds.add(id);
    const override = Object.prototype.hasOwnProperty.call(store.videoOverrides, id)
      ? store.videoOverrides[id]
      : null;
    const item = { ...custom, ...(override || {}), ID: id, _source: "custom" };
    if (includeHidden || item.Visible !== false) {
      mergedVideos.push(item);
    }
  }

  upstream.videos.forEach((raw, idx) => {
    const id = resolveItemId(raw, "upvid", idx);
    if (deletedVideoSet.has(id) || seenVideoIds.has(id)) return;
    seenVideoIds.add(id);
    const override = Object.prototype.hasOwnProperty.call(store.videoOverrides, id)
      ? store.videoOverrides[id]
      : null;
    const item = { ...raw, ...(override || {}), ID: id, _source: "sheets" };
    if (includeHidden || item.Visible !== false) {
      mergedVideos.push(item);
    }
  });

  return {
    videos: mergedVideos
  };
}

/* ==========================================
   EXPLICIT BLOCK ON PUBLIC REGISTRATION
========================================== */

app.post(["/api/auth/register", "/api/register", "/api/signup"], (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  return res.status(403).json({
    success: false,
    code: "PUBLIC_REGISTRATION_DISABLED",
    message: "Public registration is disabled. Accounts can only be created by Shalom Tabernacle administrators."
  });
});

/* ==========================================
   UNIFIED AUTHENTICATION ROUTES
========================================== */

app.get("/api/auth/status", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const db = await authStore.readDb();
    const envManaged = isEnvManaged();
    const hasUsableSuperAdmin = db.users.some((u) => u.role === ROLES.SUPER_ADMIN && Boolean(u.passwordHash));
    const needsSetup = !envManaged && !hasUsableSuperAdmin;
    const resolved = await resolveActiveSession(req);
    const authenticated = Boolean(resolved && !resolved.error);
    const otpProviderConfigured = Boolean(
      String(process.env.SMS_OTP_PROVIDER || "").trim() &&
        String(process.env.SMS_OTP_API_KEY || "").trim()
    );

    return res.json({
      success: true,
      configured: !needsSetup,
      needsSetup,
      envManaged,
      otpProviderConfigured,
      authenticated,
      user: authenticated ? toPublicUser(resolved.user) : null,
      authError: resolved?.error ? { code: resolved.error, status: resolved.accountStatus || null, message: resolved.message } : null
    });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to check authentication status." });
  }
});

app.post("/api/auth/setup-super-admin", checkRateLimit, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (isEnvManaged()) {
    return res.status(403).json({
      success: false,
      message: "Super Admin password is already configured via ADMIN_PASSWORD environment secret."
    });
  }

  const fullName = sanitizeText(req.body?.fullName || "Pastor / Super Admin", 120) || "Pastor / Super Admin";
  const mobile = normalizeMobile(req.body?.mobile || "");
  const email = normalizeEmail(req.body?.email || "");
  const password = typeof req.body?.password === "string" ? req.body.password : "";

  const pwErr = validatePasswordStrength(password);
  if (pwErr) {
    return res.status(400).json({ success: false, message: pwErr });
  }

  try {
    const outcome = await authStore.mutate((db) => {
      const existingShell = db.users.find((u) => u.role === ROLES.SUPER_ADMIN && !u.passwordHash);
      if (db.users.some((u) => u.role === ROLES.SUPER_ADMIN && Boolean(u.passwordHash))) {
        return { alreadyClaimed: true };
      }

      const nowIso = new Date().toISOString();
      let user;
      if (existingShell) {
        existingShell.fullName = fullName || existingShell.fullName;
        if (mobile) existingShell.mobile = mobile;
        if (email) existingShell.email = email;
        existingShell.passwordHash = hashPasswordWithScrypt(password);
        existingShell.passwordUpdatedAt = nowIso;
        existingShell.mustSetPassword = false;
        existingShell.isEnvManaged = false;
        existingShell.adminNotes = "Claimed initial Super Admin password (zero-env mode).";
        existingShell.updatedAt = nowIso;
        user = existingShell;
      } else {
        const memberId = authStore.allocateNextMemberId(db);
        user = {
          id: `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          memberId,
          fullName,
          mobile,
          email,
          profilePhotoUrl: "",
          familyInfo: "",
          role: ROLES.SUPER_ADMIN,
          permissions: [...ALL_ADMIN_PERMISSIONS],
          status: ACCOUNT_STATUSES.APPROVED,
          verificationStatus: VERIFICATION_STATUSES.VERIFIED,
          mustSetPassword: false,
          passwordHash: hashPasswordWithScrypt(password),
          passwordUpdatedAt: nowIso,
          adminNotes: "Initial Super Admin setup.",
          createdAt: nowIso,
          createdBy: "bootstrap",
          updatedAt: nowIso,
          lastLoginAt: null,
          lastLoginDevice: "",
          isEnvManaged: false
        };
      }
      if (!existingShell) {
        db.users.push(user);
      }

      authStore.appendVerificationRecord(db, {
        user,
        previousStatus: "BOOTSTRAP",
        newStatus: ACCOUNT_STATUSES.APPROVED,
        previousVerification: "BOOTSTRAP",
        newVerification: VERIFICATION_STATUSES.VERIFIED,
        actor: user,
        reason: "One-time initial Super Admin provisioning"
      });
      authStore.appendAuditLog(db, {
        actor: user,
        action: "auth.setup_super_admin",
        targetType: "user",
        targetId: user.id,
        summary: `Initial Super Admin account ${user.memberId} provisioned`
      });

      const issued = issueSessionRecords(db, {
        user,
        req,
        rememberMe: Boolean(req.body?.rememberMe),
        suppliedDeviceToken: req.body?.deviceToken || ""
      });

      return { user, issued };
    });

    if (outcome.alreadyClaimed) {
      return res.status(403).json({
        success: false,
        message: "Super Admin account has already been set up. Please sign in."
      });
    }

    setRefreshCookie(req, res, outcome.issued.refreshToken, outcome.issued.refreshTtl);
    return res.status(201).json({
      success: true,
      token: outcome.issued.accessToken,
      accessToken: outcome.issued.accessToken,
      deviceToken: outcome.issued.deviceToken || undefined,
      user: toPublicUser(outcome.user),
      message: `Super Admin account created (${outcome.user.memberId}). Save your Member ID!`
    });
  } catch {
    return res.status(500).json({ success: false, message: "Could not complete Super Admin setup." });
  }
});

app.post("/api/auth/login", checkRateLimit, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const identifier = sanitizeText(req.body?.identifier || req.body?.memberId || req.body?.mobile || "", 120);
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const rememberMe = Boolean(req.body?.rememberMe);
  const suppliedDeviceToken = typeof req.body?.deviceToken === "string" ? req.body.deviceToken : "";

  const dbCheck = await authStore.readDb();
  const hasUsableSuperAdmin = dbCheck.users.some((u) => u.role === ROLES.SUPER_ADMIN && Boolean(u.passwordHash));
  const hasAnyUsers = dbCheck.users.some((u) => Boolean(u.passwordHash));
  if (!isEnvManaged() && !hasUsableSuperAdmin && !hasAnyUsers) {
    return res.status(409).json({
      success: false,
      needsSetup: true,
      message: "Initial Super Admin setup is required first."
    });
  }

  if (!identifier || !password) {
    return res.status(400).json({
      success: false,
      message: "Please enter your Member ID (or mobile number) and password."
    });
  }

  const identKey = `${getClientIp(req)}:${identifier.toUpperCase()}`;
  const identLimit = isRateLimited(identAttemptMap, identKey, IDENT_RATE_LIMIT_MAX_ATTEMPTS);
  if (identLimit.limited) {
    await authStore.mutate((db) => {
      const targetUser = authStore.findUserByIdentifier(db, identifier);
      recordFailedLogin(db, {
        identifier,
        user: targetUser,
        failureCategory: "rate_limited",
        req,
        rateLimited: true,
        suspicious: true
      });
    });
    return res.status(429).json({
      success: false,
      code: "RATE_LIMITED",
      message: "Too many failed attempts for this account. Please wait 15 minutes or contact the Pastor/Admin."
    });
  }

  const outcome = await authStore.mutate((db) => {
    const user = authStore.findUserByIdentifier(db, identifier);
    if (!user) {
      recordFailedLogin(db, {
        identifier,
        user: null,
        failureCategory: "unknown_account",
        req,
        suspicious: identLimit.count >= 5
      });
      return { ok: false, status: 401, code: "INVALID_CREDENTIALS", message: "Invalid Member ID/mobile or password." };
    }

    const pwValid = authStore.verifyUserPassword(user, password);
    if (!pwValid) {
      recordFailedLogin(db, {
        identifier,
        user,
        failureCategory: "invalid_password",
        req,
        suspicious: identLimit.count >= 5
      });
      return { ok: false, status: 401, code: "INVALID_CREDENTIALS", message: "Invalid Member ID/mobile or password." };
    }

    if (user.mustSetPassword) {
      recordFailedLogin(db, { identifier, user, failureCategory: "password_setup_required", req });
      return {
        ok: false,
        status: 403,
        code: "PASSWORD_SETUP_REQUIRED",
        message: "Please complete first-time password setup using the one-time setup code issued by the Pastor/Admin."
      };
    }

    if (user.isBlocked) {
      recordFailedLogin(db, { identifier, user, failureCategory: "account_blocked", req });
      return {
        ok: false,
        status: 403,
        code: "ACCOUNT_BLOCKED",
        accountStatus: ACCOUNT_STATUSES.SUSPENDED,
        message: user.blockedReason
          ? `Your account has been blocked by administration: ${user.blockedReason}`
          : "Your account has been blocked by Shalom Tabernacle administration."
      };
    }

    if (!isUserActiveApproved(user)) {
      recordFailedLogin(db, { identifier, user, failureCategory: `status_${user.status.toLowerCase()}`, req });
      return {
        ok: false,
        status: 403,
        code: `ACCOUNT_${user.status}`,
        accountStatus: user.status,
        message: statusDenialMessage(user.status)
      };
    }

    const issued = issueSessionRecords(db, { user, req, rememberMe, suppliedDeviceToken });
    if (issued?.deviceLimitReached) {
      recordFailedLogin(db, { identifier, user, failureCategory: "device_limit_reached", req, suspicious: true });
      return {
        ok: false,
        status: 403,
        code: "DEVICE_LIMIT_REACHED",
        message: `Maximum number of registered devices (${issued.limit}) reached for this family. Contact the Pastor/Admin to revoke an unused device.`
      };
    }
    return { ok: true, user, issued };
  });

  if (!outcome.ok) {
    return res.status(outcome.status).json({
      success: false,
      code: outcome.code,
      accountStatus: outcome.accountStatus || undefined,
      message: outcome.message
    });
  }

  clearRateLimitFor(identAttemptMap, identKey);
  const nativeClient = isNativeAndroidClient(req);
  if (!nativeClient) {
    setRefreshCookie(req, res, outcome.issued.refreshToken, outcome.issued.refreshTtl);
  }
  return res.json({
    success: true,
    token: outcome.issued.accessToken,
    accessToken: outcome.issued.accessToken,
    ...(nativeClient
      ? {
          refreshToken: outcome.issued.refreshToken,
          refreshExpiresInMs: outcome.issued.refreshTtl
        }
      : {}),
    deviceToken: outcome.issued.deviceToken || undefined,
    isNewDevice: outcome.issued.isNewDevice,
    user: toPublicUser(outcome.user)
  });
});

app.post("/api/auth/complete-setup", checkRateLimit, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const identifier = sanitizeText(req.body?.memberId || req.body?.identifier || "", 120);
  const setupCode = sanitizeText(req.body?.setupCode || req.body?.token || "", 120).toUpperCase();
  const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";

  if (!identifier || !setupCode) {
    return res.status(400).json({ success: false, message: "Member ID and setup code are required." });
  }
  const pwErr = validatePasswordStrength(newPassword);
  if (pwErr) {
    return res.status(400).json({ success: false, message: pwErr });
  }

  const outcome = await authStore.mutate((db) => {
    const user = authStore.findUserByIdentifier(db, identifier);
    if (!user) {
      return { ok: false, status: 400, message: "Invalid or expired setup code." };
    }
    const tokenHash = hashOpaqueToken(setupCode);
    const rec = db.setup_tokens.find((t) => t.userId === user.id && t.tokenHash === tokenHash);
    if (!rec || rec.usedAt || Date.now() > rec.expiresAt) {
      recordFailedLogin(db, { identifier, user, failureCategory: "invalid_setup_code", req });
      return { ok: false, status: 400, message: "Invalid or expired setup code." };
    }

    const nowIso = new Date().toISOString();
    rec.usedAt = nowIso;
    // Invalidate all other unused setup tokens for this user
    for (const t of db.setup_tokens) {
      if (t.userId === user.id && !t.usedAt) t.usedAt = nowIso;
    }

    user.passwordHash = hashPasswordWithScrypt(newPassword);
    user.passwordUpdatedAt = nowIso;
    user.mustSetPassword = false;
    user.updatedAt = nowIso;
    if (user.status === ACCOUNT_STATUSES.INACTIVE) {
      user.status = ACCOUNT_STATUSES.PENDING;
    }

    authStore.appendAuditLog(db, {
      actor: user,
      action: "auth.first_time_password_set",
      targetType: "user",
      targetId: user.id,
      summary: `Permanent password established for ${user.memberId}`
    });

    logAuthEvent("auth.setup.completed", {
      memberId: user.memberId,
      role: user.role,
      mobile: user.mobile || "",
      passwordStatus: getPasswordStatus(user),
      passwordUpdatedAt: user.passwordUpdatedAt,
      status: user.status,
      ip: getClientIp(req)
    });

    if (!isUserActiveApproved(user)) {
      authStore.appendNotification(db, {
        recipientRole: "admin",
        type: "member_setup_complete",
        title: `Password set: ${user.memberId}`,
        message: `${user.fullName} (${user.memberId}) completed password setup and is awaiting verification/approval.`
      });
      return {
        ok: true,
        canSignIn: false,
        status: user.status,
        message:
          user.status === ACCOUNT_STATUSES.PENDING
            ? "Password saved! Your account is awaiting verification and approval from the Pastor/Admin."
            : statusDenialMessage(user.status)
      };
    }

    const issued = issueSessionRecords(db, {
      user,
      req,
      rememberMe: false,
      suppliedDeviceToken: req.body?.deviceToken || "",
      authMethod: "setup_code"
    });
    return { ok: true, canSignIn: true, user, issued };
  });

  if (!outcome.ok) {
    return res.status(outcome.status).json({ success: false, message: outcome.message });
  }
  if (!outcome.canSignIn) {
    return res.json({
      success: true,
      canSignIn: false,
      accountStatus: outcome.status,
      message: outcome.message
    });
  }
  setRefreshCookie(req, res, outcome.issued.refreshToken, outcome.issued.refreshTtl);
  return res.json({
    success: true,
    canSignIn: true,
    token: outcome.issued.accessToken,
    accessToken: outcome.issued.accessToken,
    deviceToken: outcome.issued.deviceToken || undefined,
    user: toPublicUser(outcome.user),
    message: "Password created and signed in!"
  });
});

app.post("/api/auth/forgot-password", checkForgotRateLimit, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const identifier = sanitizeText(req.body?.identifier || "", 120);
  if (!identifier) {
    return res.status(400).json({ success: false, message: "Please enter your Member ID or registered mobile number." });
  }

  await authStore.mutate((db) => {
    const user = authStore.findUserByIdentifier(db, identifier);
    if (user && user.role !== ROLES.SUPER_ADMIN) {
      authStore.appendNotification(db, {
        recipientRole: "admin",
        type: "password_reset_request",
        title: `Password reset requested: ${user.memberId}`,
        message: `${user.fullName} (${user.memberId}) requested an admin-assisted password reset.`
      });
      authStore.appendSecurityEvent(db, {
        type: "password_reset_requested",
        severity: "info",
        userId: user.id,
        memberId: user.memberId,
        message: `Admin-assisted password reset requested for ${user.memberId}.`,
        meta: { ip: getClientIp(req) }
      });
    }
  });

  // Never disclose whether the account exists
  return res.json({
    success: true,
    otpProviderConfigured: false,
    message:
      "If a matching Shalom Tabernacle account exists, the Pastor/Admin has been notified. Please contact church administration to receive a single-use reset code (SMS OTP is not yet enabled)."
  });
});

app.post("/api/auth/reset-password", checkRateLimit, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const identifier = sanitizeText(req.body?.memberId || req.body?.identifier || "", 120);
  const resetCode = sanitizeText(req.body?.resetCode || req.body?.token || "", 120).toUpperCase();
  const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";

  if (!identifier || !resetCode) {
    return res.status(400).json({ success: false, message: "Member ID and reset code are required." });
  }
  const pwErr = validatePasswordStrength(newPassword);
  if (pwErr) {
    return res.status(400).json({ success: false, message: pwErr });
  }

  const outcome = await authStore.mutate((db) => {
    const user = authStore.findUserByIdentifier(db, identifier);
    if (!user) {
      return { ok: false, status: 400, message: "Invalid or expired reset code." };
    }
    const tokenHash = hashOpaqueToken(resetCode);
    const rec = db.password_reset_tokens.find((t) => t.userId === user.id && t.tokenHash === tokenHash);
    if (!rec || rec.usedAt || Date.now() > rec.expiresAt) {
      recordFailedLogin(db, { identifier, user, failureCategory: "invalid_reset_code", req, suspicious: true });
      return { ok: false, status: 400, message: "Invalid or expired reset code." };
    }

    const nowIso = new Date().toISOString();
    rec.usedAt = nowIso;
    for (const t of db.password_reset_tokens) {
      if (t.userId === user.id && !t.usedAt) t.usedAt = nowIso;
    }

    user.passwordHash = hashPasswordWithScrypt(newPassword);
    user.passwordUpdatedAt = nowIso;
    user.mustSetPassword = false;
    user.updatedAt = nowIso;

    const revokedCount = authStore.revokeSessionsForUser(db, user.id, "password_reset", user.memberId);
    authStore.appendSecurityEvent(db, {
      type: "password_reset_completed",
      severity: "info",
      userId: user.id,
      memberId: user.memberId,
      message: `Password reset completed for ${user.memberId}; ${revokedCount} active session(s) invalidated.`
    });
    authStore.appendAuditLog(db, {
      actor: user,
      action: "auth.password_reset_completed",
      targetType: "user",
      targetId: user.id,
      summary: `Password reset completed for ${user.memberId}`
    });
    authStore.appendNotification(db, {
      recipientUserId: user.id,
      type: "password_changed",
      title: "Password updated",
      message: "Your Shalom Tabernacle password was reset and previous sessions were signed out."
    });

    logAuthEvent("auth.password.reset_completed", {
      memberId: user.memberId,
      role: user.role,
      mobile: user.mobile || "",
      passwordStatus: getPasswordStatus(user),
      passwordUpdatedAt: user.passwordUpdatedAt,
      revokedSessions: revokedCount,
      ip: getClientIp(req)
    });

    return { ok: true };
  });

  if (!outcome.ok) {
    return res.status(outcome.status).json({ success: false, message: outcome.message });
  }
  clearRefreshCookie(req, res);
  return res.json({
    success: true,
    message: "Your password has been updated. All previous sessions were signed out. Please sign in now."
  });
});

app.post("/api/auth/refresh", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!verifyCookieCsrf(req)) {
    return res.status(403).json({ success: false, message: "Invalid request origin." });
  }
  const nativeClient = isNativeAndroidClient(req);
  const cookies = parseCookies(req.headers.cookie);
  const bodyRefresh = typeof req.body?.refreshToken === "string" ? req.body.refreshToken.trim() : "";
  const rawRefresh = nativeClient && bodyRefresh ? bodyRefresh : cookies[REFRESH_COOKIE_NAME] || bodyRefresh;
  if (!rawRefresh || rawRefresh.length < 24) {
    return res.status(401).json({ success: false, code: "NO_SESSION", message: "No active session." });
  }

  // Detect rotated refresh-token reuse (possible token theft)
  if (typeof authStore.detectReusedRefreshToken === "function") {
    const reuse = await authStore.detectReusedRefreshToken(rawRefresh).catch(() => ({ reused: false }));
    if (reuse.reused && reuse.userId) {
      await authStore.mutate((db) => {
        authStore.revokeSessionsForUser(db, reuse.userId, "refresh_token_reuse_detected", "SECURITY");
        authStore.appendSecurityEvent(db, {
          type: "refresh_token_reuse",
          severity: "high",
          userId: reuse.userId,
          message: `Reused rotated refresh token detected for session ${reuse.sessionId}; all user sessions revoked.`
        });
      });
      clearRefreshCookie(req, res);
      return res.status(401).json({
        success: false,
        code: "SESSION_REVOKED",
        message: "Security alert: session was revoked. Please sign in again."
      });
    }
  }

  const presentedHash = hashOpaqueToken(rawRefresh);
  const outcome = await authStore.mutate((db) => {
    const session = db.user_sessions.find((s) => s.refreshTokenHash === presentedHash);
    if (!session || session.revokedAt || Date.now() > session.expiresAt) {
      return { ok: false, status: 401, code: "SESSION_EXPIRED", message: "Session expired. Please sign in again." };
    }
    if (session.deviceId) {
      const dev = db.registered_devices.find((d) => d.id === session.deviceId);
      if (dev && dev.revokedAt) {
        return {
          ok: false,
          status: 401,
          code: "DEVICE_REVOKED",
          message: "This device has been revoked by administration."
        };
      }
    }
    const user = db.users.find((u) => u.id === session.userId);
    if (!user || user.isBlocked || !isUserActiveApproved(user) || user.mustSetPassword) {
      authStore.revokeSessionsForUser(db, session.userId, user?.isBlocked ? "account_blocked" : "account_not_active");
      return {
        ok: false,
        status: 403,
        code: user?.isBlocked ? "ACCOUNT_BLOCKED" : user ? `ACCOUNT_${user.status}` : "ACCOUNT_NOT_FOUND",
        accountStatus: user?.isBlocked ? ACCOUNT_STATUSES.SUSPENDED : user?.status,
        message: user?.isBlocked
          ? (user.blockedReason
              ? `Your account has been blocked by administration: ${user.blockedReason}`
              : "Your account has been blocked by Shalom Tabernacle administration.")
          : user
          ? statusDenialMessage(user.status)
          : "Account no longer exists."
      };
    }

    // Rotate refresh token on every refresh & track prior hash for reuse detection
    const nextRefresh = generateOpaqueToken(32);
    const remainingMs = Math.max(60 * 1000, session.expiresAt - Date.now());
    if (!Array.isArray(session.usedRefreshTokenHashes)) {
      session.usedRefreshTokenHashes = [];
    }
    if (session.refreshTokenHash) {
      session.usedRefreshTokenHashes.unshift(session.refreshTokenHash);
      if (session.usedRefreshTokenHashes.length > 20) {
        session.usedRefreshTokenHashes.length = 20;
      }
    }
    session.refreshTokenHash = hashOpaqueToken(nextRefresh);
    session.accessJti = crypto.randomUUID();
    session.lastActivityAt = new Date().toISOString();
    const refreshedVer = getSafeAppVersion(req);
    const refreshedCode = getSafeAppVersionCode(req);
    if (refreshedVer) session.appVersion = refreshedVer;
    if (refreshedCode) session.appVersionCode = refreshedCode;
    if (nativeClient) session.clientPlatform = "android";

    const accessToken = signAccessToken({
      user,
      sessionId: session.sessionId,
      accessJti: session.accessJti
    });

    return { ok: true, user, accessToken, refreshToken: nextRefresh, maxAgeMs: remainingMs };
  });

  if (!outcome.ok) {
    clearRefreshCookie(req, res);
    return res.status(outcome.status).json({
      success: false,
      code: outcome.code,
      accountStatus: outcome.accountStatus || undefined,
      message: outcome.message
    });
  }

  if (!nativeClient) {
    setRefreshCookie(req, res, outcome.refreshToken, outcome.maxAgeMs);
  }
  return res.json({
    success: true,
    token: outcome.accessToken,
    accessToken: outcome.accessToken,
    ...(nativeClient
      ? {
          refreshToken: outcome.refreshToken,
          refreshExpiresInMs: outcome.maxAgeMs
        }
      : {}),
    user: toPublicUser(outcome.user)
  });
});

app.post("/api/auth/logout", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const payload = decodeAndVerifyAccessToken(req.headers.authorization);
  const cookies = parseCookies(req.headers.cookie);
  const bodyRefresh = typeof req.body?.refreshToken === "string" ? req.body.refreshToken.trim() : "";
  const rawRefresh = cookies[REFRESH_COOKIE_NAME] || bodyRefresh;
  const refreshHash = rawRefresh ? hashOpaqueToken(rawRefresh) : "";

  if (!payload && refreshHash && !verifyCookieCsrf(req)) {
    return res.status(403).json({ success: false, message: "Invalid request origin." });
  }

  await authStore.mutate((db) => {
    const nowIso = new Date().toISOString();
    let endedCount = 0;
    let lastMemberId = "";
    for (const s of db.user_sessions) {
      if ((payload && s.sessionId === payload.sid) || (refreshHash && s.refreshTokenHash === refreshHash)) {
        if (!s.revokedAt) {
          s.revokedAt = nowIso;
          s.revokedReason = "user_logout";
          s.revokedBy = s.memberId || "USER";
          endedCount += 1;
          lastMemberId = s.memberId || "";
        }
      }
    }
    if (endedCount > 0) {
      logAuthEvent("auth.logout", { memberId: lastMemberId, endedSessions: endedCount, ip: getClientIp(req) });
    }
  });

  clearRefreshCookie(req, res);
  return res.json({ success: true });
});

app.post("/api/auth/logout-all", requireAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const revokedCount = await authStore.mutate((db) => {
    const count = authStore.revokeSessionsForUser(
      db,
      req.auth.user.id,
      "user_logout_all_devices",
      req.auth.user.memberId
    );
    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: "auth.logout_all",
      targetType: "user",
      targetId: req.auth.user.id,
      summary: `${req.auth.user.memberId} signed out from all devices (${count} session(s) revoked).`
    });
    logAuthEvent("auth.logout_all", {
      memberId: req.auth.user.memberId,
      revokedSessions: count,
      ip: getClientIp(req)
    });
    return count;
  });

  clearRefreshCookie(req, res);
  return res.json({
    success: true,
    revokedSessions: revokedCount,
    message: `Signed out from all devices (${revokedCount} active session(s) ended).`
  });
});

/* ==========================================
   PROTECTED MEMBER SELF-SERVICE ROUTES
========================================== */

app.get("/api/me", requireAuth, async (req, res) => {
  const db = await authStore.readDb();
  const userId = req.auth.user.id;
  const unreadNotifications = db.notifications.filter(
    (n) =>
      !n.readAt &&
      (n.recipientUserId === userId ||
        (n.recipientRole === "admin" &&
          (req.auth.user.role === ROLES.SUPER_ADMIN || req.auth.user.role === ROLES.CHURCH_ADMIN)))
  ).length;
  return res.json({
    success: true,
    user: toPublicUser(req.auth.user),
    unreadNotifications
  });
});

app.put("/api/me", requireAuth, async (req, res) => {
  // Strictly permit ONLY safe profile fields (never role, status, permissions, memberId, verificationStatus)
  const fullName = sanitizeText(req.body?.fullName, 120);
  const emailRaw = req.body?.email !== undefined ? String(req.body.email || "") : undefined;
  const familyInfo = req.body?.familyInfo !== undefined ? sanitizeText(req.body.familyInfo, 300) : undefined;
  const photoRaw = req.body?.profilePhotoUrl !== undefined ? String(req.body.profilePhotoUrl || "") : undefined;

  let emailParsed;
  if (emailRaw !== undefined) {
    if (emailRaw.trim() === "") emailParsed = "";
    else {
      emailParsed = normalizeEmail(emailRaw);
      if (!emailParsed) return res.status(400).json({ success: false, message: "Please enter a valid email address." });
    }
  }

  let photoParsed;
  if (photoRaw !== undefined) {
    photoParsed = safeHttpsPhotoUrl(photoRaw);
    if (photoParsed === null) {
      return res.status(400).json({ success: false, message: "Profile photo URL must be a valid https:// link." });
    }
  }

  const updated = await authStore.mutate((db) => {
    const user = db.users.find((u) => u.id === req.auth.user.id);
    if (!user) return null;
    if (fullName) user.fullName = fullName;
    if (emailParsed !== undefined) user.email = emailParsed;
    if (familyInfo !== undefined) user.familyInfo = familyInfo;
    if (photoParsed !== undefined) user.profilePhotoUrl = photoParsed;
    user.updatedAt = new Date().toISOString();
    return toPublicUser(user);
  });

  if (!updated) return res.status(404).json({ success: false, message: "Account not found." });
  return res.json({ success: true, user: updated, message: "Profile updated." });
});

app.post("/api/me/change-password", requireAuth, async (req, res) => {
  const userRecord = req.auth.user;
  if (authStore.isEnvPasswordActiveForUser(userRecord)) {
    return res.status(403).json({
      success: false,
      message: "This Super Admin password is managed via ADMIN_PASSWORD environment secret."
    });
  }

  const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
  const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";

  if (!authStore.verifyUserPassword(userRecord, currentPassword)) {
    return res.status(401).json({ success: false, message: "Current password is incorrect." });
  }
  const pwErr = validatePasswordStrength(newPassword);
  if (pwErr) {
    return res.status(400).json({ success: false, message: pwErr });
  }

  const result = await authStore.mutate((db) => {
    const user = db.users.find((u) => u.id === userRecord.id);
    if (!user) return null;
    const nowIso = new Date().toISOString();
    user.passwordHash = hashPasswordWithScrypt(newPassword);
    user.passwordUpdatedAt = nowIso;
    user.updatedAt = nowIso;

    // Revoke all OTHER sessions, keep current session rotated
    authStore.revokeSessionsForUser(db, user.id, "password_changed", user.memberId, req.auth.session.sessionId);
    const currentSession = db.user_sessions.find((s) => s.sessionId === req.auth.session.sessionId);
    let nextRefresh = null;
    let remainingMs = REFRESH_TTL_DEFAULT_MS;
    if (currentSession) {
      nextRefresh = generateOpaqueToken(32);
      currentSession.refreshTokenHash = hashOpaqueToken(nextRefresh);
      currentSession.accessJti = crypto.randomUUID();
      remainingMs = Math.max(60 * 1000, currentSession.expiresAt - Date.now());
    }
    const nextAccess = signAccessToken({
      user,
      sessionId: req.auth.session.sessionId,
      accessJti: currentSession?.accessJti || crypto.randomUUID()
    });
    authStore.appendAuditLog(db, {
      actor: user,
      action: "auth.change_password",
      targetType: "user",
      targetId: user.id,
      summary: `${user.memberId} changed their password`
    });
    logAuthEvent("auth.password.changed", {
      memberId: user.memberId,
      role: user.role,
      mobile: user.mobile || "",
      passwordStatus: getPasswordStatus(user),
      passwordUpdatedAt: user.passwordUpdatedAt,
      ip: getClientIp(req)
    });
    return { nextAccess, nextRefresh, remainingMs };
  });

  if (!result) return res.status(404).json({ success: false, message: "Account not found." });
  if (result.nextRefresh) setRefreshCookie(req, res, result.nextRefresh, result.remainingMs);
  return res.json({
    success: true,
    token: result.nextAccess,
    accessToken: result.nextAccess,
    message: "Password updated and other devices signed out."
  });
});

app.get("/api/me/sessions", requireAuth, async (req, res) => {
  const db = await authStore.readDb();
  const now = Date.now();
  const sessions = db.user_sessions
    .filter((s) => s.userId === req.auth.user.id && !s.revokedAt && s.expiresAt > now)
    .map((s) => ({
      sessionId: s.sessionId,
      deviceLabel: s.deviceLabel,
      deviceType: s.deviceType,
      os: s.os,
      appVersion: s.appVersion,
      approxLocation: s.approxLocation,
      createdAt: s.createdAt,
      lastActivityAt: s.lastActivityAt,
      current: s.sessionId === req.auth.session.sessionId
    }));
  return res.json({ success: true, sessions });
});

app.delete("/api/me/sessions/:sessionId", requireAuth, async (req, res) => {
  const sessionId = sanitizeText(req.params.sessionId, 80);
  const ok = await authStore.mutate((db) => {
    const target = db.user_sessions.find(
      (s) => s.sessionId === sessionId && s.userId === req.auth.user.id && !s.revokedAt
    );
    if (!target) return false;
    target.revokedAt = new Date().toISOString();
    target.revokedReason = "member_terminated";
    target.revokedBy = req.auth.user.memberId;
    return true;
  });
  if (!ok) return res.status(404).json({ success: false, message: "Session not found." });
  return res.json({ success: true, message: "Session ended." });
});

app.get("/api/me/notifications", requireAuth, async (req, res) => {
  const db = await authStore.readDb();
  const items = db.notifications
    .filter((n) => n.recipientUserId === req.auth.user.id)
    .slice(0, 50);
  return res.json({ success: true, notifications: items });
});

app.post("/api/me/notifications/read", requireAuth, async (req, res) => {
  const nowIso = new Date().toISOString();
  await authStore.mutate((db) => {
    for (const n of db.notifications) {
      if (n.recipientUserId === req.auth.user.id && !n.readAt) {
        n.readAt = nowIso;
      }
    }
  });
  return res.json({ success: true });
});

/* ==========================================
   PROTECTED LIBRARY & LIVE ROUTES
========================================== */

app.get("/api/library", requireAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const forceRefresh = req.query.refresh === "1";
    const library = await getMergedLibrary({ includeHidden: false, forceRefresh });
    res.json({
      success: true,
      videos: library.videos.map(({ _source, ...rest }) => rest)
    });
  } catch {
    res.status(500).json({ success: false, message: "Unable to load library." });
  }
});

app.get("/api/live-status", requireAuth, async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const settings = await getLiveSettings();
    res.json({
      success: true,
      settings,
      serverTime: Date.now()
    });
  } catch {
    res.status(500).json({ success: false, message: "Unable to retrieve live stream status." });
  }
});

app.post("/api/admin/live-status", requirePermission("live.manage"), async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const raw = req.body || {};
  const current = await getLiveSettings();

  const mode = raw.mode === "live" || raw.mode === "off" ? raw.mode : "auto";
  const rawUrl = typeof raw.liveUrl === "string" ? raw.liveUrl.trim() : "";
  const liveUrl = rawUrl ? safeHttpsYouTubeUrl(rawUrl) || "" : "";
  if (rawUrl && !liveUrl) {
    return res.status(400).json({
      success: false,
      message: "Live URL must be a valid https:// YouTube link (youtube.com or youtu.be)."
    });
  }
  const liveTitle =
    sanitizeShortText(raw.liveTitle || current.liveTitle, 200) ||
    "Sunday Morning Worship & Ministry Service";
  const preacher =
    sanitizeShortText(raw.preacher || current.preacher, 100) || "Pas. Joel. P";
  const location =
    sanitizeShortText(raw.location || current.location, 100) || "Visakhapatnam";

  const updated = {
    mode,
    liveUrl,
    liveTitle,
    preacher,
    location,
    services: Array.isArray(raw.services) ? sanitizeStoredServices(raw.services) : current.services,
    updatedAt: new Date().toISOString()
  };

  await writeJsonFileAtomic(LIVE_SETTINGS_PATH, updated);
  res.json({
    success: true,
    settings: updated,
    message: mode === "live" ? "Live broadcast enabled!" : "Live service settings saved."
  });
});

app.post("/api/admin/services", requirePermission("live.manage"), async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const current = await getLiveSettings();
  if (current.services.length >= 24) {
    return res.status(400).json({
      success: false,
      message: "Maximum of 24 custom services reached. Please edit or remove one first."
    });
  }
  const checked = validateServicePayload(req.body);
  if (checked.error) {
    return res.status(400).json({ success: false, message: checked.error });
  }
  const updated = {
    ...current,
    services: [...current.services, checked.data],
    updatedAt: new Date().toISOString()
  };
  await writeJsonFileAtomic(LIVE_SETTINGS_PATH, updated);
  res.status(201).json({
    success: true,
    service: checked.data,
    services: updated.services,
    settings: updated,
    message: "Service added to Home tab."
  });
});

app.put("/api/admin/services/:id", requirePermission("live.manage"), async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const id = req.params.id;
  if (!isSafeRecordId(id)) {
    return res.status(400).json({ success: false, message: "Invalid service ID." });
  }
  const current = await getLiveSettings();
  const idx = current.services.findIndex((s) => s.id === id);
  if (idx === -1) {
    return res.status(404).json({ success: false, message: "Service not found." });
  }
  const existing = current.services[idx];
  const mergedInput = {
    ...existing,
    ...(req.body && typeof req.body === "object" ? req.body : {})
  };
  const checked = validateServicePayload(mergedInput, id);
  if (checked.error) {
    return res.status(400).json({ success: false, message: checked.error });
  }
  const nextServices = [...current.services];
  nextServices[idx] = checked.data;
  const updated = {
    ...current,
    services: nextServices,
    updatedAt: new Date().toISOString()
  };
  await writeJsonFileAtomic(LIVE_SETTINGS_PATH, updated);
  res.json({
    success: true,
    service: checked.data,
    services: updated.services,
    settings: updated,
    message: "Service updated."
  });
});

app.delete("/api/admin/services/:id", requirePermission("live.manage"), async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const id = req.params.id;
  if (!isSafeRecordId(id)) {
    return res.status(400).json({ success: false, message: "Invalid service ID." });
  }
  const current = await getLiveSettings();
  const exists = current.services.some((s) => s.id === id);
  if (!exists) {
    return res.status(404).json({ success: false, message: "Service not found." });
  }
  const updated = {
    ...current,
    services: current.services.filter((s) => s.id !== id),
    updatedAt: new Date().toISOString()
  };
  await writeJsonFileAtomic(LIVE_SETTINGS_PATH, updated);
  res.json({
    success: true,
    id,
    services: updated.services,
    settings: updated,
    message: "Service removed."
  });
});

app.post("/api/admin/services/reset", requirePermission("live.manage"), async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const current = await getLiveSettings();
  const updated = {
    ...current,
    services: buildDefaultServices(),
    updatedAt: new Date().toISOString()
  };
  await writeJsonFileAtomic(LIVE_SETTINGS_PATH, updated);
  res.json({
    success: true,
    services: updated.services,
    settings: updated,
    message: "Default church services restored."
  });
});

app.get("/api/admin/status", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const db = await authStore.readDb();
  const envManaged = isEnvManaged();
  const hasSuperAdmin = db.users.some((u) => u.role === ROLES.SUPER_ADMIN);
  const needsSetup = !envManaged && !hasSuperAdmin;
  const resolved = await resolveActiveSession(req);
  const isAdminSession =
    Boolean(resolved && !resolved.error) &&
    (resolved.user.role === ROLES.SUPER_ADMIN || resolved.user.role === ROLES.CHURCH_ADMIN);

  res.json({
    success: true,
    configured: !needsSetup,
    needsSetup,
    envManaged,
    authenticated: isAdminSession,
    user: isAdminSession ? toPublicUser(resolved.user) : null
  });
});

app.post("/api/admin/setup", checkRateLimit, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (isEnvManaged()) {
    return res.status(403).json({
      success: false,
      message: "Admin password is already configured via environment secrets."
    });
  }
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const pwErr = validatePasswordStrength(password);
  if (pwErr) {
    return res.status(400).json({ success: false, message: pwErr });
  }
  const outcome = await authStore.mutate((db) => {
    if (db.users.some((u) => u.role === ROLES.SUPER_ADMIN)) {
      return { alreadyClaimed: true };
    }
    const nowIso = new Date().toISOString();
    const memberId = authStore.allocateNextMemberId(db);
    const user = {
      id: `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      memberId,
      fullName: sanitizeText(req.body?.fullName || "Pastor / Super Admin", 120) || "Pastor / Super Admin",
      mobile: normalizeMobile(req.body?.mobile || ""),
      email: normalizeEmail(req.body?.email || ""),
      profilePhotoUrl: "",
      familyInfo: "",
      role: ROLES.SUPER_ADMIN,
      permissions: [...ALL_ADMIN_PERMISSIONS],
      status: ACCOUNT_STATUSES.APPROVED,
      verificationStatus: VERIFICATION_STATUSES.VERIFIED,
      mustSetPassword: false,
      passwordHash: hashPasswordWithScrypt(password),
      passwordUpdatedAt: nowIso,
      adminNotes: "Initial Super Admin setup.",
      createdAt: nowIso,
      createdBy: "bootstrap",
      updatedAt: nowIso,
      lastLoginAt: null,
      lastLoginDevice: "",
      isEnvManaged: false
    };
    db.users.push(user);
    const issued = issueSessionRecords(db, { user, req, rememberMe: false });
    return { user, issued };
  });
  if (outcome.alreadyClaimed) {
    return res.status(403).json({
      success: false,
      message: "Admin password has already been claimed. Please sign in."
    });
  }
  setRefreshCookie(req, res, outcome.issued.refreshToken, outcome.issued.refreshTtl);
  return res.status(201).json({
    success: true,
    token: outcome.issued.accessToken,
    user: toPublicUser(outcome.user),
    message: `Pastor Admin account created (${outcome.user.memberId}).`
  });
});

app.post("/api/admin/login", checkRateLimit, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const identifier = sanitizeText(req.body?.identifier || req.body?.memberId || req.body?.mobile || "", 120);
  const password = typeof req.body?.password === "string" ? req.body.password : "";

  const dbCheck = await authStore.readDb();
  const hasSuperAdmin = dbCheck.users.some((u) => u.role === ROLES.SUPER_ADMIN);
  if (!isEnvManaged() && !hasSuperAdmin) {
    return res.status(409).json({
      success: false,
      needsSetup: true,
      message: "Please create the Pastor Admin password first."
    });
  }

  const outcome = await authStore.mutate((db) => {
    const user = identifier
      ? authStore.findUserByIdentifier(db, identifier)
      : db.users.find((u) => u.role === ROLES.SUPER_ADMIN);
    if (!user || (user.role !== ROLES.SUPER_ADMIN && user.role !== ROLES.CHURCH_ADMIN)) {
      recordFailedLogin(db, { identifier: identifier || "admin", user: user || null, failureCategory: "invalid_admin_login", req });
      return { ok: false, status: 401, message: "Invalid admin credentials." };
    }
    if (!authStore.verifyUserPassword(user, password)) {
      recordFailedLogin(db, { identifier: identifier || user.memberId, user, failureCategory: "invalid_password", req });
      return { ok: false, status: 401, message: "Incorrect password. Please try again." };
    }
    if (!isUserActiveApproved(user) || user.mustSetPassword) {
      return { ok: false, status: 403, message: statusDenialMessage(user.status) };
    }
    const issued = issueSessionRecords(db, { user, req, rememberMe: Boolean(req.body?.rememberMe) });
    return { ok: true, user, issued };
  });

  if (!outcome.ok) {
    return res.status(outcome.status).json({ success: false, message: outcome.message });
  }
  setRefreshCookie(req, res, outcome.issued.refreshToken, outcome.issued.refreshTtl);
  return res.json({
    success: true,
    token: outcome.issued.accessToken,
    user: toPublicUser(outcome.user)
  });
});

app.post("/api/admin/logout", requireAdminAuth, async (req, res) => {
  await authStore.mutate((db) => {
    const target = db.user_sessions.find((s) => s.sessionId === req.auth.session.sessionId);
    if (target && !target.revokedAt) {
      target.revokedAt = new Date().toISOString();
      target.revokedReason = "admin_logout";
      target.revokedBy = req.auth.user.memberId;
    }
  });
  clearRefreshCookie(req, res);
  res.json({ success: true });
});

app.post("/api/admin/change-password", requireAdminAuth, async (req, res) => {
  const userRecord = req.auth.user;
  if (authStore.isEnvPasswordActiveForUser(userRecord)) {
    return res.status(403).json({
      success: false,
      message: "Admin password is managed via ADMIN_PASSWORD environment secret."
    });
  }
  const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
  const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
  if (!authStore.verifyUserPassword(userRecord, currentPassword)) {
    return res.status(401).json({ success: false, message: "Current password is incorrect." });
  }
  const pwErr = validatePasswordStrength(newPassword);
  if (pwErr) {
    return res.status(400).json({ success: false, message: pwErr });
  }

  const rotated = await authStore.mutate((db) => {
    const user = db.users.find((u) => u.id === userRecord.id);
    if (!user) return null;
    user.passwordHash = hashPasswordWithScrypt(newPassword);
    user.passwordUpdatedAt = new Date().toISOString();
    user.updatedAt = user.passwordUpdatedAt;
    authStore.revokeSessionsForUser(db, user.id, "password_changed", user.memberId, req.auth.session.sessionId);
    const cur = db.user_sessions.find((s) => s.sessionId === req.auth.session.sessionId);
    if (cur) {
      cur.accessJti = crypto.randomUUID();
      cur.refreshTokenHash = hashOpaqueToken(generateOpaqueToken(32));
    }
    const token = signAccessToken({
      user,
      sessionId: req.auth.session.sessionId,
      accessJti: cur?.accessJti || crypto.randomUUID()
    });
    return token;
  });

  return res.json({
    success: true,
    token: rotated,
    message: "Password updated successfully."
  });
});

/* ==========================================
   MEMBER MANAGEMENT, VERIFICATION & SECURITY
========================================== */

app.get("/api/admin/overview", requireAdminAuth, async (req, res) => {
  const db = await authStore.readDb();
  const now = Date.now();
  const activeSessions = db.user_sessions.filter((s) => !s.revokedAt && s.expiresAt > now);
  const counts = {
    totalAccounts: db.users.length,
    approvedMembers: db.users.filter((u) => u.status === ACCOUNT_STATUSES.APPROVED).length,
    pendingMembers: db.users.filter((u) => u.status === ACCOUNT_STATUSES.PENDING).length,
    suspendedAccounts: db.users.filter((u) => u.status === ACCOUNT_STATUSES.SUSPENDED).length,
    rejectedAccounts: db.users.filter((u) => u.status === ACCOUNT_STATUSES.REJECTED).length,
    revokedAccounts: db.users.filter((u) => u.status === ACCOUNT_STATUSES.REVOKED).length,
    inactiveAccounts: db.users.filter((u) => u.status === ACCOUNT_STATUSES.INACTIVE).length,
    activeSessions: activeSessions.length,
    recentSuccessfulLogins: db.login_history.filter((l) => l.outcome === "success").slice(0, 10),
    recentFailedLogins: db.login_history.filter((l) => l.outcome === "failed").slice(0, 10),
    newDeviceEvents: db.security_events.filter((e) => e.type === "new_device_login").slice(0, 10),
    suspiciousEvents: db.security_events.filter((e) => e.severity === "high" || e.type === "suspicious_login").slice(0, 10),
    unreadAdminNotifications: db.notifications.filter((n) => n.recipientRole === "admin" && !n.readAt).length
  };
  return res.json({ success: true, overview: counts });
});

app.get("/api/admin/members", requireAdminAuth, async (req, res) => {
  const canList =
    req.auth.user.role === ROLES.SUPER_ADMIN ||
    userHasPermission(req.auth.user, "members.create") ||
    userHasPermission(req.auth.user, "members.edit") ||
    userHasPermission(req.auth.user, "members.verify") ||
    userHasPermission(req.auth.user, "members.approve") ||
    userHasPermission(req.auth.user, "members.suspend") ||
    userHasPermission(req.auth.user, "members.reset_password");
  if (!canList) {
    return res.status(403).json({ success: false, message: "Permission denied." });
  }

  const db = await authStore.readDb();
  const q = sanitizeText(String(req.query.q || ""), 100).toLowerCase();
  const statusFilter = sanitizeText(String(req.query.status || ""), 32).toUpperCase();
  const roleFilter = sanitizeText(String(req.query.role || ""), 32).toLowerCase();
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25));

  const now = Date.now();
  const activeCountByUser = new Map();
  for (const s of db.user_sessions) {
    if (!s.revokedAt && s.expiresAt > now) {
      activeCountByUser.set(s.userId, (activeCountByUser.get(s.userId) || 0) + 1);
    }
  }

  let list = db.users.map((u) => ({
    ...toAdminUser(u),
    passwordStatus: getPasswordStatus(u),
    activeSessionsCount: activeCountByUser.get(u.id) || 0
  }));
  if (q) {
    list = list.filter(
      (u) =>
        u.memberId.toLowerCase().includes(q) ||
        u.fullName.toLowerCase().includes(q) ||
        u.mobile.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.passwordStatus.toLowerCase().includes(q)
    );
  }
  if (statusFilter && Object.prototype.hasOwnProperty.call(ACCOUNT_STATUSES, statusFilter)) {
    list = list.filter((u) => u.status === statusFilter);
  }
  if (roleFilter && Object.values(ROLES).includes(roleFilter)) {
    list = list.filter((u) => u.role === roleFilter);
  }

  list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const total = list.length;
  const start = (page - 1) * pageSize;
  const items = list.slice(start, start + pageSize);

  return res.json({
    success: true,
    members: items,
    total,
    page,
    pageSize,
    allPermissions: [...ALL_ADMIN_PERMISSIONS]
  });
});

function generateStrongReadablePassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.randomBytes(12);
  let body = "";
  for (let i = 0; i < 10; i++) {
    body += chars[bytes[i] % chars.length];
  }
  const digit = "23456789"[bytes[10] % 8];
  return `ST-${body.slice(0, 5)}-${body.slice(5, 10)}${digit}!`;
}

function styleExcelHeader(sheet) {
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF6E1423" } };
  headerRow.alignment = { vertical: "middle", horizontal: "left" };
  headerRow.height = 24;
  sheet.views = [{ state: "frozen", ySplit: 1 }];
}

app.post(
  "/api/admin/members/import-excel/preview",
  requirePermission("members.create"),
  (req, res, next) => {
    if (String(req.headers["content-type"] || "").includes("multipart/form-data")) {
      return excelUpload.single("file")(req, res, (err) => {
        if (err) {
          return res.status(400).json({ success: false, message: err.message || "Invalid file upload." });
        }
        next();
      });
    }
    next();
  },
  async (req, res) => {
    try {
      let rawRows = [];
      let sourceLabel = "excel";

      if (req.file) {
        const ext = path.extname(String(req.file.originalname || "")).toLowerCase();
        if (ext !== ".xlsx" && ext !== ".xls") {
          return res.status(400).json({
            success: false,
            message: "Only Excel files (.xlsx or .xls) are supported."
          });
        }
        const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
        const firstSheetName = workbook.SheetNames?.[0];
        if (!firstSheetName) {
          return res.status(400).json({ success: false, message: "The Excel workbook contains no sheets." });
        }
        rawRows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheetName], { defval: "" });
        // Wipe buffer reference immediately so plaintext file contents are discarded from memory
        req.file.buffer = null;
        sourceLabel = sanitizeText(req.file.originalname || "excel", 80);
      } else if (Array.isArray(req.body?.rows)) {
        rawRows = req.body.rows;
        sourceLabel = sanitizeText(req.body?.source || "google_sheets", 80);
      } else {
        return res.status(400).json({
          success: false,
          message: "Upload an .xlsx / .xls file or provide rows from Google Sheets."
        });
      }

      if (!rawRows.length) {
        return res.status(400).json({ success: false, message: "No rows found in the spreadsheet." });
      }
      if (rawRows.length > 2000) {
        return res.status(400).json({ success: false, message: "Maximum 2,000 families per import batch." });
      }

      const db = await authStore.readDb();
      const preview = buildImportPreviewFromObjects(rawRows, db, sourceLabel);
      return res.json({ success: true, preview });
    } catch {
      return res.status(400).json({ success: false, message: "Unable to parse spreadsheet. Check file format and headers." });
    }
  }
);

app.post("/api/admin/members/import-excel/commit", requirePermission("members.create"), async (req, res) => {
  pruneImportPreviews();
  const previewId = sanitizeText(req.body?.previewId || "", 60);
  const overwriteExisting = Boolean(req.body?.overwriteExisting);
  const batch = importPreviewMap.get(previewId);
  if (!batch) {
    return res.status(404).json({
      success: false,
      message: "Import preview expired or not found. Please preview the spreadsheet again."
    });
  }
  // Consume preview immediately so it cannot be replayed
  importPreviewMap.delete(previewId);

  try {
    await authStore.createBackup("pre-excel-import").catch(() => {});
    const summary = await authStore.mutate((db) => {
      const nowIso = new Date().toISOString();
      let createdCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;

      for (const entry of batch.preparedEntries) {
        const existing = authStore.findUserByIdentifier(db, entry.memberId);
        if (existing) {
          if (existing.role === ROLES.SUPER_ADMIN || !overwriteExisting) {
            skippedCount += 1;
            continue;
          }
          existing.fullName = entry.familyName;
          if (entry.mobile) existing.mobile = entry.mobile;
          if (entry.email) existing.email = entry.email;
          if (entry.familyInfo) existing.familyInfo = entry.familyInfo;
          existing.passwordHash = entry.passwordHash;
          existing.passwordUpdatedAt = nowIso;
          existing.mustSetPassword = false;
          existing.updatedAt = nowIso;
          updatedCount += 1;
        } else {
          const newUser = {
            id: `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            memberId: entry.memberId,
            fullName: entry.familyName,
            mobile: entry.mobile || "",
            email: entry.email || "",
            profilePhotoUrl: "",
            familyInfo: entry.familyInfo || "",
            role: entry.role === ROLES.CHURCH_ADMIN ? ROLES.CHURCH_ADMIN : ROLES.MEMBER,
            permissions: entry.role === ROLES.CHURCH_ADMIN ? [...DEFAULT_CHURCH_ADMIN_PERMISSIONS] : [],
            status: ACCOUNT_STATUSES.APPROVED,
            verificationStatus: VERIFICATION_STATUSES.VERIFIED,
            isBlocked: false,
            blockedReason: "",
            blockedAt: null,
            blockedBy: "",
            mustSetPassword: false,
            passwordHash: entry.passwordHash,
            passwordUpdatedAt: nowIso,
            adminNotes: `Imported from ${batch.source}`,
            createdAt: nowIso,
            createdBy: req.auth.user.memberId,
            updatedAt: nowIso,
            lastLoginAt: null,
            lastLoginDevice: "",
            isEnvManaged: false
          };
          db.users.push(newUser);
          createdCount += 1;
        }
      }

      authStore.appendAuditLog(db, {
        actor: req.auth.user,
        action: "member.excel_import",
        targetType: "batch",
        targetId: previewId,
        summary: `Imported from ${batch.source}: ${createdCount} created, ${updatedCount} updated, ${skippedCount} skipped (overwrite=${overwriteExisting}).`
      });
      logAuthEvent("admin.members.import_committed", {
        actorMemberId: req.auth.user.memberId,
        source: batch.source,
        createdCount,
        updatedCount,
        skippedCount,
        overwriteExisting,
        ip: getClientIp(req)
      });
      return { createdCount, updatedCount, skippedCount };
    });

    return res.json({
      success: true,
      ...summary,
      message: `Import complete: ${summary.createdCount} created, ${summary.updatedCount} updated, ${summary.skippedCount} skipped.`
    });
  } catch {
    return res.status(500).json({ success: false, message: "Could not commit imported family accounts." });
  }
});

app.get("/api/admin/backups", requirePermission("super_admin"), async (_req, res) => {
  try {
    const backups = await authStore.listBackups();
    return res.json({ success: true, backups });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to list backups." });
  }
});

app.post("/api/admin/backups", requirePermission("super_admin"), async (req, res) => {
  try {
    const created = await authStore.createBackup("manual");
    logAuthEvent("admin.backup.created", { actorMemberId: req.auth.user.memberId, fileName: created?.fileName || "" });
    return res.status(201).json({ success: true, backup: created, message: "Backup snapshot created." });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to create backup." });
  }
});

app.post("/api/admin/backups/restore", requirePermission("super_admin"), async (req, res) => {
  const fileName = sanitizeText(req.body?.fileName || "", 120);
  if (!fileName) {
    return res.status(400).json({ success: false, message: "Backup file name is required." });
  }
  try {
    const result = await authStore.restoreBackup(fileName);
    logAuthEvent("admin.backup.restored", {
      actorMemberId: req.auth.user.memberId,
      restoredFrom: result.restoredFrom,
      safetyBackup: result.safetyBackup
    });
    return res.json({
      success: true,
      ...result,
      message: `Restored ${result.userCount} account(s) from ${result.restoredFrom}.`
    });
  } catch (err) {
    return res.status(400).json({ success: false, message: err?.message || "Restore failed." });
  }
});

app.get("/api/admin/backups/:name/download", requirePermission("super_admin"), async (req, res) => {
  try {
    const bundle = await authStore.verifyAndBuildBundle(req.params.name);
    const safeDownloadName = `${String(bundle.name || "backup").replace(/[^a-zA-Z0-9_.-]/g, "")}.json`;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${safeDownloadName}"`);
    res.setHeader("Cache-Control", "no-store");
    return res.send(JSON.stringify(bundle, null, 2));
  } catch (err) {
    return res.status(404).json({ success: false, message: err?.message || "Backup not found." });
  }
});

/* ---- Family Device Management & Policy ---- */

app.get("/api/admin/devices", requirePermission("sessions.manage"), async (_req, res) => {
  try {
    const db = await authStore.readDb();
    const userById = new Map(db.users.map((u) => [u.id, u]));
    const activeSessionsByDevice = new Map();
    for (const s of db.user_sessions) {
      if (!s.revokedAt && Date.now() <= s.expiresAt && s.deviceId) {
        activeSessionsByDevice.set(s.deviceId, (activeSessionsByDevice.get(s.deviceId) || 0) + 1);
      }
    }
    const devices = [...db.registered_devices]
      .sort((a, b) => String(b.lastSeenAt || "").localeCompare(String(a.lastSeenAt || "")))
      .map((d) => {
        const u = userById.get(d.userId);
        return {
          id: d.id,
          userId: d.userId,
          memberId: u?.memberId || d.memberId || "",
          familyName: u?.fullName || "",
          role: u?.role || "",
          deviceLabel: d.deviceLabel || "Device",
          deviceType: d.deviceType || "Unknown",
          os: d.os || "Unknown OS",
          firstSeenAt: d.firstSeenAt || null,
          lastSeenAt: d.lastSeenAt || null,
          revokedAt: d.revokedAt || null,
          revokedBy: d.revokedBy || "",
          revokedReason: d.revokedReason || "",
          activeSessions: activeSessionsByDevice.get(d.id) || 0
        };
      });
    return res.json({
      success: true,
      maxDevicesPerFamily: serverConfig.get().maxDevicesPerFamily,
      devices
    });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to load registered devices." });
  }
});

app.post("/api/admin/devices/:deviceId/revoke", requirePermission("sessions.manage"), async (req, res) => {
  const deviceId = sanitizeText(req.params.deviceId || "", 60);
  if (!/^dev_[a-zA-Z0-9]+$/.test(deviceId)) {
    return res.status(400).json({ success: false, message: "Invalid device ID." });
  }
  const outcome = await authStore.mutate((db) => {
    const dev = db.registered_devices.find((d) => d.id === deviceId);
    if (!dev) return { found: false };
    const targetUser = db.users.find((u) => u.id === dev.userId);
    if (targetUser?.role === ROLES.SUPER_ADMIN && req.auth.user.role !== ROLES.SUPER_ADMIN) {
      return { forbidden: true };
    }
    const nowIso = new Date().toISOString();
    dev.revokedAt = nowIso;
    dev.revokedBy = req.auth.user.memberId;
    dev.revokedReason = sanitizeText(req.body?.reason || "Revoked by administrator", 200);
    const revokedSessions = authStore.revokeSessionsForDevice(db, deviceId, "device_revoked", req.auth.user.memberId);
    authStore.appendSecurityEvent(db, {
      type: "device_revoked",
      severity: "warning",
      userId: dev.userId,
      memberId: targetUser?.memberId || "",
      message: `Device ${dev.deviceLabel} revoked by ${req.auth.user.memberId}; ${revokedSessions} active session(s) ended.`
    });
    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: "device.revoke",
      targetType: "device",
      targetId: deviceId,
      summary: `Revoked device ${dev.deviceLabel} for ${targetUser?.memberId || dev.userId} (${revokedSessions} session(s) terminated).`
    });
    return { found: true, revokedSessions, memberId: targetUser?.memberId || "" };
  });
  if (!outcome.found) return res.status(404).json({ success: false, message: "Device not found." });
  if (outcome.forbidden) return res.status(403).json({ success: false, message: "Only Super Admin can revoke a Super Admin device." });
  return res.json({
    success: true,
    revokedSessions: outcome.revokedSessions,
    message: `Device revoked (${outcome.revokedSessions} session(s) ended immediately).`
  });
});

app.get("/api/admin/config/policy", requirePermission("super_admin"), (_req, res) => {
  return res.json({ success: true, policy: serverConfig.getPublicPolicy() });
});

app.post("/api/admin/config/device-limit", requirePermission("super_admin"), async (req, res) => {
  try {
    const nextLimit = Number(req.body?.maxDevicesPerFamily);
    const policy = await serverConfig.update({ maxDevicesPerFamily: nextLimit });
    await authStore.mutate((db) => {
      authStore.appendAuditLog(db, {
        actor: req.auth.user,
        action: "config.device_limit",
        targetType: "config",
        targetId: "maxDevicesPerFamily",
        summary: `Updated max registered devices per family to ${policy.maxDevicesPerFamily}.`
      });
    });
    return res.json({
      success: true,
      policy,
      message: `Maximum devices per family updated to ${policy.maxDevicesPerFamily}.`
    });
  } catch (err) {
    return res.status(400).json({ success: false, message: err?.message || "Invalid device limit." });
  }
});

/* ---- Google Sheets OAuth Proxy (client sends Google token in X-Google-Access-Token) ---- */

app.get("/api/google-sheets/spreadsheets", requirePermission("members.create"), async (req, res) => {
  const googleToken = getGoogleBearerToken(req);
  if (!googleToken) {
    return res.status(401).json({ success: false, code: "GOOGLE_AUTH_REQUIRED", message: "Please connect Google Sheets first." });
  }
  try {
    const url = "https://www.googleapis.com/drive/v3/files?q=" +
      encodeURIComponent("mimeType='application/vnd.google-apps.spreadsheet' and trashed=false") +
      "&fields=" + encodeURIComponent("files(id,name,modifiedTime)") +
      "&orderBy=modifiedTime%20desc&pageSize=30";
    const r = await fetch(url, { headers: { Authorization: `Bearer ${googleToken}` } });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      return res.status(r.status === 401 ? 401 : 502).json({
        success: false,
        message: data?.error?.message || "Unable to list Google Spreadsheets."
      });
    }
    return res.json({ success: true, files: Array.isArray(data.files) ? data.files : [] });
  } catch {
    return res.status(502).json({ success: false, message: "Could not reach Google Drive API." });
  }
});

app.get("/api/google-sheets/:spreadsheetId/tabs", requirePermission("members.create"), async (req, res) => {
  const googleToken = getGoogleBearerToken(req);
  if (!googleToken) {
    return res.status(401).json({ success: false, code: "GOOGLE_AUTH_REQUIRED", message: "Please connect Google Sheets first." });
  }
  const spreadsheetId = String(req.params.spreadsheetId || "").trim();
  if (!isValidGoogleResourceId(spreadsheetId)) {
    return res.status(400).json({ success: false, message: "Invalid Google Spreadsheet ID." });
  }
  try {
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties(sheetId,title)`;
    const r = await fetch(url, { headers: { Authorization: `Bearer ${googleToken}` } });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      return res.status(r.status === 401 ? 401 : 502).json({
        success: false,
        message: data?.error?.message || "Unable to load spreadsheet tabs."
      });
    }
    const tabs = Array.isArray(data.sheets)
      ? data.sheets.map((s) => ({ sheetId: s.properties?.sheetId, title: s.properties?.title || "" })).filter((t) => t.title)
      : [];
    return res.json({ success: true, title: data.properties?.title || "", tabs });
  } catch {
    return res.status(502).json({ success: false, message: "Could not reach Google Sheets API." });
  }
});

app.post("/api/google-sheets/:spreadsheetId/read", requirePermission("members.create"), async (req, res) => {
  const googleToken = getGoogleBearerToken(req);
  if (!googleToken) {
    return res.status(401).json({ success: false, code: "GOOGLE_AUTH_REQUIRED", message: "Please connect Google Sheets first." });
  }
  const spreadsheetId = String(req.params.spreadsheetId || "").trim();
  const tabName = sanitizeText(req.body?.tabName || "", 120);
  if (!isValidGoogleResourceId(spreadsheetId) || !tabName) {
    return res.status(400).json({ success: false, message: "Valid spreadsheet ID and tab name are required." });
  }
  try {
    const safeRange = `'${tabName.replace(/'/g, "''")}'!A1:Z2001`;
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(safeRange)}`;
    const r = await fetch(url, { headers: { Authorization: `Bearer ${googleToken}` } });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      return res.status(r.status === 401 ? 401 : 502).json({
        success: false,
        message: data?.error?.message || "Unable to read Google Sheet rows."
      });
    }
    const values = Array.isArray(data.values) ? data.values : [];
    if (values.length < 2) {
      return res.json({ success: true, headers: values[0] || [], rows: [] });
    }
    const headers = values[0].map((h) => String(h || "").trim());
    const rows = values.slice(1).map((row) => {
      const obj = {};
      headers.forEach((h, i) => {
        if (h) obj[h] = row[i] !== undefined ? String(row[i]) : "";
      });
      return obj;
    });
    return res.json({ success: true, headers, rows });
  } catch {
    return res.status(502).json({ success: false, message: "Could not read from Google Sheets API." });
  }
});

app.post("/api/google-sheets/:spreadsheetId/export-families", requirePermission("super_admin"), async (req, res) => {
  const googleToken = getGoogleBearerToken(req);
  if (!googleToken) {
    return res.status(401).json({ success: false, code: "GOOGLE_AUTH_REQUIRED", message: "Please connect Google Sheets first." });
  }
  const spreadsheetId = String(req.params.spreadsheetId || "").trim();
  const tabName = sanitizeText(req.body?.tabName || "", 120);
  if (!isValidGoogleResourceId(spreadsheetId) || !tabName) {
    return res.status(400).json({ success: false, message: "Valid spreadsheet ID and tab name are required." });
  }
  try {
    // Strictly export non-sensitive family roster ONLY — never passwords or hashes!
    const db = await authStore.readDb();
    const sorted = [...db.users].sort((a, b) => String(a.memberId || "").localeCompare(String(b.memberId || "")));
    const values = [
      ["Family Member ID", "Family Name", "Mobile Number", "Email", "Family Details", "Role", "Status", "Blocked", "Last Login (UTC)"],
      ...sorted.map((u) => [
        u.memberId || "",
        u.fullName || "",
        u.mobile || "",
        u.email || "",
        u.familyInfo || "",
        u.role || "",
        u.status || "",
        u.isBlocked ? "YES" : "NO",
        u.lastLoginAt || ""
      ])
    ];
    const safeRange = `'${tabName.replace(/'/g, "''")}'!A1`;
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(safeRange)}?valueInputOption=RAW`;
    const r = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${googleToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ values })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      return res.status(r.status === 401 ? 401 : 502).json({
        success: false,
        message: data?.error?.message || "Unable to export family roster to Google Sheet."
      });
    }
    return res.json({
      success: true,
      exportedCount: sorted.length,
      message: `Exported ${sorted.length} family record(s) to "${tabName}" (passwords excluded).`
    });
  } catch {
    return res.status(502).json({ success: false, message: "Could not write to Google Sheets API." });
  }
});

app.get("/api/admin/members/export-xlsx", requirePermission("super_admin"), async (_req, res) => {
  try {
    const db = await authStore.readDb();
    const now = Date.now();
    const activeCountByUser = new Map();
    for (const s of db.user_sessions) {
      if (!s.revokedAt && s.expiresAt > now) {
        activeCountByUser.set(s.userId, (activeCountByUser.get(s.userId) || 0) + 1);
      }
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = "Shalom Tabernacle";
    wb.created = new Date();
    const sheet = wb.addWorksheet("Members Directory");
    sheet.columns = [
      { header: "Member ID", key: "memberId", width: 16 },
      { header: "Full Name", key: "fullName", width: 26 },
      { header: "Mobile Number", key: "mobile", width: 20 },
      { header: "Email", key: "email", width: 28 },
      { header: "Role", key: "role", width: 16 },
      { header: "Status", key: "status", width: 14 },
      { header: "Verification", key: "verificationStatus", width: 14 },
      { header: "Password Status", key: "passwordStatus", width: 18 },
      { header: "Password Updated (UTC)", key: "passwordUpdatedAt", width: 24 },
      { header: "Active Sessions", key: "activeSessions", width: 16 },
      { header: "Last Login (UTC)", key: "lastLoginAt", width: 24 },
      { header: "Last Device", key: "lastLoginDevice", width: 26 }
    ];
    styleExcelHeader(sheet);

    const sorted = [...db.users].sort((a, b) => String(a.memberId || "").localeCompare(String(b.memberId || "")));
    for (const u of sorted) {
      sheet.addRow({
        memberId: u.memberId || "",
        fullName: u.fullName || "",
        mobile: u.mobile || "",
        email: u.email || "",
        role: u.role || "",
        status: u.status || "",
        verificationStatus: u.verificationStatus || "",
        passwordStatus: getPasswordStatus(u),
        passwordUpdatedAt: u.passwordUpdatedAt || "",
        activeSessions: activeCountByUser.get(u.id) || 0,
        lastLoginAt: u.lastLoginAt || "",
        lastLoginDevice: u.lastLoginDevice || ""
      });
    }

    const buf = await wb.xlsx.writeBuffer();
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="shalom-tabernacle-members.xlsx"');
    return res.send(Buffer.from(buf));
  } catch (err) {
    console.error("EXPORT_XLSX_ERR:", err?.message || err);
    return res.status(500).json({ success: false, message: "Unable to generate Excel roster." });
  }
});

app.post("/api/admin/members/generate-credentials-xlsx", requirePermission("super_admin"), async (req, res) => {
  try {
    const nowIso = new Date().toISOString();
    const generatedRows = await authStore.mutate((db) => {
      const rows = [];
      const sorted = [...db.users].sort((a, b) => String(a.memberId || "").localeCompare(String(b.memberId || "")));
      for (const user of sorted) {
        if (user.isEnvManaged || authStore.isEnvPasswordActiveForUser(user)) {
          rows.push({
            memberId: user.memberId || "",
            fullName: user.fullName || "",
            mobile: user.mobile || "",
            role: user.role || "",
            status: user.status || "",
            password: "(Managed by ADMIN_PASSWORD env secret)",
            passwordStatus: "env_managed",
            updatedAt: user.passwordUpdatedAt || nowIso,
            notes: "Super Admin password is controlled via ADMIN_PASSWORD environment variable."
          });
          continue;
        }
        const nextPassword = generateStrongReadablePassword();
        user.passwordHash = hashPasswordWithScrypt(nextPassword);
        user.passwordUpdatedAt = nowIso;
        user.mustSetPassword = false;
        user.updatedAt = nowIso;
        authStore.revokeSessionsForUser(db, user.id, "credentials_excel_rotated", req.auth.user.memberId);

        rows.push({
          memberId: user.memberId || "",
          fullName: user.fullName || "",
          mobile: user.mobile || "",
          role: user.role || "",
          status: user.status || "",
          password: nextPassword,
          passwordStatus: "set",
          updatedAt: nowIso,
          notes: "Sign in with Member ID or registered mobile number. Store this sheet privately."
        });
      }

      const rotatedCount = rows.filter((r) => r.passwordStatus === "set").length;
      authStore.appendAuditLog(db, {
        actor: req.auth.user,
        action: "admin.credentials.excel_generated",
        targetType: "users",
        targetId: "bulk",
        summary: `Rotated passwords for ${rotatedCount} account(s) and generated Excel credentials sheet`
      });
      logAuthEvent("admin.credentials.excel_generated", {
        actorMemberId: req.auth.user.memberId,
        rotatedCount,
        ip: getClientIp(req)
      });
      return rows;
    });

    const wb = new ExcelJS.Workbook();
    wb.creator = "Shalom Tabernacle";
    wb.created = new Date();
    const sheet = wb.addWorksheet("Member Credentials");
    sheet.columns = [
      { header: "Member ID", key: "memberId", width: 16 },
      { header: "Full Name", key: "fullName", width: 26 },
      { header: "Mobile Number", key: "mobile", width: 20 },
      { header: "Role", key: "role", width: 16 },
      { header: "Status", key: "status", width: 14 },
      { header: "Login Password", key: "password", width: 34 },
      { header: "Password Status", key: "passwordStatus", width: 16 },
      { header: "Updated (UTC)", key: "updatedAt", width: 24 },
      { header: "Notes", key: "notes", width: 48 }
    ];
    styleExcelHeader(sheet);
    for (const row of generatedRows) {
      sheet.addRow(row);
    }

    await fsp.mkdir(EXPORTS_DIR, { recursive: true });
    const buf = await wb.xlsx.writeBuffer();
    await fsp.writeFile(CREDENTIALS_XLSX_PATH, Buffer.from(buf));

    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="shalom-tabernacle-credentials.xlsx"');
    return res.send(Buffer.from(buf));
  } catch (err) {
    console.error("GEN_CREDS_XLSX_ERR:", err?.message || err);
    return res.status(500).json({ success: false, message: "Unable to generate credentials Excel sheet." });
  }
});

app.get("/api/admin/members/download-credentials-xlsx", requirePermission("super_admin"), async (_req, res) => {
  try {
    const buf = await fsp.readFile(CREDENTIALS_XLSX_PATH);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="shalom-tabernacle-credentials.xlsx"');
    return res.send(buf);
  } catch {
    return res.status(404).json({
      success: false,
      message: "No credentials sheet found yet. Click 'Generate New Passwords (.xlsx)' first."
    });
  }
});

app.post("/api/admin/members", requirePermission("members.create"), async (req, res) => {
  const fullName = sanitizeText(req.body?.fullName, 120);
  const mobile = normalizeMobile(req.body?.mobile || "");
  const emailRaw = String(req.body?.email || "").trim();
  const email = emailRaw ? normalizeEmail(emailRaw) : "";
  const familyInfo = sanitizeText(req.body?.familyInfo || "", 300);
  const adminNotes = sanitizeText(req.body?.adminNotes || "", 500);
  const photoParsed = req.body?.profilePhotoUrl ? safeHttpsPhotoUrl(String(req.body.profilePhotoUrl)) : "";

  if (!fullName) {
    return res.status(400).json({ success: false, message: "Full name is required." });
  }
  if (!mobile) {
    return res.status(400).json({ success: false, message: "A valid registered mobile number (7–15 digits) is required." });
  }
  if (emailRaw && !email) {
    return res.status(400).json({ success: false, message: "Please provide a valid email address." });
  }
  if (photoParsed === null) {
    return res.status(400).json({ success: false, message: "Profile photo URL must be a valid https:// link." });
  }

  // Only Super Admin may create a church_admin account; never allow creating another super_admin via form
  let role = ROLES.MEMBER;
  let permissions = [];
  if (req.body?.role === ROLES.CHURCH_ADMIN && req.auth.user.role === ROLES.SUPER_ADMIN) {
    role = ROLES.CHURCH_ADMIN;
    permissions = Array.isArray(req.body?.permissions)
      ? sanitizePermissionsList(req.body.permissions)
      : [...DEFAULT_CHURCH_ADMIN_PERMISSIONS];
  }

  const allowedInitialStatuses = new Set([
    ACCOUNT_STATUSES.PENDING,
    ACCOUNT_STATUSES.INACTIVE,
    ACCOUNT_STATUSES.APPROVED
  ]);
  const requestedStatus = String(req.body?.status || ACCOUNT_STATUSES.PENDING).toUpperCase();
  const status = allowedInitialStatuses.has(requestedStatus) ? requestedStatus : ACCOUNT_STATUSES.PENDING;

  // Approving directly on creation requires members.approve or super_admin
  const finalStatus =
    status === ACCOUNT_STATUSES.APPROVED && !userHasPermission(req.auth.user, "members.approve")
      ? ACCOUNT_STATUSES.PENDING
      : status;

  const verificationStatus =
    finalStatus === ACCOUNT_STATUSES.APPROVED
      ? VERIFICATION_STATUSES.VERIFIED
      : VERIFICATION_STATUSES.PENDING;

  const requestedMemberIdRaw = sanitizeText(String(req.body?.memberId || ""), 32).toUpperCase();
  const customMemberId = requestedMemberIdRaw ? requestedMemberIdRaw.replace(/\s+/g, "-") : "";
  if (customMemberId && !/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(customMemberId)) {
    return res.status(400).json({
      success: false,
      message: "Member ID must be 3–32 characters using letters, numbers, or hyphens (e.g. ST-2026-0005)."
    });
  }

  const directPassword = typeof req.body?.password === "string" ? req.body.password : "";
  if (directPassword) {
    const pwErr = validatePasswordStrength(directPassword);
    if (pwErr) {
      return res.status(400).json({ success: false, message: pwErr });
    }
  }

  const outcome = await authStore.mutate((db) => {
    const mobileDigits = mobile.replace(/\D/g, "");
    const duplicate = db.users.find((u) => {
      const stored = String(u.mobile || "").replace(/\D/g, "");
      if (!stored) return false;
      if (stored === mobileDigits) return true;
      return Math.min(stored.length, mobileDigits.length) >= 10 &&
        (stored.endsWith(mobileDigits) || mobileDigits.endsWith(stored));
    });
    if (duplicate) {
      return { error: `A member with that mobile number already exists (${duplicate.memberId}).`, status: 409 };
    }

    if (customMemberId) {
      const dupId = db.users.find(
        (u) => String(u.memberId || "").toUpperCase().replace(/[\s-]+/g, "") === customMemberId.replace(/-/g, "")
      );
      if (dupId) {
        return { error: `Member ID ${dupId.memberId} is already in use.`, status: 409 };
      }
      const stMatch = customMemberId.match(/^ST-(\d{4})-(\d+)$/);
      if (stMatch) {
        const yr = stMatch[1];
        const seq = Number(stMatch[2]);
        if (!db.counters) db.counters = { memberSeqByYear: {} };
        if (!db.counters.memberSeqByYear) db.counters.memberSeqByYear = {};
        if (seq > (Number(db.counters.memberSeqByYear[yr]) || 0)) {
          db.counters.memberSeqByYear[yr] = seq;
        }
      }
    }

    const nowIso = new Date().toISOString();
    const memberId = customMemberId || authStore.allocateNextMemberId(db);
    const hasDirectPassword = Boolean(directPassword);
    const setupCode = hasDirectPassword ? "" : generateReadableCode();
    const user = {
      id: `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      memberId,
      fullName,
      mobile,
      email,
      profilePhotoUrl: photoParsed || "",
      familyInfo,
      role,
      permissions,
      status: finalStatus,
      verificationStatus,
      mustSetPassword: !hasDirectPassword,
      passwordHash: hasDirectPassword ? hashPasswordWithScrypt(directPassword) : null,
      passwordUpdatedAt: hasDirectPassword ? nowIso : null,
      adminNotes,
      createdAt: nowIso,
      createdBy: req.auth.user.memberId,
      updatedAt: nowIso,
      lastLoginAt: null,
      lastLoginDevice: "",
      isEnvManaged: false
    };
    db.users.push(user);

    if (!hasDirectPassword) {
      db.setup_tokens.unshift({
        id: `stp_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        userId: user.id,
        tokenHash: hashOpaqueToken(setupCode),
        expiresAt: Date.now() + SETUP_TOKEN_TTL_MS,
        usedAt: null,
        createdBy: req.auth.user.memberId,
        createdAt: nowIso
      });
    }

    authStore.appendVerificationRecord(db, {
      user,
      previousStatus: "NEW",
      newStatus: finalStatus,
      previousVerification: "NEW",
      newVerification: verificationStatus,
      actor: req.auth.user,
      reason: hasDirectPassword
        ? "Account created by administrator with direct password"
        : "Account created by administrator",
      internalNote: adminNotes
    });
    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: "member.create",
      targetType: "user",
      targetId: user.id,
      summary: `Created ${role} ${memberId} (${fullName}) with status ${finalStatus}${hasDirectPassword ? " (direct password assigned)" : ""}`
    });
    authStore.appendNotification(db, {
      recipientUserId: user.id,
      type: "account_created",
      title: "Welcome to Shalom Tabernacle",
      message: hasDirectPassword
        ? `Your member account (${memberId}) has been created. Sign in using your Member ID or mobile number and assigned password.`
        : `Your member account (${memberId}) has been created. Complete your first-time password setup.`
    });

    logAuthEvent("admin.member.created", {
      actorMemberId: req.auth.user.memberId,
      memberId,
      role,
      mobile: user.mobile || "",
      status: finalStatus,
      passwordStatus: getPasswordStatus(user),
      ip: getClientIp(req)
    });

    return {
      user: { ...toAdminUser(user), passwordStatus: getPasswordStatus(user) },
      passwordAssigned: hasDirectPassword,
      setupCode,
      setupExpiresAt: hasDirectPassword ? null : new Date(Date.now() + SETUP_TOKEN_TTL_MS).toISOString()
    };
  });

  if (outcome.error) {
    return res.status(outcome.status || 400).json({ success: false, message: outcome.error });
  }
  return res.status(201).json({
    success: true,
    member: outcome.user,
    passwordAssigned: outcome.passwordAssigned,
    setupCode: outcome.setupCode || undefined,
    setupExpiresAt: outcome.setupExpiresAt || undefined,
    message: outcome.passwordAssigned
      ? `Member ${outcome.user.memberId} created with assigned password.`
      : `Member ${outcome.user.memberId} created. Share the one-time setup code privately (shown only once).`
  });
});

app.get("/api/admin/members/:id", requireAdminAuth, async (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const db = await authStore.readDb();
  const user = db.users.find((u) => u.id === id || u.memberId === id);
  if (!user) return res.status(404).json({ success: false, message: "Member not found." });
  const verificationHistory = db.member_verification.filter((v) => v.userId === user.id).slice(0, 50);
  const devices = db.registered_devices
    .filter((d) => d.userId === user.id)
    .map((d) => ({
      id: d.id,
      deviceLabel: d.deviceLabel,
      deviceType: d.deviceType,
      os: d.os,
      firstSeenAt: d.firstSeenAt,
      lastSeenAt: d.lastSeenAt
    }));
  const activeSessions = db.user_sessions
    .filter((s) => s.userId === user.id && !s.revokedAt && s.expiresAt > Date.now())
    .map((s) => ({
      sessionId: s.sessionId,
      deviceLabel: s.deviceLabel,
      deviceType: s.deviceType,
      os: s.os,
      appVersion: s.appVersion,
      ip: s.ip,
      approxLocation: s.approxLocation,
      createdAt: s.createdAt,
      lastActivityAt: s.lastActivityAt
    }));
  return res.json({
    success: true,
    member: {
      ...toAdminUser(user),
      passwordStatus: getPasswordStatus(user),
      activeSessionsCount: activeSessions.length
    },
    verificationHistory,
    devices,
    activeSessions
  });
});

app.put("/api/admin/members/:id", requirePermission("members.edit"), async (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const outcome = await authStore.mutate((db) => {
    const user = db.users.find((u) => u.id === id || u.memberId === id);
    if (!user) return { error: "Member not found.", status: 404 };
    if (user.role === ROLES.SUPER_ADMIN && req.auth.user.role !== ROLES.SUPER_ADMIN) {
      return { error: "Church Admin cannot modify Super Admin accounts.", status: 403 };
    }

    if (req.body?.fullName !== undefined) {
      const name = sanitizeText(req.body.fullName, 120);
      if (!name) return { error: "Full name cannot be empty.", status: 400 };
      user.fullName = name;
    }
    if (req.body?.mobile !== undefined) {
      const mobile = normalizeMobile(req.body.mobile);
      if (!mobile) return { error: "Valid mobile number is required.", status: 400 };
      const mobileDigits = mobile.replace(/\D/g, "");
      const dup = db.users.find((u) => {
        if (u.id === user.id) return false;
        const stored = String(u.mobile || "").replace(/\D/g, "");
        if (!stored) return false;
        if (stored === mobileDigits) return true;
        return Math.min(stored.length, mobileDigits.length) >= 10 &&
          (stored.endsWith(mobileDigits) || mobileDigits.endsWith(stored));
      });
      if (dup) return { error: `Mobile number already belongs to ${dup.memberId}.`, status: 409 };
      user.mobile = mobile;
    }
    if (req.body?.email !== undefined) {
      const raw = String(req.body.email || "").trim();
      const email = raw ? normalizeEmail(raw) : "";
      if (raw && !email) return { error: "Invalid email address.", status: 400 };
      user.email = email;
    }
    if (req.body?.familyInfo !== undefined) {
      user.familyInfo = sanitizeText(req.body.familyInfo, 300);
    }
    if (req.body?.profilePhotoUrl !== undefined) {
      const p = safeHttpsPhotoUrl(String(req.body.profilePhotoUrl || ""));
      if (p === null) return { error: "Profile photo URL must be https://.", status: 400 };
      user.profilePhotoUrl = p;
    }
    if (req.body?.adminNotes !== undefined) {
      user.adminNotes = sanitizeText(req.body.adminNotes, 500);
    }
    user.updatedAt = new Date().toISOString();

    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: "member.edit",
      targetType: "user",
      targetId: user.id,
      summary: `Updated details for ${user.memberId}`
    });
    return { member: toAdminUser(user) };
  });

  if (outcome.error) return res.status(outcome.status).json({ success: false, message: outcome.error });
  return res.json({ success: true, member: outcome.member, message: "Member details updated." });
});

app.post("/api/admin/members/:id/status", requireAdminAuth, async (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const newStatus = String(req.body?.status || "").toUpperCase();
  const reason = sanitizeText(req.body?.reason || "", 240);
  const internalNote = sanitizeText(req.body?.internalNote || "", 500);

  if (!Object.prototype.hasOwnProperty.call(ACCOUNT_STATUSES, newStatus)) {
    return res.status(400).json({ success: false, message: "Invalid account status." });
  }

  const needsSuspendPerm =
    newStatus === ACCOUNT_STATUSES.SUSPENDED || newStatus === ACCOUNT_STATUSES.REVOKED;
  const requiredPerm = needsSuspendPerm ? "members.suspend" : "members.approve";
  if (!userHasPermission(req.auth.user, requiredPerm)) {
    return res.status(403).json({ success: false, message: "You do not have permission for this status action." });
  }

  const outcome = await authStore.mutate((db) => {
    const user = db.users.find((u) => u.id === id || u.memberId === id);
    if (!user) return { error: "Member not found.", status: 404 };
    if (user.role === ROLES.SUPER_ADMIN) {
      return { error: "Super Admin account status cannot be locked through this action.", status: 403 };
    }
    if (user.id === req.auth.user.id) {
      return { error: "You cannot change your own account status.", status: 400 };
    }

    const prevStatus = user.status;
    const prevVer = user.verificationStatus;
    user.status = newStatus;
    if (newStatus === ACCOUNT_STATUSES.APPROVED) {
      user.verificationStatus = VERIFICATION_STATUSES.VERIFIED;
      user.isBlocked = false;
      user.blockedReason = "";
      user.blockedAt = null;
      user.blockedBy = "";
    } else if (newStatus === ACCOUNT_STATUSES.REJECTED) {
      user.verificationStatus = VERIFICATION_STATUSES.REJECTED;
    } else if (newStatus === ACCOUNT_STATUSES.SUSPENDED || newStatus === ACCOUNT_STATUSES.REVOKED) {
      user.isBlocked = true;
      user.blockedReason = reason || `Account ${newStatus.toLowerCase()} by administration`;
      user.blockedAt = new Date().toISOString();
      user.blockedBy = req.auth.user.memberId;
    }
    if (internalNote) {
      user.adminNotes = internalNote;
    }
    user.updatedAt = new Date().toISOString();

    let revokedCount = 0;
    if (
      newStatus === ACCOUNT_STATUSES.REJECTED ||
      newStatus === ACCOUNT_STATUSES.SUSPENDED ||
      newStatus === ACCOUNT_STATUSES.REVOKED ||
      newStatus === ACCOUNT_STATUSES.INACTIVE
    ) {
      revokedCount = authStore.revokeSessionsForUser(
        db,
        user.id,
        `account_${newStatus.toLowerCase()}`,
        req.auth.user.memberId
      );
      authStore.appendSecurityEvent(db, {
        type: `account_${newStatus.toLowerCase()}`,
        severity: newStatus === ACCOUNT_STATUSES.REVOKED ? "high" : "warning",
        userId: user.id,
        memberId: user.memberId,
        message: `${user.memberId} set to ${newStatus} by ${req.auth.user.memberId}; ${revokedCount} session(s) terminated.`
      });
    }

    authStore.appendVerificationRecord(db, {
      user,
      previousStatus: prevStatus,
      newStatus,
      previousVerification: prevVer,
      newVerification: user.verificationStatus,
      actor: req.auth.user,
      reason,
      internalNote
    });
    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: `member.status.${newStatus.toLowerCase()}`,
      targetType: "user",
      targetId: user.id,
      summary: `${user.memberId}: ${prevStatus} → ${newStatus}${revokedCount ? ` (${revokedCount} sessions ended)` : ""}`
    });
    authStore.appendNotification(db, {
      recipientUserId: user.id,
      type: `account_${newStatus.toLowerCase()}`,
      title: `Account status: ${newStatus}`,
      message:
        newStatus === ACCOUNT_STATUSES.APPROVED
          ? "Your Shalom Tabernacle membership has been verified and approved."
          : statusDenialMessage(newStatus)
    });

    logAuthEvent("admin.member.status_updated", {
      actorMemberId: req.auth.user.memberId,
      memberId: user.memberId,
      role: user.role,
      mobile: user.mobile || "",
      previousStatus: prevStatus,
      newStatus,
      revokedSessions: revokedCount,
      ip: getClientIp(req)
    });

    return { member: toAdminUser(user), revokedCount };
  });

  if (outcome.error) return res.status(outcome.status).json({ success: false, message: outcome.error });
  return res.json({
    success: true,
    member: outcome.member,
    revokedSessions: outcome.revokedCount,
    message: `Account updated to ${outcome.member.status}.${outcome.revokedCount ? ` ${outcome.revokedCount} active session(s) ended immediately.` : ""}`
  });
});

app.post("/api/admin/members/:id/block", requirePermission("members.suspend"), async (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const reason = sanitizeText(req.body?.reason || "Blocked by church administration", 240);

  const outcome = await authStore.mutate((db) => {
    const user = db.users.find((u) => u.id === id || u.memberId === id);
    if (!user) return { error: "Member not found.", status: 404 };
    if (user.role === ROLES.SUPER_ADMIN) {
      return { error: "Super Admin account cannot be blocked.", status: 403 };
    }
    if (user.id === req.auth.user.id) {
      return { error: "You cannot block your own account.", status: 400 };
    }
    const nowIso = new Date().toISOString();
    const prevStatus = user.status;
    user.isBlocked = true;
    user.blockedReason = reason;
    user.blockedAt = nowIso;
    user.blockedBy = req.auth.user.memberId;
    user.status = ACCOUNT_STATUSES.SUSPENDED;
    user.updatedAt = nowIso;

    const revokedCount = authStore.revokeSessionsForUser(
      db,
      user.id,
      "account_blocked",
      req.auth.user.memberId
    );
    authStore.appendSecurityEvent(db, {
      type: "account_blocked",
      severity: "high",
      userId: user.id,
      memberId: user.memberId,
      message: `${user.memberId} blocked by ${req.auth.user.memberId}: ${reason} (${revokedCount} session(s) revoked).`
    });
    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: "member.blocked",
      targetType: "user",
      targetId: user.id,
      summary: `Blocked ${user.memberId} (${prevStatus} → SUSPENDED), revoked ${revokedCount} session(s).`
    });
    logAuthEvent("admin.member.blocked", {
      actorMemberId: req.auth.user.memberId,
      memberId: user.memberId,
      revokedSessions: revokedCount,
      ip: getClientIp(req)
    });
    return { member: toAdminUser(user), revokedCount };
  });

  if (outcome.error) return res.status(outcome.status).json({ success: false, message: outcome.error });
  return res.json({
    success: true,
    member: outcome.member,
    revokedSessions: outcome.revokedCount,
    message: `${outcome.member.memberId} blocked and ${outcome.revokedCount} active session(s) revoked immediately.`
  });
});

app.post("/api/admin/members/:id/unblock", requirePermission("members.approve"), async (req, res) => {
  const id = sanitizeText(req.params.id, 80);

  const outcome = await authStore.mutate((db) => {
    const user = db.users.find((u) => u.id === id || u.memberId === id);
    if (!user) return { error: "Member not found.", status: 404 };
    const nowIso = new Date().toISOString();
    user.isBlocked = false;
    user.blockedReason = "";
    user.blockedAt = null;
    user.blockedBy = "";
    user.status = ACCOUNT_STATUSES.APPROVED;
    user.verificationStatus = VERIFICATION_STATUSES.VERIFIED;
    user.updatedAt = nowIso;

    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: "member.unblocked",
      targetType: "user",
      targetId: user.id,
      summary: `Unblocked ${user.memberId} and restored APPROVED access.`
    });
    logAuthEvent("admin.member.unblocked", {
      actorMemberId: req.auth.user.memberId,
      memberId: user.memberId,
      ip: getClientIp(req)
    });
    return { member: toAdminUser(user) };
  });

  if (outcome.error) return res.status(outcome.status).json({ success: false, message: outcome.error });
  return res.json({
    success: true,
    member: outcome.member,
    message: `${outcome.member.memberId} unblocked and restored to APPROVED.`
  });
});

app.post("/api/admin/members/:id/set-password", requirePermission("members.reset_password"), async (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const newPassword = typeof req.body?.password === "string" ? req.body.password : "";
  const pwErr = validatePasswordStrength(newPassword);
  if (pwErr) {
    return res.status(400).json({ success: false, message: pwErr });
  }

  const outcome = await authStore.mutate((db) => {
    const user = db.users.find((u) => u.id === id || u.memberId === id);
    if (!user) return { error: "Member not found.", status: 404 };
    if (user.role === ROLES.SUPER_ADMIN && req.auth.user.role !== ROLES.SUPER_ADMIN) {
      return { error: "Church Admin cannot change Super Admin passwords.", status: 403 };
    }
    if (user.isEnvManaged || authStore.isEnvPasswordActiveForUser(user)) {
      return { error: "This Super Admin account is managed via the ADMIN_PASSWORD environment secret.", status: 403 };
    }

    const nowIso = new Date().toISOString();
    user.passwordHash = hashPasswordWithScrypt(newPassword);
    user.passwordUpdatedAt = nowIso;
    user.mustSetPassword = false;
    user.updatedAt = nowIso;

    for (const t of db.setup_tokens) {
      if (t.userId === user.id && !t.usedAt) t.usedAt = nowIso;
    }
    for (const t of db.password_reset_tokens) {
      if (t.userId === user.id && !t.usedAt) t.usedAt = nowIso;
    }

    const revokedCount = authStore.revokeSessionsForUser(
      db,
      user.id,
      "admin_password_set",
      req.auth.user.memberId
    );
    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: "member.set_password",
      targetType: "user",
      targetId: user.id,
      summary: `Directly set password for ${user.memberId}; ${revokedCount} session(s) ended`
    });
    logAuthEvent("admin.member.password_set", {
      actorMemberId: req.auth.user.memberId,
      memberId: user.memberId,
      role: user.role,
      mobile: user.mobile || "",
      passwordStatus: getPasswordStatus(user),
      revokedSessions: revokedCount,
      ip: getClientIp(req)
    });
    return {
      member: { ...toAdminUser(user), passwordStatus: getPasswordStatus(user) },
      revokedSessions: revokedCount
    };
  });

  if (outcome.error) return res.status(outcome.status).json({ success: false, message: outcome.error });
  return res.json({
    success: true,
    member: outcome.member,
    revokedSessions: outcome.revokedSessions,
    message: `Password updated for ${outcome.member.memberId}. They can sign in immediately with their Member ID or mobile number.`
  });
});

app.post("/api/admin/members/:id/permissions", requirePermission("super_admin"), async (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const nextRole = String(req.body?.role || "").toLowerCase();
  const nextPermissions = sanitizePermissionsList(req.body?.permissions || []);

  if (nextRole !== ROLES.CHURCH_ADMIN && nextRole !== ROLES.MEMBER) {
    return res.status(400).json({ success: false, message: "Role must be church_admin or member." });
  }

  const outcome = await authStore.mutate((db) => {
    const user = db.users.find((u) => u.id === id || u.memberId === id);
    if (!user) return { error: "Member not found.", status: 404 };
    if (user.role === ROLES.SUPER_ADMIN) {
      return { error: "Super Admin privileges cannot be downgraded here.", status: 403 };
    }
    const prevRole = user.role;
    user.role = nextRole;
    user.permissions = nextRole === ROLES.CHURCH_ADMIN ? nextPermissions : [];
    user.updatedAt = new Date().toISOString();

    authStore.appendSecurityEvent(db, {
      type: "admin_role_change",
      severity: "warning",
      userId: user.id,
      memberId: user.memberId,
      message: `${user.memberId} role changed from ${prevRole} to ${nextRole} by ${req.auth.user.memberId}.`
    });
    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: "member.permissions",
      targetType: "user",
      targetId: user.id,
      summary: `${user.memberId}: ${prevRole} → ${nextRole} (${user.permissions.join(", ") || "no admin perms"})`
    });
    return { member: toAdminUser(user) };
  });

  if (outcome.error) return res.status(outcome.status).json({ success: false, message: outcome.error });
  return res.json({ success: true, member: outcome.member, message: "Role and permissions updated." });
});

app.post("/api/admin/members/:id/issue-setup", requirePermission("members.create"), async (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const outcome = await authStore.mutate((db) => {
    const user = db.users.find((u) => u.id === id || u.memberId === id);
    if (!user) return { error: "Member not found.", status: 404 };
    if (user.role === ROLES.SUPER_ADMIN && req.auth.user.role !== ROLES.SUPER_ADMIN) {
      return { error: "Forbidden.", status: 403 };
    }
    const nowIso = new Date().toISOString();
    for (const t of db.setup_tokens) {
      if (t.userId === user.id && !t.usedAt) t.usedAt = nowIso;
    }
    const setupCode = generateReadableCode();
    const expiresAt = Date.now() + SETUP_TOKEN_TTL_MS;
    db.setup_tokens.unshift({
      id: `stp_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      userId: user.id,
      tokenHash: hashOpaqueToken(setupCode),
      expiresAt,
      usedAt: null,
      createdBy: req.auth.user.memberId,
      createdAt: nowIso
    });
    user.mustSetPassword = true;
    user.updatedAt = nowIso;
    authStore.revokeSessionsForUser(db, user.id, "setup_reissued", req.auth.user.memberId);
    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: "member.issue_setup",
      targetType: "user",
      targetId: user.id,
      summary: `Issued new first-time setup code for ${user.memberId}`
    });
    logAuthEvent("admin.member.setup_code_issued", {
      actorMemberId: req.auth.user.memberId,
      memberId: user.memberId,
      mobile: user.mobile || "",
      passwordStatus: getPasswordStatus(user),
      ip: getClientIp(req)
    });
    return { memberId: user.memberId, setupCode, expiresAt: new Date(expiresAt).toISOString() };
  });

  if (outcome.error) return res.status(outcome.status).json({ success: false, message: outcome.error });
  return res.json({
    success: true,
    ...outcome,
    message: "Single-use setup code issued (shown only once)."
  });
});

app.post("/api/admin/members/:id/reset-password", requirePermission("members.reset_password"), async (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const outcome = await authStore.mutate((db) => {
    const user = db.users.find((u) => u.id === id || u.memberId === id);
    if (!user) return { error: "Member not found.", status: 404 };
    if (user.role === ROLES.SUPER_ADMIN && req.auth.user.role !== ROLES.SUPER_ADMIN) {
      return { error: "Church Admin cannot reset Super Admin passwords.", status: 403 };
    }
    if (authStore.isEnvPasswordActiveForUser(user)) {
      return { error: "Managed via ADMIN_PASSWORD environment secret.", status: 403 };
    }

    const nowIso = new Date().toISOString();
    for (const t of db.password_reset_tokens) {
      if (t.userId === user.id && !t.usedAt) t.usedAt = nowIso;
    }

    const resetCode = generateReadableCode();
    const expiresAt = Date.now() + RESET_TOKEN_TTL_MS;
    db.password_reset_tokens.unshift({
      id: `rst_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      userId: user.id,
      tokenHash: hashOpaqueToken(resetCode),
      expiresAt,
      usedAt: null,
      createdBy: req.auth.user.memberId,
      createdAt: nowIso
    });

    const revokedCount = authStore.revokeSessionsForUser(
      db,
      user.id,
      "admin_password_reset",
      req.auth.user.memberId
    );
    authStore.appendSecurityEvent(db, {
      type: "password_reset_initiated",
      severity: "warning",
      userId: user.id,
      memberId: user.memberId,
      message: `Password reset code issued for ${user.memberId} by ${req.auth.user.memberId}; ${revokedCount} session(s) ended.`
    });
    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: "member.reset_password",
      targetType: "user",
      targetId: user.id,
      summary: `Issued single-use reset code for ${user.memberId}`
    });
    authStore.appendNotification(db, {
      recipientUserId: user.id,
      type: "password_reset_initiated",
      title: "Password reset initiated",
      message: "An administrator initiated a password reset for your account. Use the single-use code provided privately."
    });

    logAuthEvent("admin.member.reset_code_issued", {
      actorMemberId: req.auth.user.memberId,
      memberId: user.memberId,
      mobile: user.mobile || "",
      passwordStatus: getPasswordStatus(user),
      revokedSessions: revokedCount,
      ip: getClientIp(req)
    });

    return {
      memberId: user.memberId,
      resetCode,
      expiresAt: new Date(expiresAt).toISOString(),
      revokedSessions: revokedCount
    };
  });

  if (outcome.error) return res.status(outcome.status).json({ success: false, message: outcome.error });
  return res.json({
    success: true,
    ...outcome,
    message: "Single-use password reset code generated (expires in 1 hour, shown only once)."
  });
});

app.get("/api/admin/logins", requirePermission("monitoring.view_logins"), async (req, res) => {
  const db = await authStore.readDb();
  const q = sanitizeText(String(req.query.q || ""), 100).toLowerCase();
  const outcomeFilter = sanitizeText(String(req.query.outcome || ""), 16).toLowerCase();
  const roleFilter = sanitizeText(String(req.query.role || ""), 32).toLowerCase();
  const deviceFilter = sanitizeText(String(req.query.deviceType || ""), 32).toLowerCase();
  const dateFrom = sanitizeText(String(req.query.dateFrom || ""), 20);
  const dateTo = sanitizeText(String(req.query.dateTo || ""), 20);
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25));

  const userMap = new Map(db.users.map((u) => [u.id, u]));
  let rows = db.login_history.map((r) => {
    const u = r.userId ? userMap.get(r.userId) : null;
    return {
      ...r,
      mobile: r.mobile || u?.mobile || "",
      passwordStatus: r.passwordStatus || (u ? getPasswordStatus(u) : "none"),
      passwordUpdatedAt: r.passwordUpdatedAt || u?.passwordUpdatedAt || null,
      authMethod: r.authMethod || "password",
      deviceLabel: r.deviceLabel || `${r.deviceType || "device"}${r.os ? ` (${r.os})` : ""}`
    };
  });
  if (q) {
    rows = rows.filter(
      (r) =>
        String(r.memberName || "").toLowerCase().includes(q) ||
        String(r.memberId || "").toLowerCase().includes(q) ||
        String(r.mobile || "").toLowerCase().includes(q) ||
        String(r.attemptedIdentifierMasked || "").toLowerCase().includes(q) ||
        String(r.failureCategory || "").toLowerCase().includes(q) ||
        String(r.deviceLabel || "").toLowerCase().includes(q) ||
        String(r.passwordStatus || "").toLowerCase().includes(q)
    );
  }
  if (outcomeFilter === "success" || outcomeFilter === "failed") {
    rows = rows.filter((r) => r.outcome === outcomeFilter);
  }
  if (roleFilter) {
    rows = rows.filter((r) => String(r.role || "").toLowerCase() === roleFilter);
  }
  if (deviceFilter) {
    rows = rows.filter((r) => String(r.deviceType || "").toLowerCase() === deviceFilter);
  }
  if (dateFrom) {
    rows = rows.filter((r) => String(r.createdAt || "").slice(0, 10) >= dateFrom);
  }
  if (dateTo) {
    rows = rows.filter((r) => String(r.createdAt || "").slice(0, 10) <= dateTo);
  }

  const total = rows.length;
  const start = (page - 1) * pageSize;
  return res.json({
    success: true,
    logins: rows.slice(start, start + pageSize),
    total,
    page,
    pageSize
  });
});

app.get("/api/admin/security-events", requirePermission("monitoring.view_logins"), async (_req, res) => {
  const db = await authStore.readDb();
  return res.json({
    success: true,
    events: db.security_events.slice(0, 100)
  });
});

app.post("/api/admin/security-events/:id/ack", requirePermission("monitoring.view_logins"), async (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const found = await authStore.mutate((db) => {
    const evt = db.security_events.find((e) => e.id === id);
    if (!evt) return false;
    evt.acknowledgedBy = req.auth.user.memberId;
    evt.acknowledgedAt = new Date().toISOString();
    return true;
  });
  if (!found) return res.status(404).json({ success: false, message: "Event not found." });
  return res.json({ success: true });
});

app.get("/api/admin/notifications", requireAdminAuth, async (_req, res) => {
  const db = await authStore.readDb();
  return res.json({
    success: true,
    notifications: db.notifications.filter((n) => n.recipientRole === "admin").slice(0, 60)
  });
});

app.post("/api/admin/notifications/read", requireAdminAuth, async (_req, res) => {
  const nowIso = new Date().toISOString();
  await authStore.mutate((db) => {
    for (const n of db.notifications) {
      if (n.recipientRole === "admin" && !n.readAt) n.readAt = nowIso;
    }
  });
  return res.json({ success: true });
});

app.get("/api/admin/sessions", requirePermission("sessions.manage"), async (_req, res) => {
  const db = await authStore.readDb();
  const now = Date.now();
  const userMap = new Map(db.users.map((u) => [u.id, u]));
  const sessions = db.user_sessions
    .filter((s) => !s.revokedAt && s.expiresAt > now)
    .map((s) => {
      const u = userMap.get(s.userId);
      return {
        sessionId: s.sessionId,
        userId: s.userId,
        memberId: s.memberId,
        memberName: u?.fullName || "Unknown",
        mobile: u?.mobile || "",
        role: u?.role || s.role,
        accountStatus: u?.status || "UNKNOWN",
        hasPassword: Boolean(u?.passwordHash || u?.isEnvManaged),
        passwordStatus: getPasswordStatus(u),
        passwordUpdatedAt: u?.passwordUpdatedAt || null,
        deviceLabel: s.deviceLabel,
        deviceType: s.deviceType,
        os: s.os,
        appVersion: s.appVersion,
        ip: s.ip,
        approxLocation: s.approxLocation,
        createdAt: s.createdAt,
        lastActivityAt: s.lastActivityAt,
        current: s.sessionId === _req.auth.session.sessionId
      };
    });
  return res.json({ success: true, sessions });
});

app.post("/api/admin/sessions/:sessionId/terminate", requirePermission("sessions.manage"), async (req, res) => {
  const sessionId = sanitizeText(req.params.sessionId, 80);
  const ok = await authStore.mutate((db) => {
    const target = db.user_sessions.find((s) => s.sessionId === sessionId && !s.revokedAt);
    if (!target) return false;
    target.revokedAt = new Date().toISOString();
    target.revokedReason = "admin_terminated";
    target.revokedBy = req.auth.user.memberId;
    authStore.appendSecurityEvent(db, {
      type: "session_terminated",
      severity: "info",
      userId: target.userId,
      memberId: target.memberId,
      message: `Session on ${target.deviceLabel} for ${target.memberId} was terminated by ${req.auth.user.memberId}.`
    });
    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: "session.terminate",
      targetType: "session",
      targetId: sessionId,
      summary: `Terminated active session for ${target.memberId}`
    });
    logAuthEvent("admin.session.terminated", {
      actorMemberId: req.auth.user.memberId,
      memberId: target.memberId,
      sessionId,
      deviceLabel: target.deviceLabel,
      ip: getClientIp(req)
    });
    return true;
  });
  if (!ok) return res.status(404).json({ success: false, message: "Active session not found." });
  return res.json({ success: true, message: "Session terminated immediately." });
});

app.post("/api/admin/members/:id/terminate-sessions", requirePermission("sessions.manage"), async (req, res) => {
  const id = sanitizeText(req.params.id, 80);
  const outcome = await authStore.mutate((db) => {
    const user = db.users.find((u) => u.id === id || u.memberId === id);
    if (!user) return { error: "Member not found.", status: 404 };
    if (user.role === ROLES.SUPER_ADMIN && req.auth.user.role !== ROLES.SUPER_ADMIN) {
      return { error: "Church Admin cannot terminate Super Admin sessions.", status: 403 };
    }
    const count = authStore.revokeSessionsForUser(db, user.id, "admin_terminated_all", req.auth.user.memberId);
    authStore.appendAuditLog(db, {
      actor: req.auth.user,
      action: "session.terminate_all",
      targetType: "user",
      targetId: user.id,
      summary: `Terminated ${count} session(s) for ${user.memberId}`
    });
    return { count, memberId: user.memberId };
  });
  if (outcome.error) return res.status(outcome.status).json({ success: false, message: outcome.error });
  return res.json({
    success: true,
    revokedSessions: outcome.count,
    message: `Ended ${outcome.count} active session(s) for ${outcome.memberId}.`
  });
});

app.get("/api/admin/audit-logs", requirePermission("super_admin"), async (_req, res) => {
  const db = await authStore.readDb();
  return res.json({ success: true, auditLogs: db.audit_logs.slice(0, 200) });
});

app.get("/api/admin/sheet-sync", requirePermission("videos.manage"), (_req, res) => {
  const cfg = getSheetsSyncConfig();
  res.json({
    success: true,
    configured: cfg.configured,
    syncUrl: cfg.syncUrl
  });
});

app.get("/api/admin/library", requirePermission("videos.manage"), async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === "1";
    const library = await getMergedLibrary({ includeHidden: true, forceRefresh });
    res.json({
      success: true,
      videos: library.videos
    });
  } catch {
    res.status(500).json({ success: false, message: "Unable to load admin library." });
  }
});

app.post("/api/admin/videos", requirePermission("videos.manage"), async (req, res) => {
  const checked = validateVideoPayload(req.body);
  if (checked.error) {
    return res.status(400).json({ success: false, message: checked.error });
  }

  const store = await getLibraryStore();
  const id = `vid_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const entry = { ID: id, ...checked.data };

  store.addedVideos.unshift(entry);
  await writeJsonFileAtomic(LIBRARY_STORE_PATH, store);

  const sheetSync = await syncChangeToGoogleSheet({
    action: "upsertVideo",
    type: "video",
    id,
    item: entry
  });

  res.status(201).json({ success: true, video: entry, sheetSync });
});

app.put("/api/admin/videos/:id", requirePermission("videos.manage"), async (req, res) => {
  const id = req.params.id;
  if (!isSafeRecordId(id)) {
    return res.status(400).json({ success: false, message: "Invalid video ID." });
  }

  const merged = await getMergedLibrary({ includeHidden: true });
  const existing = merged.videos.find((v) => v.ID === id);
  if (!existing) {
    return res.status(404).json({ success: false, message: "Video not found." });
  }

  const payload = {
    Title: req.body?.Title !== undefined ? req.body.Title : existing.Title,
    YouTube_URL: req.body?.YouTube_URL !== undefined ? req.body.YouTube_URL : existing.YouTube_URL,
    Audio_URL: req.body?.Audio_URL !== undefined ? req.body.Audio_URL : (existing.Audio_URL || existing.AudioUrl || existing.MP3_URL || ""),
    Category: req.body?.Category !== undefined ? req.body.Category : existing.Category,
    Preacher: req.body?.Preacher !== undefined ? req.body.Preacher : existing.Preacher,
    Description: req.body?.Description !== undefined ? req.body.Description : existing.Description,
    Date_Added: req.body?.Date_Added !== undefined ? req.body.Date_Added : (existing.Date_Added || existing.Date),
    Featured: req.body?.Featured !== undefined ? req.body.Featured : existing.Featured,
    Visible: req.body?.Visible !== undefined ? req.body.Visible : existing.Visible
  };

  const checked = validateVideoPayload(payload);
  if (checked.error) {
    return res.status(400).json({ success: false, message: checked.error });
  }

  const entry = { ID: id, ...checked.data };
  const store = await getLibraryStore();
  const customIdx = store.addedVideos.findIndex((v) => v.ID === id);
  if (customIdx !== -1) {
    store.addedVideos[customIdx] = entry;
  } else {
    store.videoOverrides[id] = entry;
  }

  await writeJsonFileAtomic(LIBRARY_STORE_PATH, store);

  const sheetSync = await syncChangeToGoogleSheet({
    action: "upsertVideo",
    type: "video",
    id,
    item: entry
  });

  res.json({ success: true, video: entry, sheetSync });
});

app.delete("/api/admin/videos/:id", requirePermission("videos.manage"), async (req, res) => {
  const id = req.params.id;
  if (!isSafeRecordId(id)) {
    return res.status(400).json({ success: false, message: "Invalid video ID." });
  }

  const merged = await getMergedLibrary({ includeHidden: true });
  const exists = merged.videos.some((v) => v.ID === id);
  if (!exists) {
    return res.status(404).json({ success: false, message: "Video not found." });
  }

  const store = await getLibraryStore();
  store.addedVideos = store.addedVideos.filter((v) => v.ID !== id);
  if (Object.prototype.hasOwnProperty.call(store.videoOverrides, id)) {
    delete store.videoOverrides[id];
  }
  if (!store.deletedVideoIds.includes(id)) {
    store.deletedVideoIds.push(id);
  }

  await writeJsonFileAtomic(LIBRARY_STORE_PATH, store);

  const sheetSync = await syncChangeToGoogleSheet({
    action: "deleteVideo",
    type: "video",
    id
  });

  res.json({ success: true, id, sheetSync });
});

/* ==========================================
   STATIC FILE GUARD & SPA ROUTING
========================================== */

async function readLocalSermonsFallback() {
  if (!fs.existsSync(SERMON_STORE_PATH) && fs.existsSync(LEGACY_SERMON_STORE_PATH)) {
    const legacy = await readJsonFile(LEGACY_SERMON_STORE_PATH, { sermons: [] });
    if (Array.isArray(legacy.sermons)) {
      await writeJsonFileAtomic(SERMON_STORE_PATH, { sermons: legacy.sermons }).catch(() => {});
      return legacy.sermons;
    }
  }
  const data = await readJsonFile(SERMON_STORE_PATH, { sermons: [] });
  return Array.isArray(data.sermons) ? data.sermons : [];
}

async function writeLocalSermonsFallback(sermons) {
  await writeJsonFileAtomic(SERMON_STORE_PATH, { sermons });
}

function formatSermonForClient(s) {
  return {
    id: s.id,
    title: s.title,
    category: s.category || "General",
    preacher: s.preacher || "",
    description: s.description || "",
    sermonDate: s.sermonDate || "",
    isPublished: Boolean(s.isPublished),
    isFeatured: Boolean(s.isFeatured),
    accessLevel: s.accessLevel || "approved_members",
    sourceType: s.sourceType || "protected_file",
    hasProtectedFile: Boolean(s.videoMeta?.storageKey || s.storageKey),
    streamUrl: s.sourceType === "external_embed" ? "" : `./api/sermons/${encodeURIComponent(s.id)}/stream`,
    externalUrl: s.sourceType === "external_embed" ? s.externalUrl || "" : "",
    audioUrl: s.audioUrl || "",
    mimeType: s.videoMeta?.mimeType || s.mimeType || "video/mp4",
    durationSeconds: Number(s.videoMeta?.durationSeconds || s.durationSeconds) || 0,
    publishedAt: s.publishedAt || null,
    createdAt: s.createdAt || null
  };
}

app.get("/api/sermons", requireAuth, async (req, res) => {
  try {
    const isAdmin = req.auth.user.role === ROLES.SUPER_ADMIN || req.auth.user.role === ROLES.CHURCH_ADMIN;
    if (typeof authStore.listSermons === "function") {
      const items = await authStore.listSermons({
        includeUnpublished: isAdmin && req.query.includeUnpublished === "1",
        memberPk: req.auth.user.id,
        isAdmin
      });
      return res.json({ success: true, engine: "json", sermons: items.map(formatSermonForClient) });
    }
    const all = await readLocalSermonsFallback();
    const filtered = all.filter((s) => {
      if (!isAdmin && !s.isPublished) return false;
      if (!isAdmin && s.accessLevel === "admin_only") return false;
      if (!isAdmin && s.accessLevel === "restricted") {
        return Array.isArray(s.allowedMemberIds) && s.allowedMemberIds.includes(req.auth.user.id);
      }
      return true;
    });
    return res.json({ success: true, engine: "json", sermons: filtered.map(formatSermonForClient) });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to load sermons." });
  }
});

app.get("/api/sermons/:id/stream", requireAuth, async (req, res) => {
  const sermonId = sanitizeText(req.params.id, 80);
  if (!isSafeRecordId(sermonId)) {
    return res.status(400).json({ success: false, message: "Invalid sermon ID." });
  }

  try {
    const user = req.auth.user;
    const isAdmin = user.role === ROLES.SUPER_ADMIN || user.role === ROLES.CHURCH_ADMIN;
    let sermon = null;
    if (typeof authStore.getSermonById === "function") {
      sermon = await authStore.getSermonById(sermonId);
    } else {
      const all = await readLocalSermonsFallback();
      sermon = all.find((s) => s.id === sermonId) || null;
    }

    if (!sermon) {
      return res.status(404).json({ success: false, message: "Sermon not found." });
    }
    if (!sermon.isPublished && !isAdmin) {
      return res.status(403).json({ success: false, message: "This sermon is not currently published." });
    }
    if (!isAdmin) {
      if (typeof authStore.hasMemberSermonAccess === "function") {
        const ok = await authStore.hasMemberSermonAccess(user.id, sermon);
        if (!ok) {
          return res.status(403).json({ success: false, message: "You do not have permission to stream this sermon." });
        }
      } else if (
        sermon.accessLevel === "admin_only" ||
        (sermon.accessLevel === "restricted" &&
          !(Array.isArray(sermon.allowedMemberIds) && sermon.allowedMemberIds.includes(user.id)))
      ) {
        return res.status(403).json({ success: false, message: "You do not have permission to stream this sermon." });
      }
    }

    const storageKey = sermon.videoMeta?.storageKey || sermon.storageKey || "";
    const filePath = resolveSafeProtectedVideoPath(storageKey);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: "Protected video file is not available in storage." });
    }

    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) {
      return res.status(404).json({ success: false, message: "Video file unavailable." });
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = sermon.videoMeta?.mimeType || MIME_BY_EXT[ext] || "video/mp4";
    const fileSize = stat.size;
    const range = req.headers.range;

    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
      if (!match) {
        return res.status(416).set("Content-Range", `bytes */${fileSize}`).end();
      }
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= fileSize) {
        return res.status(416).set("Content-Range", `bytes */${fileSize}`).end();
      }
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Content-Length": end - start + 1,
        "Content-Type": contentType
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      "Content-Length": fileSize,
      "Content-Type": contentType
    });
    fs.createReadStream(filePath).pipe(res);
  } catch {
    return res.status(500).json({ success: false, message: "Unable to stream sermon." });
  }
});

app.post("/api/admin/sermons", requirePermission("videos.manage"), async (req, res) => {
  const title = sanitizeText(req.body?.title || "", 200);
  if (!title) {
    return res.status(400).json({ success: false, message: "Sermon title is required." });
  }
  const storageKey = req.body?.storageKey ? path.basename(String(req.body.storageKey).trim()) : "";
  const accessLevel = ["approved_members", "restricted", "admin_only"].includes(req.body?.accessLevel)
    ? req.body.accessLevel
    : "approved_members";
  const sourceType = req.body?.sourceType === "external_embed" ? "external_embed" : "protected_file";
  const payload = {
    title,
    category: sanitizeText(req.body?.category || "General", 80) || "General",
    preacher: sanitizeText(req.body?.preacher || "", 120),
    description: sanitizeText(req.body?.description || "", 2000),
    sermonDate: sanitizeText(req.body?.sermonDate || "", 40),
    isPublished: req.body?.isPublished !== false,
    isFeatured: Boolean(req.body?.isFeatured),
    accessLevel,
    sourceType,
    externalUrl: sanitizeText(req.body?.externalUrl || "", 500),
    audioUrl: sanitizeText(req.body?.audioUrl || "", 500),
    storageKey,
    mimeType: sanitizeText(req.body?.mimeType || MIME_BY_EXT[path.extname(storageKey).toLowerCase()] || "video/mp4", 80),
    durationSeconds: Number(req.body?.durationSeconds) || 0,
    resolution: sanitizeText(req.body?.resolution || "", 32),
    createdBy: req.auth.user.memberId
  };

  try {
    if (typeof authStore.upsertSermon === "function") {
      const saved = await authStore.upsertSermon(payload);
      return res.status(201).json({ success: true, sermon: formatSermonForClient(saved) });
    }
    const all = await readLocalSermonsFallback();
    const nowIso = new Date().toISOString();
    const entry = {
      id: `srm_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      ...payload,
      videoMeta: storageKey ? { storageKey, mimeType: payload.mimeType, durationSeconds: payload.durationSeconds } : null,
      allowedMemberIds: Array.isArray(req.body?.allowedMemberIds) ? req.body.allowedMemberIds.map(String) : [],
      publishedAt: payload.isPublished ? nowIso : null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    all.unshift(entry);
    await writeLocalSermonsFallback(all);
    return res.status(201).json({ success: true, sermon: formatSermonForClient(entry) });
  } catch {
    return res.status(500).json({ success: false, message: "Could not save sermon metadata." });
  }
});

app.put("/api/admin/sermons/:id", requirePermission("videos.manage"), async (req, res) => {
  const sermonId = sanitizeText(req.params.id, 80);
  if (!isSafeRecordId(sermonId)) {
    return res.status(400).json({ success: false, message: "Invalid sermon ID." });
  }
  try {
    if (typeof authStore.getSermonById === "function" && typeof authStore.upsertSermon === "function") {
      const existing = await authStore.getSermonById(sermonId);
      if (!existing) return res.status(404).json({ success: false, message: "Sermon not found." });
      const updated = await authStore.upsertSermon({
        ...existing,
        id: sermonId,
        title: req.body?.title !== undefined ? req.body.title : existing.title,
        category: req.body?.category !== undefined ? req.body.category : existing.category,
        preacher: req.body?.preacher !== undefined ? req.body.preacher : existing.preacher,
        description: req.body?.description !== undefined ? req.body.description : existing.description,
        sermonDate: req.body?.sermonDate !== undefined ? req.body.sermonDate : existing.sermonDate,
        isPublished: req.body?.isPublished !== undefined ? Boolean(req.body.isPublished) : existing.isPublished,
        isFeatured: req.body?.isFeatured !== undefined ? Boolean(req.body.isFeatured) : existing.isFeatured,
        storageKey: req.body?.storageKey !== undefined ? req.body.storageKey : existing.videoMeta?.storageKey || ""
      });
      return res.json({ success: true, sermon: formatSermonForClient(updated) });
    }
    const all = await readLocalSermonsFallback();
    const idx = all.findIndex((s) => s.id === sermonId);
    if (idx === -1) return res.status(404).json({ success: false, message: "Sermon not found." });
    const prev = all[idx];
    all[idx] = {
      ...prev,
      title: req.body?.title !== undefined ? sanitizeText(req.body.title, 200) : prev.title,
      category: req.body?.category !== undefined ? sanitizeText(req.body.category, 80) : prev.category,
      preacher: req.body?.preacher !== undefined ? sanitizeText(req.body.preacher, 120) : prev.preacher,
      description: req.body?.description !== undefined ? sanitizeText(req.body.description, 2000) : prev.description,
      isPublished: req.body?.isPublished !== undefined ? Boolean(req.body.isPublished) : prev.isPublished,
      isFeatured: req.body?.isFeatured !== undefined ? Boolean(req.body.isFeatured) : prev.isFeatured,
      updatedAt: new Date().toISOString()
    };
    await writeLocalSermonsFallback(all);
    return res.json({ success: true, sermon: formatSermonForClient(all[idx]) });
  } catch {
    return res.status(500).json({ success: false, message: "Could not update sermon." });
  }
});

app.post("/api/admin/sermons/:id/publish", requirePermission("videos.manage"), async (req, res) => {
  const sermonId = sanitizeText(req.params.id, 80);
  if (!isSafeRecordId(sermonId)) return res.status(400).json({ success: false, message: "Invalid sermon ID." });
  if (typeof authStore.setSermonPublished === "function") {
    const updated = await authStore.setSermonPublished(sermonId, true);
    if (!updated) return res.status(404).json({ success: false, message: "Sermon not found." });
    return res.json({ success: true, sermon: formatSermonForClient(updated) });
  }
  const all = await readLocalSermonsFallback();
  const s = all.find((x) => x.id === sermonId);
  if (!s) return res.status(404).json({ success: false, message: "Sermon not found." });
  s.isPublished = true;
  s.publishedAt = s.publishedAt || new Date().toISOString();
  await writeLocalSermonsFallback(all);
  return res.json({ success: true, sermon: formatSermonForClient(s) });
});

app.post("/api/admin/sermons/:id/unpublish", requirePermission("videos.manage"), async (req, res) => {
  const sermonId = sanitizeText(req.params.id, 80);
  if (!isSafeRecordId(sermonId)) return res.status(400).json({ success: false, message: "Invalid sermon ID." });
  if (typeof authStore.setSermonPublished === "function") {
    const updated = await authStore.setSermonPublished(sermonId, false);
    if (!updated) return res.status(404).json({ success: false, message: "Sermon not found." });
    return res.json({ success: true, sermon: formatSermonForClient(updated) });
  }
  const all = await readLocalSermonsFallback();
  const s = all.find((x) => x.id === sermonId);
  if (!s) return res.status(404).json({ success: false, message: "Sermon not found." });
  s.isPublished = false;
  await writeLocalSermonsFallback(all);
  return res.json({ success: true, sermon: formatSermonForClient(s) });
});

app.delete("/api/admin/sermons/:id", requirePermission("videos.manage"), async (req, res) => {
  const sermonId = sanitizeText(req.params.id, 80);
  if (!isSafeRecordId(sermonId)) return res.status(400).json({ success: false, message: "Invalid sermon ID." });
  if (typeof authStore.deleteSermon === "function") {
    const deleted = await authStore.deleteSermon(sermonId);
    if (!deleted) return res.status(404).json({ success: false, message: "Sermon not found." });
    return res.json({ success: true, id: sermonId });
  }
  const all = await readLocalSermonsFallback();
  const target = all.find((x) => x.id === sermonId);
  if (!target) return res.status(404).json({ success: false, message: "Sermon not found." });
  const next = all.filter((x) => x.id !== sermonId);
  await writeLocalSermonsFallback(next);
  const storageKey = target.videoMeta?.storageKey ? path.basename(String(target.videoMeta.storageKey)) : "";
  if (storageKey && !next.some((x) => x.videoMeta?.storageKey === storageKey)) {
    const baseDir = path.resolve(PROTECTED_VIDEO_DIR);
    const fullPath = path.resolve(baseDir, storageKey);
    if (fullPath.startsWith(baseDir + path.sep)) {
      await fsp.unlink(fullPath).catch(() => {});
    }
  }
  return res.json({ success: true, id: sermonId });
});

app.post(
  "/api/admin/sermons/upload",
  requirePermission("videos.manage"),
  (req, res, next) => {
    sermonUpload.single("file")(req, res, (err) => {
      if (err) {
        return res.status(400).json({ success: false, message: err.message || "Invalid video upload." });
      }
      next();
    });
  },
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "Please select a video or audio file to upload." });
    }
    const title = sanitizeText(req.body?.title || path.basename(req.file.originalname || "Sermon"), 200);
    const category = sanitizeText(req.body?.category || "General", 80) || "General";
    const preacher = sanitizeText(req.body?.preacher || "", 120);
    const description = sanitizeText(req.body?.description || "", 2000);
    const isPublished = String(req.body?.isPublished ?? "true").toLowerCase() !== "false";
    const ext = path.extname(req.file.filename).toLowerCase();
    const mimeType = MIME_BY_EXT[ext] || "video/mp4";

    try {
      const all = await readLocalSermonsFallback();
      const nowIso = new Date().toISOString();
      const entry = {
        id: `srm_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        title,
        category,
        preacher,
        description,
        sermonDate: nowIso.slice(0, 10),
        isPublished,
        isFeatured: false,
        accessLevel: "approved_members",
        sourceType: "protected_file",
        externalUrl: "",
        audioUrl: "",
        videoMeta: {
          storageKey: path.basename(req.file.filename),
          mimeType,
          fileSizeBytes: req.file.size,
          durationSeconds: 0
        },
        allowedMemberIds: [],
        createdBy: req.auth.user.memberId,
        publishedAt: isPublished ? nowIso : null,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      all.unshift(entry);
      await writeLocalSermonsFallback(all);
      return res.status(201).json({ success: true, sermon: formatSermonForClient(entry) });
    } catch {
      await fsp.unlink(req.file.path).catch(() => {});
      return res.status(500).json({ success: false, message: "Could not save uploaded sermon." });
    }
  }
);

/* ==========================================
   ANDROID APK UPDATE MANIFEST & RELEASE ADMIN
   ========================================== */

function getManifestDownloadOrigin(req) {
  const proto = isRequestHttps(req) ? "https" : String(req.protocol || "http");
  const rawHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  if (!rawHost || !/^[a-zA-Z0-9.:-]+$/.test(rawHost)) return "";
  return `${proto}://${rawHost}`;
}

app.get("/api/app-update/manifest", async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  try {
    const origin = getManifestDownloadOrigin(req);
    const manifest = await appUpdateStore.getPublicManifest(origin);
    return res.json({ success: true, ...manifest });
  } catch {
    return res.status(500).json({ success: false, message: "Unable to load app update manifest." });
  }
});

app.get("/api/app-update/download/:releaseId", async (req, res) => {
  const releaseId = sanitizeText(req.params.releaseId, 60);
  if (!isSafeRecordId(releaseId)) {
    return res.status(400).json({ success: false, message: "Invalid release ID." });
  }
  try {
    const release = await appUpdateStore.getReleaseById(releaseId);
    if (!release || release.status !== "published") {
      return res.status(404).json({ success: false, message: "APK release not found or not published." });
    }
    const filePath = appUpdateStore.resolveSafeApkPath(release.storageKey);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: "APK file is not available on the server." });
    }
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) {
      return res.status(404).json({ success: false, message: "APK file unavailable." });
    }
    const safeDownloadName = `shalom-tabernacle-v${String(release.versionName || release.versionCode).replace(/[^a-zA-Z0-9._-]/g, "_")}.apk`;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-APK-SHA256", release.sha256);
    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Length", String(stat.size));
    res.setHeader("Content-Disposition", `attachment; filename="${safeDownloadName}"`);
    fs.createReadStream(filePath).pipe(res);
  } catch {
    return res.status(500).json({ success: false, message: "Unable to download APK." });
  }
});

app.get("/api/admin/app-updates", requirePermission("super_admin"), async (_req, res) => {
  try {
    const data = await appUpdateStore.listForAdmin();
    return res.json({ success: true, ...data });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message || "Unable to load APK releases." });
  }
});

app.post(
  "/api/admin/app-updates/upload",
  requirePermission("super_admin"),
  (req, res, next) => {
    apkUpload.single("file")(req, res, (err) => {
      if (err) {
        return res.status(400).json({ success: false, message: err.message || "Invalid APK upload." });
      }
      next();
    });
  },
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "Please select a signed Android .apk file." });
    }

    const tempPath = req.file.path;
    try {
      const storeSnapshot = await appUpdateStore.read();
      const verification = await inspectAndVerifyApk(tempPath, {
        expectedPackageName: EXPECTED_PACKAGE_NAME,
        expectedCertSha256: storeSnapshot.pinnedCertSha256 || ""
      });

      const suppliedVersionName = sanitizeText(req.body?.versionName || "", 40);
      const suppliedVersionCodeRaw = req.body?.versionCode;
      const suppliedVersionCode =
        suppliedVersionCodeRaw !== undefined && String(suppliedVersionCodeRaw).trim() !== ""
          ? Number(suppliedVersionCodeRaw)
          : null;

      // Trust the APK manifest values; reject if admin typed conflicting values
      const finalVersionCode = verification.versionCode ?? suppliedVersionCode;
      if (!Number.isInteger(finalVersionCode) || finalVersionCode < 1) {
        throw new Error("Could not determine a valid integer versionCode from the APK. Enter it explicitly or rebuild with versionCode set.");
      }
      if (
        verification.versionCode !== null &&
        suppliedVersionCode !== null &&
        Number.isInteger(suppliedVersionCode) &&
        suppliedVersionCode !== verification.versionCode
      ) {
        throw new Error(
          `Version code mismatch: APK manifest has ${verification.versionCode}, but form specified ${suppliedVersionCode}.`
        );
      }

      const finalVersionName = verification.versionName || suppliedVersionName;
      if (!finalVersionName) {
        throw new Error("Could not determine versionName from the APK. Please enter the version name.");
      }
      if (
        verification.versionName &&
        suppliedVersionName &&
        suppliedVersionName !== verification.versionName
      ) {
        throw new Error(
          `Version name mismatch: APK manifest has "${verification.versionName}", but form specified "${suppliedVersionName}".`
        );
      }

      const isMandatory = String(req.body?.isMandatory ?? "false").toLowerCase() === "true";
      const publishNow = String(req.body?.publishNow ?? "false").toLowerCase() === "true";
      const minSupportedRaw = req.body?.minSupportedVersionCode;
      const minSupported =
        minSupportedRaw !== undefined && String(minSupportedRaw).trim() !== ""
          ? Number(minSupportedRaw)
          : isMandatory
          ? finalVersionCode
          : storeSnapshot.minimumSupportedVersionCode;

      if (!Number.isInteger(minSupported) || minSupported < 1 || minSupported > finalVersionCode) {
        throw new Error(`Minimum supported version code must be between 1 and ${finalVersionCode}.`);
      }

      const releaseNotes = sanitizeText(req.body?.releaseNotes || "", 4000);

      const saved = await appUpdateStore.createRelease({
        versionName: finalVersionName,
        versionCode: finalVersionCode,
        minSupportedVersionCode: minSupported,
        releaseNotes,
        isMandatory,
        publishNow,
        storageKey: path.basename(req.file.filename),
        originalFilename: req.file.originalname,
        verification,
        uploadedBy: req.auth.user.memberId
      });

      await authStore.mutate((db) => {
        authStore.appendAuditLog(db, {
          actor: req.auth.user,
          action: publishNow ? "apk_release_uploaded_published" : "apk_release_uploaded_draft",
          targetType: "apk_release",
          targetId: saved.id,
          summary: `Uploaded signed APK v${saved.versionName} (build ${saved.versionCode}, ${saved.signingScheme}, SHA-256 ${saved.sha256.slice(0, 12)}...).`
        });
      });

      return res.status(201).json({
        success: true,
        message: publishNow
          ? `Verified and published v${saved.versionName} (build ${saved.versionCode}).`
          : `Verified and saved draft v${saved.versionName} (build ${saved.versionCode}).`,
        release: saved,
        verification
      });
    } catch (err) {
      await fsp.unlink(tempPath).catch(() => {});
      return res.status(400).json({
        success: false,
        message: err.message || "APK verification failed. Upload rejected."
      });
    }
  }
);

app.post("/api/admin/app-updates/:id/publish", requirePermission("super_admin"), async (req, res) => {
  const releaseId = sanitizeText(req.params.id, 60);
  if (!isSafeRecordId(releaseId)) {
    return res.status(400).json({ success: false, message: "Invalid release ID." });
  }
  try {
    const published = await appUpdateStore.publishRelease(releaseId);
    await authStore.mutate((db) => {
      authStore.appendAuditLog(db, {
        actor: req.auth.user,
        action: "apk_release_published",
        targetType: "apk_release",
        targetId: published.id,
        summary: `Published APK v${published.versionName} (build ${published.versionCode}, mandatory=${published.isMandatory}).`
      });
    });
    return res.json({
      success: true,
      message: `Published v${published.versionName} (build ${published.versionCode}).`,
      release: published
    });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message || "Could not publish release." });
  }
});

app.post("/api/admin/app-updates/:id/rollback", requirePermission("super_admin"), async (req, res) => {
  const releaseId = sanitizeText(req.params.id, 60);
  if (!isSafeRecordId(releaseId)) {
    return res.status(400).json({ success: false, message: "Invalid release ID." });
  }
  try {
    const target = await appUpdateStore.rollbackToRelease(releaseId);
    await authStore.mutate((db) => {
      authStore.appendAuditLog(db, {
        actor: req.auth.user,
        action: "apk_release_rollback",
        targetType: "apk_release",
        targetId: target.id,
        summary: `Rolled back active APK release to v${target.versionName} (build ${target.versionCode}).`
      });
    });
    return res.json({
      success: true,
      message: `Rolled back active release to v${target.versionName} (build ${target.versionCode}).`,
      release: target
    });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message || "Could not roll back release." });
  }
});

app.put("/api/admin/app-updates/policy", requirePermission("super_admin"), async (req, res) => {
  try {
    const updated = await appUpdateStore.updatePolicy({
      minimumSupportedVersionCode: req.body?.minimumSupportedVersionCode,
      pinnedCertSha256: req.body?.pinnedCertSha256
    });
    await authStore.mutate((db) => {
      authStore.appendAuditLog(db, {
        actor: req.auth.user,
        action: "apk_update_policy_updated",
        targetType: "apk_policy",
        targetId: EXPECTED_PACKAGE_NAME,
        summary: `Updated APK policy: minSupportedVersionCode=${updated.minimumSupportedVersionCode}.`
      });
    });
    return res.json({ success: true, message: "Update policy saved.", policy: updated });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message || "Could not save policy." });
  }
});

app.put("/api/admin/app-updates/:id", requirePermission("super_admin"), async (req, res) => {
  const releaseId = sanitizeText(req.params.id, 60);
  if (!isSafeRecordId(releaseId)) {
    return res.status(400).json({ success: false, message: "Invalid release ID." });
  }
  try {
    const updated = await appUpdateStore.updateReleaseMetadata(releaseId, {
      releaseNotes: req.body?.releaseNotes,
      isMandatory: req.body?.isMandatory,
      minSupportedVersionCode: req.body?.minSupportedVersionCode
    });
    await authStore.mutate((db) => {
      authStore.appendAuditLog(db, {
        actor: req.auth.user,
        action: "apk_release_updated",
        targetType: "apk_release",
        targetId: updated.id,
        summary: `Updated release v${updated.versionName} (mandatory=${updated.isMandatory}, minSupported=${updated.minSupportedVersionCode}).`
      });
    });
    return res.json({ success: true, message: "Release updated.", release: updated });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message || "Could not update release." });
  }
});

app.delete("/api/admin/app-updates/:id", requirePermission("super_admin"), async (req, res) => {
  const releaseId = sanitizeText(req.params.id, 60);
  if (!isSafeRecordId(releaseId)) {
    return res.status(400).json({ success: false, message: "Invalid release ID." });
  }
  try {
    const deleted = await appUpdateStore.deleteRelease(releaseId);
    await authStore.mutate((db) => {
      authStore.appendAuditLog(db, {
        actor: req.auth.user,
        action: "apk_release_deleted",
        targetType: "apk_release",
        targetId: deleted.id,
        summary: `Deleted APK release v${deleted.versionName} (build ${deleted.versionCode}).`
      });
    });
    return res.json({ success: true, message: `Deleted v${deleted.versionName}.` });
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message || "Could not delete release." });
  }
});

const PRIVATE_PATHS = new Set([
  "/server.js",
  "/server-config.js",
  "/auth-store.js",
  "/apk-verifier.js",
  "/app-update-store.js",
  "/package.json",
  "/package-lock.json",
  "/bun.lock",
  "/metadata.json",
  "/readme.md",
  "/json_deployment_guide.md",
  "/caddyfile.example"
]);

app.use((req, res, next) => {
  const lowerPath = req.path.toLowerCase();
  if (
    lowerPath.startsWith("/.data") ||
    lowerPath.startsWith("/data") ||
    lowerPath.startsWith("/protected-videos") ||
    lowerPath.startsWith("/protected-apks") ||
    lowerPath.startsWith("/backups") ||
    lowerPath.startsWith("/db") ||
    lowerPath.startsWith("/scripts") ||
    lowerPath.startsWith("/src") ||
    lowerPath.startsWith("/.git") ||
    lowerPath.startsWith("/.env") ||
    PRIVATE_PATHS.has(lowerPath)
  ) {
    return res.status(404).send("Not found");
  }
  next();
});

app.get("/admin", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(__dirname, "index.html"));
});

app.use(express.static(__dirname, { extensions: ["html"], dotfiles: "ignore" }));

app.use((_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

authStore
  .init()
  .then(() => {
    app.listen(PORT, HOST, () => {
      console.log(`Shalom Tabernacle server listening on http://${HOST}:${PORT}`);
      getMergedLibrary({ includeHidden: false }).catch(() => {});
    });
  })
  .catch((err) => {
    console.error("Failed to initialize auth store:", err);
    process.exit(1);
  });
