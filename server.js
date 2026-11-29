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
  videos: [],
  playlists: []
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
    deletedVideoIds: [],
    addedPlaylists: [],
    playlistOverrides: {},
    deletedPlaylistIds: []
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
    deletedVideoIds: Array.isArray(store.deletedVideoIds) ? store.deletedVideoIds : [],
    addedPlaylists: Array.isArray(store.addedPlaylists) ? store.addedPlaylists : [],
    playlistOverrides:
      store.playlistOverrides && typeof store.playlistOverrides === "object" && !Array.isArray(store.playlistOverrides)
        ? store.playlistOverrides
        : {},
    deletedPlaylistIds: Array.isArray(store.deletedPlaylistIds) ? store.deletedPlaylistIds : []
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

function safeHttpsThumbnailUrl(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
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

function extractYouTubePlaylistId(urlValue) {
  if (typeof urlValue !== "string") return "";
  try {
    const parsed = new URL(urlValue.trim());
    const host = parsed.hostname.toLowerCase();
    if (!YOUTUBE_ALLOWED_HOSTS.has(host)) return "";
    const listId = parsed.searchParams.get("list") || "";
    return /^[A-Za-z0-9_-]{8,100}$/.test(listId) ? listId : "";
  } catch {
    return "";
  }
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

function validatePlaylistPayload(body) {
  if (!body || typeof body !== "object") {
    return { error: "Invalid request payload." };
  }
  const title = sanitizeShortText(body.Title, 200);
  if (!title) {
    return { error: "Playlist title is required." };
  }

  const safeUrl = safeHttpsYouTubeUrl(body.YouTube_URL);
  if (!safeUrl) {
    return { error: "Please enter a valid https:// YouTube playlist URL." };
  }

  const playlistId = extractYouTubePlaylistId(safeUrl);
  if (!playlistId) {
    return { error: "Please enter a YouTube URL containing a valid ?list=... playlist ID." };
  }

  const thumbChecked = safeHttpsThumbnailUrl(body.Thumbnail_URL || "");
  if (thumbChecked === null) {
    return { error: "Thumbnail URL must be a valid https:// URL." };
  }

  let firstVideoId = "";
  const rawFirst = sanitizeShortText(body.First_Video_ID || "", 300);
  if (rawFirst) {
    firstVideoId = extractYouTubeVideoId(rawFirst);
    if (!firstVideoId) {
      return { error: "Sample / First Video must be a valid YouTube video URL or 11-character video ID." };
    }
  } else {
    firstVideoId = extractYouTubeVideoId(safeUrl);
  }

  return {
    data: {
      Title: title,
      YouTube_URL: safeUrl,
      Playlist_ID: playlistId,
      Category: sanitizeShortText(body.Category, 80),
      Preacher: sanitizeShortText(body.Preacher, 100),
      Description: sanitizeShortText(body.Description, 2000),
      Thumbnail_URL: thumbChecked,
      First_Video_ID: firstVideoId,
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
          videos: Array.isArray(json.videos) ? json.videos : [],
          playlists: Array.isArray(json.playlists) ? json.playlists : []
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
  const ytId = item?.YouTube_ID || item?.Playlist_ID || "";
  if (ytId && isSafeRecordId(String(ytId))) return `${fallbackPrefix}_${ytId}`;
  return `${fallbackPrefix}_row_${idx}`;
}

async function getMergedLibrary({ includeHidden = false, forceRefresh = false } = {}) {
  const [upstream, store] = await Promise.all([
    fetchUpstreamLibrary(forceRefresh),
    getLibraryStore()
  ]);

  const deletedVideoSet = new Set(store.deletedVideoIds);
  const deletedPlaylistSet = new Set(store.deletedPlaylistIds);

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

  const mergedPlaylists = [];
  const seenPlaylistIds = new Set();

  for (const custom of store.addedPlaylists) {
    const id = resolveItemId(custom, "pl", mergedPlaylists.length);
    if (deletedPlaylistSet.has(id) || seenPlaylistIds.has(id)) continue;
    seenPlaylistIds.add(id);
    const override = Object.prototype.hasOwnProperty.call(store.playlistOverrides, id)
      ? store.playlistOverrides[id]
      : null;
    const item = { ...custom, ...(override || {}), ID: id, _source: "custom" };
    if (includeHidden || item.Visible !== false) {
      mergedPlaylists.push(item);
    }
  }

  upstream.playlists.forEach((raw, idx) => {
    const id = resolveItemId(raw, "uppl", idx);
    if (deletedPlaylistSet.has(id) || seenPlaylistIds.has(id)) return;
    seenPlaylistIds.add(id);
    const override = Object.prototype.hasOwnProperty.call(store.playlistOverrides, id)
      ? store.playlistOverrides[id]
      : null;
    const item = { ...raw, ...(override || {}), ID: id, _source: "sheets" };
    if (includeHidden || item.Visible !== false) {
      mergedPlaylists.push(item);
    }
  });

  return {
    videos: mergedVideos,
    playlists: mergedPlaylists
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
      videos: library.videos.map(({ _source, ...rest }) => rest),
      playlists: library.playlists.map(({ _source, ...rest }) => rest)
    });
  } catch {
    res.status(500).json({ success: false, message: "Unable to load library." });
  }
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
      videos: library.videos,
      playlists: library.playlists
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

app.post("/api/admin/playlists", requireAdminAuth, async (req, res) => {
  const checked = validatePlaylistPayload(req.body);
  if (checked.error) {
    return res.status(400).json({ success: false, message: checked.error });
  }

  const store = await getLibraryStore();
  const id = `pl_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const entry = { ID: id, ...checked.data };

  store.addedPlaylists.unshift(entry);
  await writeJsonFileAtomic(LIBRARY_STORE_PATH, store);

  const sheetSync = await syncChangeToGoogleSheet({
    action: "upsertPlaylist",
    type: "playlist",
    id,
    item: entry
  });

  res.status(201).json({ success: true, playlist: entry, sheetSync });
});

app.put("/api/admin/playlists/:id", requireAdminAuth, async (req, res) => {
  const id = req.params.id;
  if (!isSafeRecordId(id)) {
    return res.status(400).json({ success: false, message: "Invalid playlist ID." });
  }

  const merged = await getMergedLibrary({ includeHidden: true });
  const existing = merged.playlists.find((p) => p.ID === id);
  if (!existing) {
    return res.status(404).json({ success: false, message: "Playlist not found." });
  }

  const payload = {
    Title: req.body?.Title !== undefined ? req.body.Title : existing.Title,
    YouTube_URL: req.body?.YouTube_URL !== undefined ? req.body.YouTube_URL : existing.YouTube_URL,
    Category: req.body?.Category !== undefined ? req.body.Category : existing.Category,
    Preacher: req.body?.Preacher !== undefined ? req.body.Preacher : existing.Preacher,
    Description: req.body?.Description !== undefined ? req.body.Description : existing.Description,
    Thumbnail_URL: req.body?.Thumbnail_URL !== undefined ? req.body.Thumbnail_URL : existing.Thumbnail_URL,
    First_Video_ID: req.body?.First_Video_ID !== undefined ? req.body.First_Video_ID : existing.First_Video_ID,
    Date_Added: req.body?.Date_Added !== undefined ? req.body.Date_Added : (existing.Date_Added || existing.Date),
    Featured: req.body?.Featured !== undefined ? req.body.Featured : existing.Featured,
    Visible: req.body?.Visible !== undefined ? req.body.Visible : existing.Visible
  };

  const checked = validatePlaylistPayload(payload);
  if (checked.error) {
    return res.status(400).json({ success: false, message: checked.error });
  }

  const entry = { ID: id, ...checked.data };
  const store = await getLibraryStore();
  const customIdx = store.addedPlaylists.findIndex((p) => p.ID === id);
  if (customIdx !== -1) {
    store.addedPlaylists[customIdx] = entry;
  } else {
    store.playlistOverrides[id] = entry;
  }

  await writeJsonFileAtomic(LIBRARY_STORE_PATH, store);

  const sheetSync = await syncChangeToGoogleSheet({
    action: "upsertPlaylist",
    type: "playlist",
    id,
    item: entry
  });

  res.json({ success: true, playlist: entry, sheetSync });
});

app.delete("/api/admin/playlists/:id", requireAdminAuth, async (req, res) => {
  const id = req.params.id;
  if (!isSafeRecordId(id)) {
    return res.status(400).json({ success: false, message: "Invalid playlist ID." });
  }

  const merged = await getMergedLibrary({ includeHidden: true });
  const exists = merged.playlists.some((p) => p.ID === id);
  if (!exists) {
    return res.status(404).json({ success: false, message: "Playlist not found." });
  }

  const store = await getLibraryStore();
  store.addedPlaylists = store.addedPlaylists.filter((p) => p.ID !== id);
  if (Object.prototype.hasOwnProperty.call(store.playlistOverrides, id)) {
    delete store.playlistOverrides[id];
  }
  if (!store.deletedPlaylistIds.includes(id)) {
    store.deletedPlaylistIds.push(id);
  }

  await writeJsonFileAtomic(LIBRARY_STORE_PATH, store);

  const sheetSync = await syncChangeToGoogleSheet({
    action: "deletePlaylist",
    type: "playlist",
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
});
