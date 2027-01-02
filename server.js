import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import {
  ACCESS_TOKEN_TTL_MS,
  ROLES,
  createSimpleAuthStore,
  sanitizeDisplayName,
  toPublicSessionUser,
  validatePasswordStrength
} from "./auth-store.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const UPSTREAM_BASE_URL =
  "https://script.google.com/macros/s/AKfycby_Lxcf0X0bDVZF6hqKcl42YB8AelRc8EoFENbz1D61LaJ9UxZHeqiu7jNtJosgtx05/exec";
const UPSTREAM_API_URL = `${UPSTREAM_BASE_URL}?action=publicData`;
const UPSTREAM_CACHE_MS = 60 * 1000;

const DATA_DIR = path.join(__dirname, ".data");
const LIBRARY_STORE_PATH = path.join(DATA_DIR, "library-store.json");
const LIVE_SETTINGS_PATH = path.join(DATA_DIR, "live-settings.json");

const TOKEN_TTL_MS = ACCESS_TOKEN_TTL_MS;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 15;
const ADMIN_RATE_LIMIT_MAX_ATTEMPTS = 10;
const REFRESH_COOKIE_NAME = "shalom_rt";

const DEFAULT_ALLOWED_ORIGINS = [
  "https://abhishekpathaboyina2007-png.github.io",
  "https://localhost",
  "http://localhost",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "capacitor://localhost"
];

function normalizeOrigin(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "*") return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "capacitor:") {
      return `${parsed.protocol}//${parsed.host}`.toLowerCase();
    }
    return "";
  } catch {
    return "";
  }
}

function buildAllowedOriginsSet() {
  const set = new Set();
  for (const origin of DEFAULT_ALLOWED_ORIGINS) {
    const norm = normalizeOrigin(origin);
    if (norm) set.add(norm);
  }
  const extra = String(process.env.ALLOWED_ORIGINS || "");
  for (const part of extra.split(",")) {
    const norm = normalizeOrigin(part);
    if (norm) set.add(norm);
  }
  return set;
}

const ALLOWED_ORIGINS = buildAllowedOriginsSet();

const loginAttemptMap = new Map();

let upstreamCache = {
  fetchedAt: 0,
  videos: [],
  playlists: [],
  sections: []
};
let upstreamPromise = null;

app.set("trust proxy", true);
app.disable("x-powered-by");
const defaultJsonParser = express.json({ limit: "256kb" });
const gasProxyJsonParser = express.json({ limit: "4mb" });
app.use((req, res, next) => {
  if (req.path === "/api/gas-proxy") {
    return gasProxyJsonParser(req, res, next);
  }
  return defaultJsonParser(req, res, next);
});

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");

  const requestOrigin = normalizeOrigin(req.headers.origin);
  if (requestOrigin && ALLOWED_ORIGINS.has(requestOrigin)) {
    res.setHeader("Access-Control-Allow-Origin", requestOrigin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With");
    res.setHeader("Access-Control-Max-Age", "600");
  }

  if (req.method === "OPTIONS" && req.path.startsWith("/api/")) {
    if (requestOrigin && ALLOWED_ORIGINS.has(requestOrigin)) {
      return res.status(204).end();
    }
    return res.status(403).json({ success: false, message: "Origin not allowed." });
  }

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
    libraryVersion: 1,
    updatedAt: new Date().toISOString(),
    addedVideos: [],
    videoOverrides: {},
    deletedVideoIds: [],
    customSections: [],
    sectionOverrides: {},
    deletedSectionIds: []
  };
}

async function getLibraryStore() {
  const store = await readJsonFile(LIBRARY_STORE_PATH, emptyLibraryStore());
  const ver = Number(store.libraryVersion);
  return {
    libraryVersion: Number.isInteger(ver) && ver >= 1 ? ver : 1,
    updatedAt: typeof store.updatedAt === "string" ? store.updatedAt : "",
    addedVideos: Array.isArray(store.addedVideos) ? store.addedVideos : [],
    videoOverrides:
      store.videoOverrides && typeof store.videoOverrides === "object" && !Array.isArray(store.videoOverrides)
        ? store.videoOverrides
        : {},
    deletedVideoIds: Array.isArray(store.deletedVideoIds) ? store.deletedVideoIds : [],
    customSections: Array.isArray(store.customSections) ? store.customSections : [],
    sectionOverrides:
      store.sectionOverrides && typeof store.sectionOverrides === "object" && !Array.isArray(store.sectionOverrides)
        ? store.sectionOverrides
        : {},
    deletedSectionIds: Array.isArray(store.deletedSectionIds) ? store.deletedSectionIds : []
  };
}

async function saveLibraryStoreWithBump(store) {
  const next = {
    ...store,
    libraryVersion: (Number.isInteger(Number(store.libraryVersion)) ? Number(store.libraryVersion) : 1) + 1,
    updatedAt: new Date().toISOString()
  };
  await writeJsonFileAtomic(LIBRARY_STORE_PATH, next);
  return next;
}

/* ==========================================
   SERVICES & LIVE BROADCAST SETTINGS
========================================== */

