import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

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
const AUTH_STORE_PATH = path.join(DATA_DIR, "admin-auth.json");
const LIBRARY_STORE_PATH = path.join(DATA_DIR, "library-store.json");
const LIVE_SETTINGS_PATH = path.join(DATA_DIR, "live-settings.json");

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString("hex");

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 12;

let tokenEpoch = 1;
const revokedJtis = new Set();
const loginAttemptMap = new Map();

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
   PASSWORD & TOKEN AUTHENTICATION
========================================== */

function getEnvAdminPassword() {
  const value = process.env.ADMIN_PASSWORD;
  return typeof value === "string" ? value.trim() : "";
}

function isEnvManaged() {
  return getEnvAdminPassword().length > 0;
}

async function getSavedAuthRecord() {
  const record = await readJsonFile(AUTH_STORE_PATH, null);
  if (
    record &&
    typeof record.scryptSalt === "string" &&
    typeof record.scryptHash === "string" &&
    record.scryptSalt.length >= 16 &&
    record.scryptHash.length === 128
  ) {
    return record;
  }
  return null;
}

function hashPasswordWithScrypt(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { scryptSalt: salt, scryptHash: hash };
}

function verifyPasswordTimingSafe(candidate, expectedPlaintext) {
  const candidateDigest = crypto.createHash("sha256").update(candidate, "utf8").digest();
  const expectedDigest = crypto.createHash("sha256").update(expectedPlaintext, "utf8").digest();
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}

function verifyScryptHash(candidate, record) {
  try {
    const derived = crypto.scryptSync(candidate, record.scryptSalt, 64);
    const stored = Buffer.from(record.scryptHash, "hex");
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

async function verifyAdminPassword(candidate) {
  if (typeof candidate !== "string" || !candidate.length || candidate.length > 256) {
    return false;
  }
  const envPass = getEnvAdminPassword();
  if (envPass) {
    return verifyPasswordTimingSafe(candidate, envPass);
  }
  const saved = await getSavedAuthRecord();
  if (!saved) return false;
  return verifyScryptHash(candidate, saved);
}

function signSessionToken() {
  const now = Date.now();
  const payload = {
    role: "admin",
    jti: crypto.randomUUID(),
    v: tokenEpoch,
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

function verifyBearerToken(authHeader) {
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
      payload.role !== "admin" ||
      payload.v !== tokenEpoch ||
      typeof payload.exp !== "number" ||
      Date.now() > payload.exp ||
      revokedJtis.has(payload.jti)
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function requireAdminAuth(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  const payload = verifyBearerToken(req.headers.authorization);
  if (!payload) {
    return res.status(401).json({
      success: false,
      message: "Authentication required. Please log in as Pastor Admin."
    });
  }
  req.adminSession = payload;
  next();
}

function checkRateLimit(req, res, next) {
  const clientIp = String(req.ip || req.socket?.remoteAddress || "unknown");
  const now = Date.now();
  const entry = loginAttemptMap.get(clientIp);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    loginAttemptMap.set(clientIp, { windowStart: now, count: 1 });
    return next();
  }

  entry.count += 1;
  if (entry.count > RATE_LIMIT_MAX_ATTEMPTS) {
    return res.status(429).json({
      success: false,
      message: "Too many authentication attempts. Please wait a few minutes and try again."
    });
  }
  return next();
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
   API ROUTES
========================================== */

app.get("/api/library", async (req, res) => {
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

app.get("/api/live-status", async (_req, res) => {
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

app.get("/api/admin/status", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const envManaged = isEnvManaged();
  const saved = envManaged ? null : await getSavedAuthRecord();
  const needsSetup = !envManaged && !saved;
  const session = verifyBearerToken(req.headers.authorization);

  res.json({
    success: true,
    configured: !needsSetup,
    needsSetup,
    envManaged,
    authenticated: Boolean(session)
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

  const existing = await getSavedAuthRecord();
  if (existing) {
    return res.status(403).json({
      success: false,
      message: "Admin password has already been claimed. Please log in."
    });
  }

  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (password.length < 8 || password.length > 256) {
    return res.status(400).json({
      success: false,
      message: "Password must be between 8 and 256 characters."
    });
  }

  const { scryptSalt, scryptHash } = hashPasswordWithScrypt(password);
  await writeJsonFileAtomic(AUTH_STORE_PATH, {
    scryptSalt,
    scryptHash,
    createdAt: new Date().toISOString()
  });

  const token = signSessionToken();
  return res.status(201).json({
    success: true,
    token,
    message: "Pastor Admin password created."
  });
});

app.post("/api/admin/login", checkRateLimit, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const envManaged = isEnvManaged();
  const saved = envManaged ? null : await getSavedAuthRecord();

  if (!envManaged && !saved) {
    return res.status(409).json({
      success: false,
      needsSetup: true,
      message: "Please create the Pastor Admin password first."
    });
  }

  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const valid = await verifyAdminPassword(password);
  if (!valid) {
    return res.status(401).json({
      success: false,
      message: "Incorrect password. Please try again."
    });
  }

  const token = signSessionToken();
  return res.json({
    success: true,
    token
  });
});

app.post("/api/admin/logout", requireAdminAuth, (req, res) => {
  if (req.adminSession?.jti) {
    revokedJtis.add(req.adminSession.jti);
  }
  res.json({ success: true });
});

app.post("/api/admin/change-password", requireAdminAuth, async (req, res) => {
  if (isEnvManaged()) {
    return res.status(403).json({
      success: false,
      message: "Admin password is managed via ADMIN_PASSWORD environment secret."
    });
  }

  const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
  const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";

  if (!(await verifyAdminPassword(currentPassword))) {
    return res.status(401).json({
      success: false,
      message: "Current password is incorrect."
    });
  }

  if (newPassword.length < 8 || newPassword.length > 256) {
    return res.status(400).json({
      success: false,
      message: "New password must be between 8 and 256 characters."
    });
  }

  const { scryptSalt, scryptHash } = hashPasswordWithScrypt(newPassword);
  await writeJsonFileAtomic(AUTH_STORE_PATH, {
    scryptSalt,
    scryptHash,
    updatedAt: new Date().toISOString()
  });

  tokenEpoch += 1;
  const token = signSessionToken();
  return res.json({
    success: true,
    token,
    message: "Password updated successfully."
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
      videos: library.videos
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
  await writeJsonFileAtomic(LIBRARY_STORE_PATH, store);

  const sheetSync = await syncChangeToGoogleSheet({
    action: "upsertVideo",
    type: "video",
    id,
    item: entry
  });

  res.status(201).json({ success: true, video: entry, sheetSync });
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

const PRIVATE_PATHS = new Set([
  "/server.js",
  "/package.json",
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

app.listen(PORT, HOST, () => {
  console.log(`Shalom Tabernacle server listening on http://${HOST}:${PORT}`);
  getMergedLibrary({ includeHidden: false }).catch(() => {});
});