const DAY_SHORT_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function formatTime12hCompact(hhmm) {
  const [hStr, mStr] = String(hhmm || "09:30").split(":");
  let h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return "9:30 AM";
  const period = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, "0")} ${period}`;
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
  } else if (!Number.isInteger(day) || day < 0 || day > 6) {
    day = 0;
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
   SIMPLE UNIVERSAL-PASSWORD & ADMIN AUTH
========================================== */

function getEnvViewerPassword() {
  const value = process.env.VIEWER_PASSWORD;
  return typeof value === "string" ? value.trim() : "";
}

function getEnvAdminPassword() {
  const value = process.env.ADMIN_PASSWORD;
  return typeof value === "string" ? value.trim() : "";
}

function getEnvSessionSecret() {
  const value = process.env.SESSION_SECRET;
  return typeof value === "string" ? value.trim() : "";
}

const authStore = createSimpleAuthStore({
  dataDir: DATA_DIR,
  getEnvViewerPassword,
  getEnvAdminPassword,
  getEnvSessionSecret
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

  const originRaw = String(req.headers.origin || "").trim();
  const originNorm = normalizeOrigin(originRaw);
  if (originNorm && ALLOWED_ORIGINS.has(originNorm)) {
    return true;
  }

  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  if (originRaw && host) {
    try {
      if (new URL(originRaw).host === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

function signAccessToken(session) {
  const secret = authStore.getSessionSecret();
  const now = Date.now();
  const payload = {
    sid: session.sessionId,
    role: session.role === ROLES.ADMIN ? ROLES.ADMIN : ROLES.VIEWER,
    name: sanitizeDisplayName(session.displayName),
    jti: session.accessJti,
    iat: now,
    exp: now + TOKEN_TTL_MS
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigB64 = crypto
    .createHmac("sha256", secret)
    .update(payloadB64)
    .digest("base64url");
  return `${payloadB64}.${sigB64}`;
}

function decodeAndVerifyAccessToken(authHeader) {
  if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const secret = authStore.getSessionSecret();
  if (!secret) return null;

  const token = authHeader.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac("sha256", secret)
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
      typeof payload.sid !== "string" ||
      typeof payload.exp !== "number" ||
      Date.now() > payload.exp ||
      (payload.role !== ROLES.ADMIN && payload.role !== ROLES.VIEWER)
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

  const session = await authStore.findActiveSessionById(payload.sid);
  if (!session) {
    return {
      error: "SESSION_REVOKED",
      status: 401,
      message: "Your session has ended. Please sign in again."
    };
  }
  // Reject token if role or accessJti no longer matches server-side session
  if (session.role !== payload.role || (payload.jti && session.accessJti && payload.jti !== session.accessJti)) {
    return {
      error: "SESSION_REVOKED",
      status: 401,
      message: "Your session is no longer valid. Please sign in again."
    };
  }

  if (!session.lastActivityAt || Date.now() - new Date(session.lastActivityAt).getTime() > 120000) {
    authStore.touchSessionActivity(session.sessionId);
  }

  return { payload, session };
}

async function requireAuth(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const resolved = await resolveActiveSession(req);
    if (!resolved) {
      return res.status(401).json({
        success: false,
        code: "AUTH_REQUIRED",
        message: "Please sign in with your name and password."
      });
    }
    if (resolved.error) {
      return res.status(resolved.status || 401).json({
        success: false,
        code: resolved.error,
        message: resolved.message
      });
    }
    req.auth = {
      session: resolved.session,
      user: toPublicSessionUser(resolved.session),
      tokenPayload: resolved.payload
    };
    next();
  } catch {
    return res.status(500).json({ success: false, message: "Authentication check failed." });
  }
}

async function requireAdminAuth(req, res, next) {
  await requireAuth(req, res, () => {
    if (req.auth?.session?.role !== ROLES.ADMIN) {
      return res.status(403).json({
        success: false,
        code: "FORBIDDEN",
        message: "Admin login is required to perform this action."
      });
    }
    next();
  });
}

function getClientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || "unknown").slice(0, 64);
}

function checkRateLimitFactory(prefix, maxAttempts) {
  return (req, res, next) => {
    const key = `${prefix}:${getClientIp(req)}`;
    const now = Date.now();
    const entry = loginAttemptMap.get(key);
    if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
      loginAttemptMap.set(key, { windowStart: now, count: 1 });
      return next();
    }
    entry.count += 1;
    if (entry.count > maxAttempts) {
      return res.status(429).json({
        success: false,
        code: "RATE_LIMITED",
        message: "Too many sign-in attempts. Please wait a few minutes and try again."
      });
    }
    return next();
  };
}

const checkViewerRateLimit = checkRateLimitFactory("viewer", RATE_LIMIT_MAX_ATTEMPTS);
const checkAdminRateLimit = checkRateLimitFactory("admin", ADMIN_RATE_LIMIT_MAX_ATTEMPTS);

function clearRateLimitFor(prefix, req) {
  loginAttemptMap.delete(`${prefix}:${getClientIp(req)}`);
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

function normalizeSectionVideoIds(raw) {
  let arr = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) arr = parsed;
      } catch {
        arr = trimmed.split(",");
      }
    } else if (trimmed) {
      arr = trimmed.split(",");
    }
  }

  const out = [];
  const seen = new Set();
  for (const item of arr) {
    const clean = typeof item === "string" ? item.trim() : String(item || "").trim();
    if (!clean || !isSafeRecordId(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 100) break;
  }
  return out;
}

function validateSectionPayload(body) {
  if (!body || typeof body !== "object") {
    return { error: "Invalid section payload." };
  }
  const title = sanitizeShortText(body.Title || body.title, 120);
  if (!title) {
    return { error: "Section title is required." };
  }
  const subtitle = sanitizeShortText(body.Subtitle || body.subtitle, 80);
  const description = sanitizeShortText(body.Description || body.description, 300);
  const categoryFilter = sanitizeShortText(body.Category_Filter || body.categoryFilter || body.Category, 80);
  const videoIds = normalizeSectionVideoIds(
    body.Video_IDs !== undefined ? body.Video_IDs : body.videoIds
  );

  if (!videoIds.length && !categoryFilter) {
    return { error: "Please select at least one video or choose an auto-include category for this section." };
  }

  const rawLayout = String(body.Layout || body.layout || "row").trim().toLowerCase();
  const layout = rawLayout === "grid" ? "grid" : "row";

  const parsedOrder = Number(body.Order !== undefined ? body.Order : body.order);
  const order = Number.isFinite(parsedOrder)
    ? Math.max(0, Math.min(999, Math.round(parsedOrder)))
    : 0;

  return {
    data: {
      Title: title,
      Subtitle: subtitle,
      Description: description,
      Video_IDs: videoIds,
      Category_Filter: categoryFilter,
      Layout: layout,
      Order: order,
      Date_Added: sanitizeShortText(body.Date_Added, 40) || new Date().toISOString().slice(0, 10),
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
  const hasItems =
    upstreamCache.videos.length > 0 ||
    upstreamCache.playlists.length > 0 ||
    upstreamCache.sections.length > 0;
  if (!forceRefresh && hasItems && upstreamCache.fetchedAt > 0 && now - upstreamCache.fetchedAt < UPSTREAM_CACHE_MS) {
    return upstreamCache;
  }

  if (upstreamPromise && !forceRefresh) {
    return upstreamPromise;
  }

  upstreamPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(getSheetsReadUrl(), { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json && json.success) {
        const rawSections = Array.isArray(json.sections)
          ? json.sections
          : Array.isArray(json.customSections)
          ? json.customSections
          : [];
        upstreamCache = {
          fetchedAt: Date.now(),
          videos: Array.isArray(json.videos) ? json.videos : [],
          playlists: Array.isArray(json.playlists) ? json.playlists : [],
          sections: rawSections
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

function normalizeSectionRecord(raw, id, source) {
  const videoIds = normalizeSectionVideoIds(
    raw?.Video_IDs !== undefined ? raw.Video_IDs : raw?.videoIds
  );
  const parsedOrder = Number(raw?.Order !== undefined ? raw.Order : raw?.order);
  return {
    ID: id,
    Title: sanitizeShortText(raw?.Title || raw?.title || "", 120),
    Subtitle: sanitizeShortText(raw?.Subtitle || raw?.subtitle || "", 80),
    Description: sanitizeShortText(raw?.Description || raw?.description || "", 300),
    Video_IDs: videoIds,
    Category_Filter: sanitizeShortText(raw?.Category_Filter || raw?.categoryFilter || raw?.Category || "", 80),
    Layout: String(raw?.Layout || raw?.layout || "row").trim().toLowerCase() === "grid" ? "grid" : "row",
    Order: Number.isFinite(parsedOrder) ? parsedOrder : 0,
    Date_Added: sanitizeShortText(raw?.Date_Added || raw?.Date || "", 40),
    Visible: raw?.Visible === undefined ? true : Boolean(raw.Visible && String(raw.Visible).toLowerCase() !== "false"),
    _source: source
  };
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

  const deletedSectionSet = new Set(store.deletedSectionIds);
  const mergedSections = [];
  const seenSectionIds = new Set();

  for (const customSec of store.customSections) {
    const id = resolveItemId(customSec, "sec", mergedSections.length);
    if (deletedSectionSet.has(id) || seenSectionIds.has(id)) continue;
    seenSectionIds.add(id);
    const override = Object.prototype.hasOwnProperty.call(store.sectionOverrides, id)
      ? store.sectionOverrides[id]
      : null;
    const item = normalizeSectionRecord({ ...customSec, ...(override || {}) }, id, "custom");
    if (!item.Title) continue;
    if (includeHidden || item.Visible !== false) {
      mergedSections.push(item);
    }
  }

  const upstreamSections = Array.isArray(upstream.sections) ? upstream.sections : [];
  upstreamSections.forEach((raw, idx) => {
    const id = resolveItemId(raw, "upsec", idx);
    if (deletedSectionSet.has(id) || seenSectionIds.has(id)) return;
    seenSectionIds.add(id);
    const override = Object.prototype.hasOwnProperty.call(store.sectionOverrides, id)
      ? store.sectionOverrides[id]
      : null;
    const item = normalizeSectionRecord({ ...raw, ...(override || {}) }, id, "sheets");
    if (!item.Title) return;
    if (includeHidden || item.Visible !== false) {
      mergedSections.push(item);
    }
  });

  mergedSections.sort((a, b) => (a.Order ?? 0) - (b.Order ?? 0));

  return {
    videos: mergedVideos,
    playlists: Array.isArray(upstream.playlists) ? upstream.playlists : [],
    sections: mergedSections,
    libraryVersion: store.libraryVersion,
    updatedAt: store.updatedAt
  };
}

/* ==========================================
   HEALTH & PUBLIC AUTH ENDPOINTS
========================================== */

app.get("/api/health", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ ok: true, service: "shalom-tabernacle-backend" });
});

app.get("/api/public-library", async (req, res) => {
  res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
  try {
    const wantsRefresh = req.query.refresh === "1" && Date.now() - upstreamCache.fetchedAt > 10000;
    const library = await getMergedLibrary({ includeHidden: false, forceRefresh: wantsRefresh });
    res.json({
      success: true,
      libraryVersion: library.libraryVersion,
      updatedAt: library.updatedAt,
      videos: library.videos.map(({ _source, ...rest }) => rest),
      playlists: Array.isArray(library.playlists) ? library.playlists : [],
      sections: Array.isArray(library.sections) ? library.sections.map(({ _source, ...rest }) => rest) : []
    });
  } catch {
    res.status(503).json({ success: false, message: "Unable to load library right now." });
  }
});

app.post(["/api/auth/register", "/api/register", "/api/signup"], (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  return res.status(403).json({
    success: false,
    code: "PUBLIC_REGISTRATION_DISABLED",
    message: "Individual accounts and registration are not used. Sign in with your name and the universal password."
  });
});

app.get("/api/auth/status", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const [viewerConfigured, adminConfigured, resolved] = await Promise.all([
    authStore.isViewerConfigured(),
    authStore.isAdminConfigured(),
    resolveActiveSession(req)
  ]);

  const authenticated = Boolean(resolved && !resolved.error);
  res.json({
    success: true,
    configured: viewerConfigured,
    viewerPasswordConfigured: viewerConfigured,
    viewerEnvManaged: authStore.isViewerEnvManaged(),
    adminConfigured,
    adminEnvManaged: authStore.isAdminEnvManaged(),
    authenticated,
    user: authenticated ? toPublicSessionUser(resolved.session) : null
  });
});

app.post("/api/auth/login", checkViewerRateLimit, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const displayName = sanitizeDisplayName(req.body?.name || req.body?.displayName || "");
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const rememberMe = Boolean(req.body?.rememberMe);

  if (!displayName) {
    return res.status(400).json({
      success: false,
      message: "Please enter your name."
    });
  }
  if (!password) {
    return res.status(400).json({
      success: false,
      message: "Please enter the universal password."
    });
  }

  const viewerConfigured = await authStore.isViewerConfigured();
  if (!viewerConfigured) {
    return res.status(503).json({
      success: false,
      code: "VIEWER_PASSWORD_NOT_CONFIGURED",
      message: "The universal viewer password has not been set yet. Please ask the Pastor / Admin to configure it."
    });
  }

  const passwordValid = await authStore.verifyViewerPassword(password);
  if (!passwordValid) {
    return res.status(401).json({
      success: false,
      code: "INVALID_CREDENTIALS",
      message: "Incorrect password. Please try again."
    });
  }

  clearRateLimitFor("viewer", req);

  // Regular login ALWAYS creates a viewer session regardless of the display name entered.
  const issued = await authStore.createSession({
    role: ROLES.VIEWER,
    displayName,
    rememberMe,
    userAgent: req.headers["user-agent"] || ""
  });

  const accessToken = signAccessToken(issued.session);
  setRefreshCookie(req, res, issued.refreshToken, issued.refreshTtl);

  return res.json({
    success: true,
    accessToken,
    token: accessToken,
    user: toPublicSessionUser(issued.session)
  });
});

app.post("/api/auth/refresh", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!verifyCookieCsrf(req)) {
    return res.status(403).json({ success: false, message: "CSRF verification failed." });
  }
  const cookies = parseCookies(req.headers.cookie);
  const refreshToken = cookies[REFRESH_COOKIE_NAME] || "";
  if (!refreshToken) {
    return res.status(401).json({ success: false, code: "NO_REFRESH_TOKEN", message: "Please sign in." });
  }

  const rotated = await authStore.rotateSessionByRefreshToken(refreshToken);
  if (!rotated) {
    clearRefreshCookie(req, res);
    return res.status(401).json({
      success: false,
      code: "SESSION_EXPIRED",
      message: "Your session has expired. Please sign in again."
    });
  }

  const accessToken = signAccessToken(rotated.session);
  setRefreshCookie(req, res, rotated.refreshToken, rotated.refreshTtl);
  return res.json({
    success: true,
    accessToken,
    token: accessToken,
    user: toPublicSessionUser(rotated.session)
  });
});

app.post("/api/auth/logout", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!verifyCookieCsrf(req)) {
    return res.status(403).json({ success: false, message: "CSRF verification failed." });
  }
  const payload = decodeAndVerifyAccessToken(req.headers.authorization);
  const cookies = parseCookies(req.headers.cookie);
  const refreshToken = cookies[REFRESH_COOKIE_NAME] || "";

  if (payload?.sid) {
    await authStore.revokeSessionById(payload.sid, "logout");
  }
  if (refreshToken) {
    await authStore.revokeSessionByRefreshToken(refreshToken, "logout");
  }

  clearRefreshCookie(req, res);
  return res.json({ success: true });
});

app.get("/api/me", requireAuth, (req, res) => {
  return res.json({
    success: true,
    user: req.auth.user
  });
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
      libraryVersion: library.libraryVersion,
      updatedAt: library.updatedAt,
      videos: library.videos.map(({ _source, ...rest }) => rest),
      playlists: Array.isArray(library.playlists) ? library.playlists : [],
      sections: Array.isArray(library.sections) ? library.sections.map(({ _source, ...rest }) => rest) : []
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
      updatedAt: settings.updatedAt,
      serverTime: Date.now()
    });
  } catch {
    res.status(500).json({ success: false, message: "Unable to retrieve live stream status." });
  }
});

/* ==========================================
   SEPARATE PROTECTED ADMIN AUTH ROUTES
========================================== */

app.get("/api/admin/status", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const [adminConfigured, viewerConfigured, resolved] = await Promise.all([
    authStore.isAdminConfigured(),
    authStore.isViewerConfigured(),
    resolveActiveSession(req)
  ]);

  const isAdminSession = Boolean(resolved && !resolved.error && resolved.session.role === ROLES.ADMIN);

  res.json({
    success: true,
    configured: adminConfigured,
    needsSetup: !adminConfigured,
    envManaged: authStore.isAdminEnvManaged(),
    viewerPasswordConfigured: viewerConfigured,
    viewerEnvManaged: authStore.isViewerEnvManaged(),
    authenticated: isAdminSession,
    user: isAdminSession ? toPublicSessionUser(resolved.session) : null
  });
});

app.post("/api/admin/setup", checkAdminRateLimit, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const pwErr = validatePasswordStrength(password, { minLength: 8, label: "Admin password" });
  if (pwErr) {
    return res.status(400).json({ success: false, message: pwErr });
  }

  const claim = await authStore.claimInitialAdminPassword(password);
  if (claim.alreadyClaimed) {
    return res.status(403).json({
      success: false,
      message: "Admin password is already configured. Please sign in."
    });
  }

  clearRateLimitFor("admin", req);

  const issued = await authStore.createSession({
    role: ROLES.ADMIN,
    displayName: "Pastor / Admin",
    rememberMe: false,
    userAgent: req.headers["user-agent"] || ""
  });
  const accessToken = signAccessToken(issued.session);
  setRefreshCookie(req, res, issued.refreshToken, issued.refreshTtl);

  return res.status(201).json({
    success: true,
    accessToken,
    token: accessToken,
    user: toPublicSessionUser(issued.session),
    message: "Admin password created."
  });
});

app.post("/api/admin/login", checkAdminRateLimit, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const rememberMe = Boolean(req.body?.rememberMe);

  const adminConfigured = await authStore.isAdminConfigured();
  if (!adminConfigured) {
    return res.status(409).json({
      success: false,
      needsSetup: true,
      message: "Please create the Admin password first."
    });
  }

  if (!password) {
    return res.status(400).json({
      success: false,
      message: "Please enter the Admin password."
    });
  }

  const valid = await authStore.verifyAdminPassword(password);
  if (!valid) {
    return res.status(401).json({
      success: false,
      code: "INVALID_ADMIN_CREDENTIALS",
      message: "Incorrect Admin password. Please try again."
    });
  }

  clearRateLimitFor("admin", req);

  const issued = await authStore.createSession({
    role: ROLES.ADMIN,
    displayName: "Pastor / Admin",
    rememberMe,
    userAgent: req.headers["user-agent"] || ""
  });
  const accessToken = signAccessToken(issued.session);
  setRefreshCookie(req, res, issued.refreshToken, issued.refreshTtl);

  return res.json({
    success: true,
    accessToken,
    token: accessToken,
    user: toPublicSessionUser(issued.session)
  });
});

app.post("/api/admin/logout", requireAdminAuth, async (req, res) => {
  await authStore.revokeSessionById(req.auth.session.sessionId, "admin_logout");
  clearRefreshCookie(req, res);
  return res.json({ success: true });
});

app.post("/api/admin/change-password", requireAdminAuth, async (req, res) => {
  if (authStore.isAdminEnvManaged()) {
    return res.status(403).json({
      success: false,
      message: "Admin password is managed by the ADMIN_PASSWORD environment variable on the server."
    });
  }
  const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
  const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";

  const currentValid = await authStore.verifyAdminPassword(currentPassword);
  if (!currentValid) {
    return res.status(401).json({ success: false, message: "Current Admin password is incorrect." });
  }
  const pwErr = validatePasswordStrength(newPassword, { minLength: 8, label: "New Admin password" });
  if (pwErr) {
    return res.status(400).json({ success: false, message: pwErr });
  }

  await authStore.setAdminPassword(newPassword);
  await authStore.revokeSessionsByRole(ROLES.ADMIN, "admin_password_changed", req.auth.session.sessionId);

  const accessToken = signAccessToken(req.auth.session);
  return res.json({
    success: true,
    accessToken,
    token: accessToken,
    message: "Admin password updated successfully."
  });
});

app.post("/api/admin/viewer-password", requireAdminAuth, async (req, res) => {
  if (authStore.isViewerEnvManaged()) {
    return res.status(403).json({
      success: false,
      message: "Universal viewer password is managed by the VIEWER_PASSWORD environment variable on the server."
    });
  }
  const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
  const logoutViewers = req.body?.logoutViewers !== false;

  const pwErr = validatePasswordStrength(newPassword, { minLength: 6, label: "Universal viewer password" });
  if (pwErr) {
    return res.status(400).json({ success: false, message: pwErr });
  }

  await authStore.setViewerPassword(newPassword);
  let revokedSessions = 0;
  if (logoutViewers) {
    revokedSessions = await authStore.revokeSessionsByRole(ROLES.VIEWER, "viewer_password_changed");
  }

  return res.json({
    success: true,
    viewerPasswordConfigured: true,
    revokedSessions,
    message: logoutViewers
      ? `Universal viewer password updated. ${revokedSessions} active viewer session(s) signed out.`
      : "Universal viewer password updated."
  });
});

/* ==========================================
   ADMIN LIVE, SERVICES & VIDEO LIBRARY
========================================== */

app.post("/api/admin/live-status", requireAdminAuth, async (req, res) => {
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

app.post("/api/admin/services", requireAdminAuth, async (req, res) => {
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

app.put("/api/admin/services/:id", requireAdminAuth, async (req, res) => {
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

app.delete("/api/admin/services/:id", requireAdminAuth, async (req, res) => {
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

app.post("/api/admin/services/reset", requireAdminAuth, async (_req, res) => {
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

app.get("/api/admin/sheet-sync", requireAdminAuth, (_req, res) => {
  const cfg = getSheetsSyncConfig();
  res.json({
    success: true,
    configured: cfg.configured,
    syncUrl: cfg.syncUrl
  });
});

app.get("/api/admin/library", requireAdminAuth, async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === "1";
    const library = await getMergedLibrary({ includeHidden: true, forceRefresh });
    res.json({
      success: true,
      libraryVersion: library.libraryVersion,
      updatedAt: library.updatedAt,
      videos: library.videos,
      playlists: Array.isArray(library.playlists) ? library.playlists : [],
      sections: Array.isArray(library.sections) ? library.sections : []
    });
  } catch {
    res.status(500).json({ success: false, message: "Unable to load admin library." });
  }
});

app.post("/api/admin/videos", requireAdminAuth, async (req, res) => {
  const checked = validateVideoPayload(req.body);
  if (checked.error) {
    return res.status(400).json({ success: false, message: checked.error });
  }

  const store = await getLibraryStore();
  const id = `vid_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const entry = { ID: id, ...checked.data };

  store.addedVideos.unshift(entry);
  const savedStore = await saveLibraryStoreWithBump(store);

  const sheetSync = await syncChangeToGoogleSheet({
    action: "upsertVideo",
    type: "video",
    id,
    item: entry
  });

  res.status(201).json({
    success: true,
    video: entry,
    libraryVersion: savedStore.libraryVersion,
    updatedAt: savedStore.updatedAt,
    sheetSync
  });
});

app.put("/api/admin/videos/:id", requireAdminAuth, async (req, res) => {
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
    Audio_URL:
      req.body?.Audio_URL !== undefined
        ? req.body.Audio_URL
        : existing.Audio_URL || existing.AudioUrl || existing.MP3_URL || "",
    Category: req.body?.Category !== undefined ? req.body.Category : existing.Category,
    Preacher: req.body?.Preacher !== undefined ? req.body.Preacher : existing.Preacher,
    Description: req.body?.Description !== undefined ? req.body.Description : existing.Description,
    Date_Added:
      req.body?.Date_Added !== undefined
        ? req.body.Date_Added
        : existing.Date_Added || existing.Date,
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

  const savedStore = await saveLibraryStoreWithBump(store);

  const sheetSync = await syncChangeToGoogleSheet({
    action: "upsertVideo",
    type: "video",
    id,
    item: entry
  });

  res.json({
    success: true,
    video: entry,
    libraryVersion: savedStore.libraryVersion,
    updatedAt: savedStore.updatedAt,
    sheetSync
  });
});

app.delete("/api/admin/videos/:id", requireAdminAuth, async (req, res) => {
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

  const savedStore = await saveLibraryStoreWithBump(store);

  const sheetSync = await syncChangeToGoogleSheet({
    action: "deleteVideo",
    type: "video",
    id
  });

  res.json({
    success: true,
    id,
    libraryVersion: savedStore.libraryVersion,
    updatedAt: savedStore.updatedAt,
    sheetSync
  });
});

app.post("/api/admin/sections", requireAdminAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const store = await getLibraryStore();
  const body = req.body && typeof req.body === "object" ? { ...req.body } : {};
  if (body.Order === undefined && body.order === undefined) {
    body.Order = store.customSections.length + 1;
  }
  const checked = validateSectionPayload(body);
  if (checked.error) {
    return res.status(400).json({ success: false, message: checked.error });
  }

  if (store.customSections.length >= 24) {
    return res.status(400).json({
      success: false,
      message: "Maximum of 24 custom sections reached. Please edit or remove one first."
    });
  }

  const id = `sec_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const entry = { ID: id, ...checked.data };

  store.customSections.push(entry);
  const savedStore = await saveLibraryStoreWithBump(store);
  const merged = await getMergedLibrary({ includeHidden: true });

  const sheetSync = await syncChangeToGoogleSheet({
    action: "upsertSection",
    type: "section",
    id,
    item: { ...entry, Video_IDs: JSON.stringify(entry.Video_IDs) }
  });

  res.status(201).json({
    success: true,
    section: entry,
    sections: merged.sections,
    libraryVersion: savedStore.libraryVersion,
    updatedAt: savedStore.updatedAt,
    sheetSync
  });
});

app.put("/api/admin/sections/:id", requireAdminAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const id = req.params.id;
  if (!isSafeRecordId(id)) {
    return res.status(400).json({ success: false, message: "Invalid section ID." });
  }

  const mergedBefore = await getMergedLibrary({ includeHidden: true });
  const existing = mergedBefore.sections.find((s) => s.ID === id);
  if (!existing) {
    return res.status(404).json({ success: false, message: "Custom section not found." });
  }

  const payload = {
    Title: req.body?.Title !== undefined ? req.body.Title : existing.Title,
    Subtitle: req.body?.Subtitle !== undefined ? req.body.Subtitle : existing.Subtitle,
    Description: req.body?.Description !== undefined ? req.body.Description : existing.Description,
    Video_IDs: req.body?.Video_IDs !== undefined ? req.body.Video_IDs : existing.Video_IDs,
    Category_Filter:
      req.body?.Category_Filter !== undefined ? req.body.Category_Filter : existing.Category_Filter,
    Layout: req.body?.Layout !== undefined ? req.body.Layout : existing.Layout,
    Order: req.body?.Order !== undefined ? req.body.Order : existing.Order,
    Date_Added: req.body?.Date_Added !== undefined ? req.body.Date_Added : existing.Date_Added,
    Visible: req.body?.Visible !== undefined ? req.body.Visible : existing.Visible
  };

  const checked = validateSectionPayload(payload);
  if (checked.error) {
    return res.status(400).json({ success: false, message: checked.error });
  }

  const entry = { ID: id, ...checked.data };
  const store = await getLibraryStore();
  const customIdx = store.customSections.findIndex((s) => s.ID === id);
  if (customIdx !== -1) {
    store.customSections[customIdx] = entry;
  } else {
    store.sectionOverrides[id] = entry;
  }

  const savedStore = await saveLibraryStoreWithBump(store);
  const merged = await getMergedLibrary({ includeHidden: true });

  const sheetSync = await syncChangeToGoogleSheet({
    action: "upsertSection",
    type: "section",
    id,
    item: { ...entry, Video_IDs: JSON.stringify(entry.Video_IDs) }
  });

  res.json({
    success: true,
    section: entry,
    sections: merged.sections,
    libraryVersion: savedStore.libraryVersion,
    updatedAt: savedStore.updatedAt,
    sheetSync
  });
});

app.delete("/api/admin/sections/:id", requireAdminAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const id = req.params.id;
  if (!isSafeRecordId(id)) {
    return res.status(400).json({ success: false, message: "Invalid section ID." });
  }

  const mergedBefore = await getMergedLibrary({ includeHidden: true });
  const exists = mergedBefore.sections.some((s) => s.ID === id);
  if (!exists) {
    return res.status(404).json({ success: false, message: "Custom section not found." });
  }

  const store = await getLibraryStore();
  store.customSections = store.customSections.filter((s) => s.ID !== id);
  if (Object.prototype.hasOwnProperty.call(store.sectionOverrides, id)) {
    delete store.sectionOverrides[id];
  }
  if (!store.deletedSectionIds.includes(id)) {
    store.deletedSectionIds.push(id);
  }

  const savedStore = await saveLibraryStoreWithBump(store);
  const merged = await getMergedLibrary({ includeHidden: true });

  const sheetSync = await syncChangeToGoogleSheet({
    action: "deleteSection",
    type: "section",
    id
  });

  res.json({
    success: true,
    id,
    sections: merged.sections,
    libraryVersion: savedStore.libraryVersion,
    updatedAt: savedStore.updatedAt,
    sheetSync
  });
});

app.post("/api/admin/sections/reorder", requireAdminAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const orderIds = Array.isArray(req.body?.orderIds)
    ? req.body.orderIds.filter((id) => typeof id === "string" && isSafeRecordId(id))
    : [];
  if (!orderIds.length) {
    return res.status(400).json({ success: false, message: "Provide an ordered list of section IDs." });
  }

  const store = await getLibraryStore();
  const mergedBefore = await getMergedLibrary({ includeHidden: true });
  const rankMap = new Map(orderIds.map((id, idx) => [id, idx + 1]));

  for (const sec of mergedBefore.sections) {
    const nextOrder = rankMap.has(sec.ID) ? rankMap.get(sec.ID) : (sec.Order || 99);
    const customIdx = store.customSections.findIndex((s) => s.ID === sec.ID);
    if (customIdx !== -1) {
      store.customSections[customIdx] = { ...store.customSections[customIdx], Order: nextOrder };
    } else {
      const existingOver = store.sectionOverrides[sec.ID] || {};
      store.sectionOverrides[sec.ID] = { ...sec, ...existingOver, Order: nextOrder };
    }
  }

  const savedStore = await saveLibraryStoreWithBump(store);
  const merged = await getMergedLibrary({ includeHidden: true });
  res.json({
    success: true,
    sections: merged.sections,
    libraryVersion: savedStore.libraryVersion,
    updatedAt: savedStore.updatedAt
  });
});

/* ==========================================
   LEGACY REMOVED AUTH ENDPOINTS (EXPLICIT 410)
========================================== */

app.all(
  [
    "/api/auth/setup-super-admin",
    "/api/auth/complete-setup",
    "/api/auth/forgot-password",
    "/api/auth/reset-password",
    "/api/me/change-password",
    "/api/me/sessions",
    "/api/me/sessions/:id",
    "/api/me/notifications",
    "/api/me/notifications/read",
    "/api/admin/overview",
    "/api/admin/members",
    "/api/admin/members/:id",
    "/api/admin/members/:id/:action",
    "/api/admin/logins",
    "/api/admin/security-events",
    "/api/admin/security-events/:id/ack",
    "/api/admin/notifications",
    "/api/admin/notifications/read",
    "/api/admin/sessions",
    "/api/admin/sessions/:sessionId/terminate",
    "/api/admin/audit-logs"
  ],
  (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.status(410).json({
      success: false,
      code: "ENDPOINT_REMOVED",
      message: "Individual member accounts have been replaced with universal password access."
    });
  }
);

const GAS_URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/i;
const ALLOWED_GAS_ACTIONS = new Set([
  "health",
  "adminLogin",
  "verifyQrCode",
  "registerMemberWithQr",
  "requestAccess",
  "memberLogin",
  "checkMemberStatus",
  "authorizeDeviceWithQr",
  "verifySession",
  "verifyDevice",
  "logout",
  "getLibrary",
  "configureSharedQr",
  "generateAccessQr",
  "getActiveQrStatus",
  "listMembers",
  "listDevices",
  "approveMember",
  "rejectMember",
  "deleteMember",
  "revokeDevice",
  "revokeAllDevices",
  "changeAdminPassword",
  "upsertVideo",
  "deleteVideo",
  "upsertPlaylist",
  "deletePlaylist",
  "upsertSection",
  "deleteSection",
  "uploadPhoto",
  "upsertPhoto",
  "deletePhoto"
]);

function getConfiguredUnifiedGasUrl() {
  const fromEnv = String(process.env.UNIFIED_API_URL || "").trim();
  if (GAS_URL_RE.test(fromEnv)) return fromEnv;
  try {
    const cfg = fs.readFileSync(path.join(__dirname, "app-config.js"), "utf8");
    const match = cfg.match(/SHALOM_UNIFIED_API_URL\s*=\s*["']([^"']+)["']/);
    if (match && GAS_URL_RE.test(match[1].trim())) {
      return match[1].trim();
    }
  } catch {}
  return "";
}

function extractGasHtmlError(html, status) {
  const raw = String(html || "");
  if (/accounts\.google\.com|ServiceLogin|Sign in - Google Accounts/i.test(raw)) {
    return "Google Apps Script returned a Sign-In page. Redeploy Code.gs with Execute as: Me and Who has access: Anyone.";
  }
  const exMatch = raw.match(/((?:Exception|TypeError|ReferenceError|SyntaxError|Error)\s*:\s*[^<\n]{3,200})/i);
  if (exMatch && exMatch[1]) {
    return `Apps Script error: ${exMatch[1].replace(/\s+/g, " ").trim()}`;
  }
  if (/Script function not found/i.test(raw)) {
    return "Apps Script error: doPost function not found. Paste /google-apps-script/Code.gs and deploy a New version.";
  }
  if (/You do not have permission|access denied|Authorization required/i.test(raw)) {
    return "Apps Script permission error. Open Apps Script editor, run seedInitialAdmin() or any function to grant sheet permissions, then deploy a New version.";
  }
  const titleMatch = raw.match(/<title[^>]*>([^<]{1,120})<\/title>/i);
  const titleText = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : "";
  if (titleText && !/^Google$/i.test(titleText)) {
    return `Apps Script returned HTML (HTTP ${status}): ${titleText}. Ensure Code.gs is deployed as a New version with access set to Anyone.`;
  }
  return `Apps Script returned a non-JSON response (HTTP ${status}). Ensure Code.gs is deployed as a New version with access set to Anyone.`;
}

async function verifyGasToken(targetUrl, token) {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return { ok: false, response: { success: false, code: "UNAUTHORIZED", message: "Authorization required." } };
  const verifyAction = cleanToken.startsWith("dev_tok_") ? "verifyDevice" : "verifySession";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain;charset=utf-8",
        "Accept": "application/json, text/plain, */*"
      },
      body: JSON.stringify({ action: verifyAction, token: cleanToken }),
      redirect: "follow",
      signal: controller.signal
    });
    clearTimeout(timer);
    const data = JSON.parse(await res.text());
    if (res.ok && data && data.success && data.user) {
      return { ok: true, user: data.user, role: data.user.role || data.role || "device" };
    }
    return {
      ok: false,
      response: data && typeof data === "object"
        ? data
        : { success: false, code: "UNAUTHORIZED", message: "Session expired or device revoked." }
    };
  } catch {
    clearTimeout(timer);
    return { ok: false, transient: true, response: { success: false, code: "UPSTREAM_ERROR", message: "Could not verify authorization with Apps Script." } };
  }
}

app.post("/api/gas-proxy", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const targetUrl = getConfiguredUnifiedGasUrl();
  if (!targetUrl) {
    return res.status(503).json({
      success: false,
      code: "NO_API_URL",
      message: "Unified Apps Script URL is not configured."
    });
  }

  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : null;
  const action = body ? String(body.action || "").trim() : "";
  if (!body || !ALLOWED_GAS_ACTIONS.has(action)) {
    return res.status(400).json({
      success: false,
      code: "INVALID_ACTION",
      message: "Unsupported API action."
    });
  }

  const controller = new AbortController();
  const proxyTimeoutMs = action === "uploadPhoto" ? 55000 : 28000;
  const timer = setTimeout(() => controller.abort(), proxyTimeoutMs);
  try {
    const upstream = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain;charset=utf-8",
        "Accept": "application/json, text/plain, */*"
      },
      body: JSON.stringify(body),
      redirect: "follow",
      signal: controller.signal
    });
    clearTimeout(timer);
    const text = await upstream.text();
    try {
      const data = JSON.parse(text);
      return res.status(upstream.ok ? 200 : upstream.status).json(data);
    } catch {
      const diag = extractGasHtmlError(text, upstream.status);

      // Recovery path: when Apps Script v2.0 has not yet been re-authorized for cross-sheet
      // openById(LIBRARY_SPREADSHEET_ID), verify the caller's token strictly with Apps Script
      // first, then serve the real Video Library spreadsheet only if verified.
      if (action === "getLibrary" && body.token) {
        const verified = await verifyGasToken(targetUrl, body.token);
        if (!verified.ok) {
          return res.status(verified.transient ? 502 : 401).json(verified.response);
        }
        const allowHidden = Boolean(body.includeHidden) && verified.role === "admin";
        try {
          const lib = await getMergedLibrary({ includeHidden: allowHidden, forceRefresh: false });
          return res.status(200).json({
            success: true,
            updatedAt: new Date().toISOString(),
            videos: lib.videos || [],
            playlists: lib.playlists || [],
            sections: lib.sections || [],
            photos: lib.photos || []
          });
        } catch (libErr) {
          console.warn("[gas-proxy] verified library fallback failed:", libErr && libErr.message ? libErr.message : libErr);
        }
      }

      console.warn(`[gas-proxy] non-JSON for action=${action} status=${upstream.status} ct=${upstream.headers.get("content-type")} diag=${diag}`);
      return res.status(502).json({
        success: false,
        code: "INVALID_RESPONSE",
        upstreamStatus: upstream.status,
        message: diag
      });
    }
  } catch (err) {
    clearTimeout(timer);
    const timedOut = err && err.name === "AbortError";
    return res.status(timedOut ? 504 : 502).json({
      success: false,
      code: timedOut ? "TIMEOUT" : "UPSTREAM_ERROR",
      message: timedOut
        ? "Google Apps Script took too long to respond. Please try again."
        : "Could not reach Google Apps Script from the server."
    });
  }
});

const VIDEO_META_CACHE = new Map();
const VIDEO_META_CACHE_TTL_MS = 10 * 60 * 1000;
const VIDEO_META_CACHE_MAX = 200;

function extractStrictYouTubeVideoId(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
  const match = raw.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|live\/|shorts\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
  return match && match[1] ? match[1] : "";
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function parseJsonStringLiteral(raw) {
  if (!raw) return "";
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return String(raw).replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
}

app.get("/api/video-metadata", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const rawInput = req.query.id || req.query.url || "";
  const videoId = extractStrictYouTubeVideoId(rawInput);
  if (!videoId) {
    return res.status(400).json({
      success: false,
      code: "INVALID_YOUTUBE_URL",
      message: "Please enter a valid YouTube video URL or 11-character video ID."
    });
  }

  const cached = VIDEO_META_CACHE.get(videoId);
  if (cached && cached.expiresAt > Date.now()) {
    return res.status(200).json({ ...cached.data, cached: true });
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8500);

  try {
    const [oembedRes, pageRes] = await Promise.allSettled([
      fetch(oembedUrl, {
        headers: { "Accept": "application/json" },
        signal: controller.signal
      }),
      fetch(canonicalUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9"
        },
        signal: controller.signal
      })
    ]);
    clearTimeout(timer);

    let title = "";
    let author = "";
    let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    let description = "";
    let publishDate = "";
    let lengthSeconds = 0;

    if (oembedRes.status === "fulfilled" && oembedRes.value.ok) {
      try {
        const oe = await oembedRes.value.json();
        if (oe && typeof oe === "object") {
          title = String(oe.title || "").trim();
          author = String(oe.author_name || "").trim();
          if (oe.thumbnail_url && /^https:\/\//i.test(String(oe.thumbnail_url))) {
            thumbnailUrl = String(oe.thumbnail_url);
          }
        }
      } catch {}
    }

    if (pageRes.status === "fulfilled" && pageRes.value.ok) {
      try {
        const html = await pageRes.value.text();
        if (!title) {
          const titleM = html.match(/<meta name="title" content="([^"]*)"/i) || html.match(/<meta property="og:title" content="([^"]*)"/i);
          if (titleM && titleM[1]) title = decodeHtmlEntities(titleM[1]).trim();
        }
        if (!author) {
          const authorM = html.match(/"author":"((?:\\.|[^"\\])*)"/);
          if (authorM && authorM[1]) author = parseJsonStringLiteral(authorM[1]).trim();
        }
        const descM = html.match(/"shortDescription":"((?:\\.|[^"\\])*)"/);
        if (descM && descM[1]) {
          description = parseJsonStringLiteral(descM[1]).trim();
        } else {
          const metaDescM = html.match(/<meta name="description" content="([^"]*)"/i);
          if (metaDescM && metaDescM[1]) description = decodeHtmlEntities(metaDescM[1]).trim();
        }
        const dateM =
          html.match(/"publishDate":"(\d{4}-\d{2}-\d{2})/) ||
          html.match(/"uploadDate":"(\d{4}-\d{2}-\d{2})/) ||
          html.match(/itemprop="(?:uploadDate|datePublished)" content="(\d{4}-\d{2}-\d{2})/);
        if (dateM && dateM[1]) publishDate = dateM[1];
        const lenM = html.match(/"lengthSeconds":"(\d+)"/);
        if (lenM && lenM[1]) lengthSeconds = Number(lenM[1]) || 0;
      } catch {}
    }

    if (!title && !description && !author) {
      return res.status(404).json({
        success: false,
        code: "VIDEO_NOT_FOUND",
        message: "Could not fetch details for this YouTube video. Make sure the video is public or unlisted."
      });
    }

    const result = {
      success: true,
      videoId,
      url: canonicalUrl,
      title: title.slice(0, 200),
      author: author.slice(0, 120),
      description: description.slice(0, 1800),
      publishDate,
      lengthSeconds,
      thumbnailUrl,
      source: description || publishDate ? "youtube-full" : "youtube-oembed"
    };

    if (VIDEO_META_CACHE.size >= VIDEO_META_CACHE_MAX) {
      const oldestKey = VIDEO_META_CACHE.keys().next().value;
      if (oldestKey) VIDEO_META_CACHE.delete(oldestKey);
    }
    VIDEO_META_CACHE.set(videoId, { data: result, expiresAt: Date.now() + VIDEO_META_CACHE_TTL_MS });

    return res.status(200).json(result);
  } catch (err) {
    clearTimeout(timer);
    const timedOut = err && err.name === "AbortError";
    return res.status(timedOut ? 504 : 502).json({
      success: false,
      code: timedOut ? "TIMEOUT" : "FETCH_FAILED",
      message: timedOut
        ? "Timed out fetching video details from YouTube. Please try again."
        : "Could not fetch video details from YouTube right now."
    });
  }
});

app.use("/api", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(404).json({ success: false, message: "API endpoint not found." });
});

/* ==========================================
   STATIC FILE GUARD & SPA ROUTING
========================================== */

const PRIVATE_PATHS = new Set([
  "/server.js",
  "/auth-store.js",
  "/package.json",
  "/package-lock.json",
  "/bun.lock",
  "/metadata.json",
  "/readme.md"
]);

app.use((req, res, next) => {
  const lowerPath = req.path.toLowerCase();
  if (
    lowerPath.startsWith("/.data") ||
    lowerPath.startsWith("/data") ||
    lowerPath.startsWith("/.git") ||
    lowerPath.startsWith("/.env") ||
    lowerPath.startsWith("/scripts") ||
    PRIVATE_PATHS.has(lowerPath)
  ) {
    return res.status(404).send("Not found");
  }
  next();
});

app.get("/app-config.js", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(__dirname, "app-config.js"));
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
