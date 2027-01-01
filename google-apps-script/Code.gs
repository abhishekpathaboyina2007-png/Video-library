/**
 * ============================================================================
 * SHALOM TABERNACLE — UNIFIED GOOGLE APPS SCRIPT BACKEND (v3.0 — Shared QR)
 * ============================================================================
 * Paste this ENTIRE file into your PRIVATE "Shalom Tabernacle Database"
 * Google Sheet → Extensions → Apps Script → Code.gs.
 *
 * REQUIRED SCRIPT PROPERTIES (Project Settings → Script Properties):
 *   1. DB_SPREADSHEET_ID      = ID of "Shalom Tabernacle Database" spreadsheet
 *                               (optional if this script is bound directly to it)
 *   2. LIBRARY_SPREADSHEET_ID = ID of your existing Video Library spreadsheet
 *                               (the one containing Videos, Playlists, Sections tabs)
 *                               You may paste either the bare ID or full sheet URL.
 *
 * OPTIONAL FIRST-RUN ADMIN SETUP:
 *   1. Set Script Properties: INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD
 *   2. Run function seedInitialAdmin() ONCE from the Apps Script editor.
 *   3. Delete INIT_ADMIN_PASSWORD from Script Properties right after.
 *
 * PRIVATE DATABASE TABS (auto-created with exact headers if missing):
 *   - Admins:    Admin_ID | Username | Password_Hash | Salt | Status
 *   - Sessions:  Session_ID | User_Type | Member_ID | Token_Hash | Expires_At | Status
 *   - QR_Tokens: Token_Hash | Created_At | Expires_At | Status
 *   - Devices:   Device_ID | Device_Name | Token_Hash | Created_At | Last_Seen | Status | Member_Name | Member_Phone
 *
 * VIDEO LIBRARY TABS (read/write via LIBRARY_SPREADSHEET_ID):
 *   - Videos, Playlists, Sections
 * ============================================================================
 */

var API_VERSION = "3.0-qr";
var QR_VALIDITY_MS = 2 * 60 * 1000;            // 2 minutes (shared by all members during window)
var ADMIN_SESSION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
var LAST_SEEN_THROTTLE_MS = 10 * 60 * 1000;    // update Last_Seen at most once every 10 min
var LIBRARY_CACHE_PREFIX = "shalom_lib_v3_";
var LIBRARY_CACHE_TTL_SEC = 300;               // 5 min Apps Script cache (auto-cleared on Admin edits)
var LIBRARY_CACHE_CHUNK_SIZE = 85000;          // safely under CacheService 100 KB per-key limit
var HASH_ITERATIONS = 1000;

var ADMIN_HEADERS = ["Admin_ID", "Username", "Password_Hash", "Salt", "Status"];
var SESSION_HEADERS = ["Session_ID", "User_Type", "Member_ID", "Token_Hash", "Expires_At", "Status"];
var QR_TOKEN_HEADERS = ["Token_Hash", "Created_At", "Expires_At", "Status"];
var DEVICE_HEADERS = ["Device_ID", "Device_Name", "Token_Hash", "Created_At", "Last_Seen", "Status", "Member_Name", "Member_Phone"];

var VIDEO_COLS = ["ID", "Title", "YouTube_URL", "YouTube_ID", "Audio_URL", "Category", "Preacher", "Description", "Date_Added", "Featured", "Visible"];
var PLAYLIST_COLS = ["ID", "Title", "YouTube_URL", "Playlist_ID", "Category", "Preacher", "Description", "Thumbnail_URL", "First_Video_ID", "Date_Added", "Featured", "Visible"];
var SECTION_COLS = ["ID", "Title", "Subtitle", "Description", "Video_IDs", "Category_Filter", "Layout", "Order", "Date_Added", "Visible"];

/* ==================== HTTP ENTRYPOINTS ==================== */

function doGet(e) {
  var params = (e && e.parameter) || {};
  var action = String(params.action || "health").trim();
  var cb = params.callback ? String(params.callback).trim() : "";

  if (action === "health") {
    return jsonResponse_({
      success: true,
      service: "shalom-tabernacle-unified-api",
      version: API_VERSION,
      mode: "shared-qr-device-auth",
      qrValiditySeconds: Math.round(QR_VALIDITY_MS / 1000)
    }, cb);
  }

  // Never expose video catalog on unauthenticated publicData GET requests.
  if (action === "publicData" || action === "getLibrary") {
    return jsonResponse_({
      success: false,
      code: "AUTH_REQUIRED",
      message: "Authorization required. Scan the church Access QR code to view the video library."
    }, cb);
  }

  return jsonResponse_({
    success: false,
    code: "UNKNOWN_ACTION",
    message: "Unsupported GET action. Use POST with JSON body."
  }, cb);
}

function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    var body = {};
    try {
      body = JSON.parse(raw);
    } catch (parseErr) {
      return jsonResponse_({ success: false, code: "INVALID_JSON", message: "Request body must be valid JSON." });
    }

    var action = String(body.action || "").trim();

    if (action === "health") {
      return jsonResponse_({
        success: true,
        service: "shalom-tabernacle-unified-api",
        version: API_VERSION,
        mode: "shared-qr-device-auth",
        qrValiditySeconds: Math.round(QR_VALIDITY_MS / 1000)
      });
    }

    // Block unauthenticated publicData access
    if (action === "publicData") {
      return jsonResponse_({
        success: false,
        code: "AUTH_REQUIRED",
        message: "Authorization required. Scan the church Access QR code to view the video library."
      });
    }

    /* ---------- Public Auth Endpoints ---------- */
    if (action === "adminLogin") {
      return handleAdminLogin_(body);
    }
    if (action === "authorizeDeviceWithQr") {
      return handleAuthorizeDeviceWithQr_(body);
    }

    /* ---------- Authenticated Device / Admin Endpoints ---------- */
    if (action === "verifySession" || action === "verifyDevice") {
      return handleVerifyAuth_(body);
    }
    if (action === "logout") {
      return handleLogout_(body);
    }
    if (action === "getLibrary") {
      return handleGetLibrary_(body);
    }

    /* ---------- Admin-Only QR & Device Management ---------- */
    var adminCtx = requireAdmin_(body.token);
    if (!adminCtx.ok) return jsonResponse_(adminCtx.response);

    if (action === "generateAccessQr") {
      return handleGenerateAccessQr_();
    }
    if (action === "getActiveQrStatus") {
      return handleGetActiveQrStatus_();
    }
    if (action === "listDevices") {
      return handleListDevices_();
    }
    if (action === "revokeDevice") {
      return handleRevokeDevice_(body);
    }
    if (action === "revokeAllDevices") {
      return handleRevokeAllDevices_();
    }
    if (action === "changeAdminPassword") {
      return handleChangeAdminPassword_(adminCtx.admin, body);
    }

    /* ---------- Admin-Only Video Library CRUD ---------- */
    if (action === "upsertVideo") {
      return handleUpsertLibraryItem_("Videos", VIDEO_COLS, body, true);
    }
    if (action === "deleteVideo") {
      return handleDeleteLibraryItem_("Videos", body.id);
    }
    if (action === "upsertPlaylist") {
      return handleUpsertLibraryItem_("Playlists", PLAYLIST_COLS, body, false);
    }
    if (action === "deletePlaylist") {
      return handleDeleteLibraryItem_("Playlists", body.id);
    }
    if (action === "upsertSection") {
      return handleUpsertLibraryItem_("Sections", SECTION_COLS, body, false);
    }
    if (action === "deleteSection") {
      return handleDeleteLibraryItem_("Sections", body.id);
    }

    return jsonResponse_({ success: false, code: "UNKNOWN_ACTION", message: "Unknown action: " + action });
  } catch (err) {
    return jsonResponse_({
      success: false,
      code: "SERVER_ERROR",
      message: err && err.message ? String(err.message) : "Unexpected server error."
    });
  }
}

/* ==================== SPREADSHEET HELPERS ==================== */

function extractSpreadsheetId_(raw, propName) {
  var label = propName || "SPREADSHEET_ID";
  var s = String(raw || "").trim().replace(/^["']+|["']+$/g, "").trim();
  if (!s) return "";
  if (s.indexOf("/spreadsheets/d/e/") !== -1) {
    throw new Error(label + " looks like a Published URL (/d/e/...). Copy the ID from the normal Google Sheet editor URL: https://docs.google.com/spreadsheets/d/YOUR_ID/edit");
  }
  if (s.indexOf("script.google.com") !== -1) {
    throw new Error(label + " looks like an Apps Script URL, not a Google Sheet ID. Copy the ID from the Google Sheet URL: https://docs.google.com/spreadsheets/d/YOUR_ID/edit");
  }
  var match = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match && match[1]) return match[1];
  return s.split(/[\/?#&\s]/)[0];
}

function getDbSpreadsheet_() {
  var prop = extractSpreadsheetId_(PropertiesService.getScriptProperties().getProperty("DB_SPREADSHEET_ID"), "DB_SPREADSHEET_ID");
  if (prop) return SpreadsheetApp.openById(prop);
  return SpreadsheetApp.getActiveSpreadsheet();
}

function getLibrarySpreadsheet_() {
  var raw = PropertiesService.getScriptProperties().getProperty("LIBRARY_SPREADSHEET_ID");
  var id = extractSpreadsheetId_(raw, "LIBRARY_SPREADSHEET_ID");
  if (!id) {
    throw new Error("LIBRARY_SPREADSHEET_ID is not configured in Apps Script Project Settings -> Script Properties.");
  }
  try {
    return SpreadsheetApp.openById(id);
  } catch (err) {
    var detail = (err && err.message) ? String(err.message) : String(err || "Unknown error");
    var hint = id.length < 20
      ? " (ID looks too short — check you copied the full spreadsheet ID.)"
      : "";
    throw new Error("Cannot open Video Library spreadsheet (id=" + id + "). Google error: " + detail + hint);
  }
}

function getOrCreateTab_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return sheet;
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return sheet;
  }
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var existingHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) {
    return String(h || "").trim();
  });
  var missing = [];
  for (var i = 0; i < headers.length; i++) {
    if (existingHeaders.indexOf(headers[i]) === -1) {
      missing.push(headers[i]);
    }
  }
  if (missing.length > 0) {
    sheet.getRange(1, lastCol + 1, 1, missing.length).setValues([missing]);
  }
  return sheet;
}

function sheetToRecords_(sheet) {
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var headers = values[0].map(function(h) { return String(h).trim(); });
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var nonEmpty = false;
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      var h = headers[c];
      if (!h) continue;
      var val = row[c];
      if (val !== "" && val !== null && val !== undefined) nonEmpty = true;
      obj[h] = (val instanceof Date) ? val.toISOString() : val;
    }
    if (nonEmpty) {
      obj._rowIndex = r + 1;
      rows.push(obj);
    }
  }
  return rows;
}

function stripInternal_(obj) {
  var copy = {};
  Object.keys(obj).forEach(function(k) {
    if (k.charAt(0) !== "_") copy[k] = obj[k];
  });
  return copy;
}

function getHeaderMap_(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) { return String(h).trim(); });
  var map = {};
  headers.forEach(function(h, idx) { if (h) map[h] = idx + 1; });
  return map;
}

function rawJsonResponse_(text, callback) {
  if (callback && /^[A-Za-z0-9_$.]+$/.test(callback)) {
    return ContentService.createTextOutput(callback + "(" + text + ")")
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(text)
    .setMimeType(ContentService.MimeType.JSON);
}

function jsonResponse_(obj, callback) {
  return rawJsonResponse_(JSON.stringify(obj), callback);
}

/* ==================== LIBRARY SCRIPT CACHE HELPERS ==================== */

function getCachedPublicLibraryJson_() {
  try {
    var cache = CacheService.getScriptCache();
    var metaRaw = cache.get(LIBRARY_CACHE_PREFIX + "meta");
    if (!metaRaw) return "";
    var meta = JSON.parse(metaRaw);
    var chunks = Number(meta && meta.chunks);
    if (!isFinite(chunks) || chunks < 1 || chunks > 20) return "";
    var keys = [];
    for (var i = 0; i < chunks; i++) {
      keys.push(LIBRARY_CACHE_PREFIX + i);
    }
    var map = cache.getAll(keys);
    var parts = [];
    for (var j = 0; j < keys.length; j++) {
      if (typeof map[keys[j]] !== "string") return "";
      parts.push(map[keys[j]]);
    }
    return parts.join("");
  } catch (e) {
    return "";
  }
}

function setCachedPublicLibraryJson_(jsonStr) {
  try {
    if (!jsonStr || jsonStr.length > LIBRARY_CACHE_CHUNK_SIZE * 20) return;
    var cache = CacheService.getScriptCache();
    var count = Math.ceil(jsonStr.length / LIBRARY_CACHE_CHUNK_SIZE);
    var batch = {};
    batch[LIBRARY_CACHE_PREFIX + "meta"] = JSON.stringify({ chunks: count, cachedAt: Date.now() });
    for (var i = 0; i < count; i++) {
      batch[LIBRARY_CACHE_PREFIX + i] = jsonStr.slice(i * LIBRARY_CACHE_CHUNK_SIZE, (i + 1) * LIBRARY_CACHE_CHUNK_SIZE);
    }
    cache.putAll(batch, LIBRARY_CACHE_TTL_SEC);
  } catch (e) {
    // Non-fatal: continue returning live response even if CacheService quota is reached
  }
}

function invalidateLibraryCache_() {
  try {
    var cache = CacheService.getScriptCache();
    var keys = [LIBRARY_CACHE_PREFIX + "meta"];
    for (var i = 0; i < 20; i++) {
      keys.push(LIBRARY_CACHE_PREFIX + i);
    }
    cache.removeAll(keys);
  } catch (e) {}
}

/* ==================== CRYPTO HELPERS ==================== */

function randomToken_(prefix, segments) {
  var parts = [];
  var count = segments || 3;
  for (var i = 0; i < count; i++) {
    parts.push(Utilities.getUuid().replace(/-/g, ""));
  }
  return (prefix || "") + parts.join("");
}

function sha256Hex_(input) {
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(input || ""),
    Utilities.Charset.UTF_8
  );
  return digest.map(function(b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? "0" + v : v;
  }).join("");
}

function hashPassword_(password, salt) {
  var current = String(salt) + ":" + String(password);
  for (var i = 0; i < HASH_ITERATIONS; i++) {
    current = sha256Hex_(current + ":" + salt);
  }
  return current;
}

function timingSafeEqual_(a, b) {
  var s1 = String(a || "");
  var s2 = String(b || "");
  if (s1.length !== s2.length || s1.length === 0) return false;
  var diff = 0;
  for (var i = 0; i < s1.length; i++) {
    diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  }
  return diff === 0;
}

function withScriptLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(12000)) {
    return jsonResponse_({
      success: false,
      code: "BUSY",
      message: "Server is busy processing another request. Please try again."
    });
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/* ==================== ONE-TIME ADMIN SEED ==================== */

function seedInitialAdmin() {
  var props = PropertiesService.getScriptProperties();
  var username = String(props.getProperty("INIT_ADMIN_USERNAME") || "admin").trim().toLowerCase();
  var password = String(props.getProperty("INIT_ADMIN_PASSWORD") || "");
  if (password.length < 8) {
    throw new Error("Set INIT_ADMIN_PASSWORD (min 8 chars) in Script Properties before running seedInitialAdmin().");
  }
  var db = getDbSpreadsheet_();
  var sheet = getOrCreateTab_(db, "Admins", ADMIN_HEADERS);
  var admins = sheetToRecords_(sheet);
  for (var i = 0; i < admins.length; i++) {
    if (String(admins[i].Username || "").trim().toLowerCase() === username) {
      Logger.log("Admin username already exists: " + username);
      return;
    }
  }
  var salt = randomToken_("s_", 2);
  var hash = hashPassword_(password, salt);
  var adminId = "adm_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12);
  sheet.appendRow([adminId, username, hash, salt, "Active"]);
  Logger.log("Created Admin account: " + username + " (" + adminId + "). Delete INIT_ADMIN_PASSWORD from Script Properties now.");
}

/**
 * Run this function ONCE from the Apps Script editor to approve Google Sheets
 * permissions for BOTH the private database and the Video Library spreadsheet.
 */
function authorizeAllSpreadsheets() {
  var db = getDbSpreadsheet_();
  var admins = getOrCreateTab_(db, "Admins", ADMIN_HEADERS);
  var sessions = getOrCreateTab_(db, "Sessions", SESSION_HEADERS);
  var qrTokens = getOrCreateTab_(db, "QR_Tokens", QR_TOKEN_HEADERS);
  var devices = getOrCreateTab_(db, "Devices", DEVICE_HEADERS);
  Logger.log("DB OK: " + db.getName() + " | Admins=" + Math.max(0, admins.getLastRow() - 1) + ", Sessions=" + Math.max(0, sessions.getLastRow() - 1) + ", QR_Tokens=" + Math.max(0, qrTokens.getLastRow() - 1) + ", Devices=" + Math.max(0, devices.getLastRow() - 1));

  var lib = getLibrarySpreadsheet_();
  var v = lib.getSheetByName("Videos");
  var p = lib.getSheetByName("Playlists");
  var s = lib.getSheetByName("Sections");
  Logger.log("LIBRARY OK: " + lib.getName() + " | Videos=" + (v ? Math.max(0, v.getLastRow() - 1) : "MISSING") + ", Playlists=" + (p ? Math.max(0, p.getLastRow() - 1) : "MISSING") + ", Sections=" + (s ? Math.max(0, s.getLastRow() - 1) : "MISSING"));
}

/* ==================== ADMIN LOGIN & SESSION ==================== */

function handleAdminLogin_(body) {
  var username = String(body.username || "").trim().toLowerCase();
  var password = String(body.password || "");
  if (!username || !password) {
    return jsonResponse_({ success: false, code: "INVALID_INPUT", message: "Username and password are required." });
  }
  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var adminsSheet = getOrCreateTab_(db, "Admins", ADMIN_HEADERS);
    var admins = sheetToRecords_(adminsSheet);
    var found = null;
    for (var i = 0; i < admins.length; i++) {
      if (String(admins[i].Username || "").trim().toLowerCase() === username) {
        found = admins[i];
        break;
      }
    }
    if (!found || String(found.Status || "").toLowerCase() !== "active") {
      return jsonResponse_({ success: false, code: "INVALID_CREDENTIALS", message: "Invalid admin username or password." });
    }
    var computed = hashPassword_(password, String(found.Salt || ""));
    if (!timingSafeEqual_(computed, String(found.Password_Hash || ""))) {
      return jsonResponse_({ success: false, code: "INVALID_CREDENTIALS", message: "Invalid admin username or password." });
    }

    var sessionsSheet = getOrCreateTab_(db, "Sessions", SESSION_HEADERS);
    var rawToken = randomToken_("adm_tok_", 2);
    var tokenHash = sha256Hex_(rawToken);
    var sessionId = "ses_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12);
    var expiresAt = new Date(Date.now() + ADMIN_SESSION_MS).toISOString();
    sessionsSheet.appendRow([sessionId, "Admin", String(found.Admin_ID), tokenHash, expiresAt, "Active"]);

    return jsonResponse_({
      success: true,
      token: rawToken,
      expiresAt: expiresAt,
      user: {
        id: String(found.Admin_ID),
        username: String(found.Username),
        name: String(found.Username),
        displayName: "Pastor / Admin",
        role: "admin",
        status: "Active"
      }
    });
  });
}

function findAdminSessionByToken_(rawToken) {
  var token = String(rawToken || "").trim();
  if (!token || token.length < 24) return null;
  var tokenHash = sha256Hex_(token);
  var db = getDbSpreadsheet_();
  var sessionsSheet = getOrCreateTab_(db, "Sessions", SESSION_HEADERS);
  var sessions = sheetToRecords_(sessionsSheet);
  var now = Date.now();
  for (var i = sessions.length - 1; i >= 0; i--) {
    var s = sessions[i];
    if (String(s.User_Type || "") !== "Admin") continue;
    if (timingSafeEqual_(String(s.Token_Hash || ""), tokenHash)) {
      if (String(s.Status || "").toLowerCase() !== "active") {
        return { error: { success: false, code: "SESSION_EXPIRED", message: "Admin session ended. Please sign in again." } };
      }
      var expMs = Date.parse(String(s.Expires_At || ""));
      if (!isFinite(expMs) || expMs <= now) {
        return { error: { success: false, code: "SESSION_EXPIRED", message: "Admin session expired. Please sign in again." } };
      }
      var adminsSheet = getOrCreateTab_(db, "Admins", ADMIN_HEADERS);
      var admins = sheetToRecords_(adminsSheet);
      var admin = null;
      for (var j = 0; j < admins.length; j++) {
        if (String(admins[j].Admin_ID) === String(s.Member_ID)) {
          admin = admins[j];
          break;
        }
      }
      if (!admin || String(admin.Status || "").toLowerCase() !== "active") {
        return { error: { success: false, code: "ACCOUNT_INACTIVE", message: "Admin account is inactive." } };
      }
      return { session: s, admin: admin, sessionsSheet: sessionsSheet, adminsSheet: adminsSheet };
    }
  }
  return null;
}

function requireAdmin_(rawToken) {
  var found = findAdminSessionByToken_(rawToken);
  if (!found || found.error) {
    return {
      ok: false,
      response: (found && found.error) || { success: false, code: "UNAUTHORIZED", message: "Admin sign-in is required." }
    };
  }
  return { ok: true, admin: found.admin, session: found.session };
}

function handleChangeAdminPassword_(admin, body) {
  var currentPassword = String(body.currentPassword || "");
  var newPassword = String(body.newPassword || "");
  if (!currentPassword || newPassword.length < 8) {
    return jsonResponse_({ success: false, code: "INVALID_INPUT", message: "New password must be at least 8 characters." });
  }
  return withScriptLock_(function() {
    var computed = hashPassword_(currentPassword, String(admin.Salt || ""));
    if (!timingSafeEqual_(computed, String(admin.Password_Hash || ""))) {
      return jsonResponse_({ success: false, code: "INVALID_CREDENTIALS", message: "Current password is incorrect." });
    }
    var db = getDbSpreadsheet_();
    var adminsSheet = getOrCreateTab_(db, "Admins", ADMIN_HEADERS);
    var adminHeaderMap = getHeaderMap_(adminsSheet);
    var newSalt = randomToken_("s_", 2);
    var newHash = hashPassword_(newPassword, newSalt);
    adminsSheet.getRange(admin._rowIndex, adminHeaderMap.Password_Hash).setValue(newHash);
    adminsSheet.getRange(admin._rowIndex, adminHeaderMap.Salt).setValue(newSalt);

    // Revoke previous Admin sessions and issue a fresh one
    var sessionsSheet = getOrCreateTab_(db, "Sessions", SESSION_HEADERS);
    var sHeaders = getHeaderMap_(sessionsSheet);
    var sessions = sheetToRecords_(sessionsSheet);
    for (var i = 0; i < sessions.length; i++) {
      if (String(sessions[i].User_Type) === "Admin" && String(sessions[i].Member_ID) === String(admin.Admin_ID) && String(sessions[i].Status) === "Active") {
        sessionsSheet.getRange(sessions[i]._rowIndex, sHeaders.Status).setValue("Revoked");
      }
    }
    var rawToken = randomToken_("adm_tok_", 2);
    var tokenHash = sha256Hex_(rawToken);
    var sessionId = "ses_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12);
    var expiresAt = new Date(Date.now() + ADMIN_SESSION_MS).toISOString();
    sessionsSheet.appendRow([sessionId, "Admin", String(admin.Admin_ID), tokenHash, expiresAt, "Active"]);

    return jsonResponse_({
      success: true,
      token: rawToken,
      expiresAt: expiresAt,
      user: {
        id: String(admin.Admin_ID),
        username: String(admin.Username),
        name: String(admin.Username),
        displayName: "Pastor / Admin",
        role: "admin",
        status: "Active"
      }
    });
  });
}

/* ==================== SHARED UNIVERSAL QR (2-MINUTE VALIDITY) ==================== */

function handleGenerateAccessQr_() {
  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var sheet = getOrCreateTab_(db, "QR_Tokens", QR_TOKEN_HEADERS);
    var hMap = getHeaderMap_(sheet);
    var existing = sheetToRecords_(sheet);
    var nowMs = Date.now();

    // Only ONE active universal QR code at a time: mark previous Active rows as Replaced/Expired.
    for (var i = 0; i < existing.length; i++) {
      var st = String(existing[i].Status || "").toLowerCase();
      if (st === "active") {
        var expMs = Date.parse(String(existing[i].Expires_At || ""));
        sheet.getRange(existing[i]._rowIndex, hMap.Status).setValue(
          (isFinite(expMs) && expMs <= nowMs) ? "Expired" : "Replaced"
        );
      }
    }

    var rawQrToken = randomToken_("SHALOM-QR-", 2);
    var tokenHash = sha256Hex_(rawQrToken);
    var createdAt = new Date(nowMs).toISOString();
    var expiresAt = new Date(nowMs + QR_VALIDITY_MS).toISOString();

    // Store ONLY the SHA-256 hash — never the raw QR token.
    sheet.appendRow([tokenHash, createdAt, expiresAt, "Active"]);

    return jsonResponse_({
      success: true,
      qrToken: rawQrToken,
      createdAt: createdAt,
      expiresAt: expiresAt,
      validitySeconds: Math.round(QR_VALIDITY_MS / 1000)
    });
  });
}

function handleGetActiveQrStatus_() {
  var db = getDbSpreadsheet_();
  var sheet = getOrCreateTab_(db, "QR_Tokens", QR_TOKEN_HEADERS);
  var hMap = getHeaderMap_(sheet);
  var rows = sheetToRecords_(sheet);
  var nowMs = Date.now();
  var active = null;

  for (var i = rows.length - 1; i >= 0; i--) {
    var row = rows[i];
    if (String(row.Status || "").toLowerCase() === "active") {
      var expMs = Date.parse(String(row.Expires_At || ""));
      if (!isFinite(expMs) || expMs <= nowMs) {
        sheet.getRange(row._rowIndex, hMap.Status).setValue("Expired");
      } else if (!active) {
        active = {
          createdAt: String(row.Created_At || ""),
          expiresAt: String(row.Expires_At || ""),
          remainingMs: expMs - nowMs,
          status: "Active"
        };
      }
    }
  }

  return jsonResponse_({
    success: true,
    active: Boolean(active),
    qr: active,
    serverNow: new Date(nowMs).toISOString()
  });
}

function handleAuthorizeDeviceWithQr_(body) {
  var qrToken = String(body.qrToken || body.token || "").trim();
  if (!qrToken || qrToken.length < 16) {
    return jsonResponse_({
      success: false,
      code: "INVALID_QR",
      message: "This QR code is not a valid Shalom Tabernacle Access QR code."
    });
  }

  var rawMemberName = String(body.memberName || "")
    .replace(/[\r\n\t<>]+/g, " ")
    .trim()
    .slice(0, 60);

  var rawMemberPhone = String(body.memberPhone || "")
    .replace(/[\r\n\t<>]+/g, " ")
    .trim()
    .slice(0, 24);

  var rawDeviceName = String(body.deviceName || "Member Device")
    .replace(/[\r\n\t<>]+/g, " ")
    .trim()
    .slice(0, 80) || "Member Device";

  var displayLabel = rawMemberName || rawDeviceName;

  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var qrSheet = getOrCreateTab_(db, "QR_Tokens", QR_TOKEN_HEADERS);
    var qrHeaders = getHeaderMap_(qrSheet);
    var qrRows = sheetToRecords_(qrSheet);
    var qrHash = sha256Hex_(qrToken);
    var nowMs = Date.now();

    var matched = null;
    for (var i = qrRows.length - 1; i >= 0; i--) {
      if (timingSafeEqual_(String(qrRows[i].Token_Hash || ""), qrHash)) {
        matched = qrRows[i];
        break;
      }
    }

    if (!matched) {
      return jsonResponse_({
        success: false,
        code: "INVALID_QR",
        message: "This QR code is not recognized. Ask the Admin for the latest Access QR code."
      });
    }

    var status = String(matched.Status || "").toLowerCase();
    var expMs = Date.parse(String(matched.Expires_At || ""));
    if (status === "replaced") {
      return jsonResponse_({
        success: false,
        code: "QR_REPLACED",
        message: "A newer Access QR code was generated. Please scan the latest QR code from the Admin."
      });
    }
    if (status !== "active" || !isFinite(expMs) || expMs <= nowMs) {
      if (status === "active") {
        qrSheet.getRange(matched._rowIndex, qrHeaders.Status).setValue("Expired");
      }
      return jsonResponse_({
        success: false,
        code: "QR_EXPIRED",
        message: "This Access QR code has expired (2-minute limit). Ask the Admin to generate a new one."
      });
    }

    // IMPORTANT: Keep the universal QR token ACTIVE for its full 2-minute window
    // so multiple church members/devices can scan the exact same QR code.

    var devicesSheet = getOrCreateTab_(db, "Devices", DEVICE_HEADERS);
    var deviceHeaders = getHeaderMap_(devicesSheet);
    var deviceId = "dev_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12);
    var rawDeviceToken = randomToken_("dev_tok_", 2);
    var deviceTokenHash = sha256Hex_(rawDeviceToken);
    var nowIso = new Date(nowMs).toISOString();

    var rowLen = Math.max(devicesSheet.getLastColumn(), DEVICE_HEADERS.length);
    var newRow = [];
    for (var c = 0; c < rowLen; c++) newRow.push("");
    var recordMap = {
      Device_ID: deviceId,
      Device_Name: rawDeviceName,
      Token_Hash: deviceTokenHash,
      Created_At: nowIso,
      Last_Seen: nowIso,
      Status: "Active",
      Member_Name: rawMemberName,
      Member_Phone: rawMemberPhone
    };
    Object.keys(recordMap).forEach(function(key) {
      if (deviceHeaders[key]) newRow[deviceHeaders[key] - 1] = recordMap[key];
    });
    devicesSheet.appendRow(newRow);

    return jsonResponse_({
      success: true,
      deviceToken: rawDeviceToken,
      token: rawDeviceToken,
      device: {
        id: deviceId,
        name: displayLabel,
        deviceName: rawDeviceName,
        memberName: rawMemberName,
        memberPhone: rawMemberPhone,
        createdAt: nowIso,
        lastSeen: nowIso,
        status: "Active"
      },
      user: {
        id: deviceId,
        username: deviceId,
        name: displayLabel,
        displayName: displayLabel,
        memberName: rawMemberName,
        memberPhone: rawMemberPhone,
        role: "device",
        status: "Active",
        createdAt: nowIso,
        lastLogin: nowIso
      }
    });
  });
}

/* ==================== DEVICE VERIFICATION & MANAGEMENT ==================== */

function findDeviceByToken_(rawToken, touchLastSeen) {
  var token = String(rawToken || "").trim();
  if (!token || token.length < 24) return null;
  var tokenHash = sha256Hex_(token);
  var db = getDbSpreadsheet_();
  var sheet = getOrCreateTab_(db, "Devices", DEVICE_HEADERS);
  var rows = sheetToRecords_(sheet);
  for (var i = rows.length - 1; i >= 0; i--) {
    var d = rows[i];
    if (timingSafeEqual_(String(d.Token_Hash || ""), tokenHash)) {
      if (String(d.Status || "").toLowerCase() !== "active") {
        return {
          error: {
            success: false,
            code: "DEVICE_REVOKED",
            message: "This device's access has been revoked by the Admin. Scan a new Access QR code to rejoin."
          }
        };
      }
      var lastSeenIso = String(d.Last_Seen || "");
      var nowMs = Date.now();
      var lastMs = Date.parse(lastSeenIso);
      if (touchLastSeen && (!isFinite(lastMs) || (nowMs - lastMs) >= LAST_SEEN_THROTTLE_MS)) {
        try {
          var hMap = getHeaderMap_(sheet);
          lastSeenIso = new Date(nowMs).toISOString();
          sheet.getRange(d._rowIndex, hMap.Last_Seen).setValue(lastSeenIso);
        } catch (ignored) {}
      }
      return {
        device: {
          id: String(d.Device_ID || ""),
          name: String(d.Device_Name || "Member Device"),
          createdAt: String(d.Created_At || ""),
          lastSeen: lastSeenIso,
          status: "Active"
        },
        sheet: sheet,
        rowIndex: d._rowIndex
      };
    }
  }
  return null;
}

function authorizeCaller_(rawToken, touchLastSeen) {
  var token = String(rawToken || "").trim();
  if (!token) {
    return {
      ok: false,
      response: {
        success: false,
        code: "UNAUTHORIZED",
        message: "Authorization required. Scan the church Access QR code to continue."
      }
    };
  }

  // Check Admin session token first if prefixed
  if (token.indexOf("adm_tok_") === 0) {
    var adminFound = findAdminSessionByToken_(token);
    if (!adminFound || adminFound.error) {
      return {
        ok: false,
        response: (adminFound && adminFound.error) || { success: false, code: "UNAUTHORIZED", message: "Admin session expired. Please sign in again." }
      };
    }
    return {
      ok: true,
      role: "admin",
      user: {
        id: String(adminFound.admin.Admin_ID),
        username: String(adminFound.admin.Username),
        name: String(adminFound.admin.Username),
        displayName: "Pastor / Admin",
        role: "admin",
        status: "Active"
      },
      expiresAt: String(adminFound.session.Expires_At || "")
    };
  }

  // Check Authorized Device token
  var devFound = findDeviceByToken_(token, touchLastSeen);
  if (devFound && devFound.device) {
    return {
      ok: true,
      role: "device",
      device: devFound.device,
      user: {
        id: devFound.device.id,
        username: devFound.device.id,
        name: devFound.device.name,
        displayName: devFound.device.name,
        role: "device",
        status: "Active",
        createdAt: devFound.device.createdAt,
        lastLogin: devFound.device.lastSeen
      }
    };
  }
  if (devFound && devFound.error) {
    return { ok: false, response: devFound.error };
  }

  return {
    ok: false,
    response: {
      success: false,
      code: "DEVICE_REVOKED",
      message: "Device not authorized. Please scan the church Access QR code."
    }
  };
}

function handleVerifyAuth_(body) {
  var auth = authorizeCaller_(body.token, true);
  if (!auth.ok) return jsonResponse_(auth.response);
  return jsonResponse_({
    success: true,
    role: auth.role,
    device: auth.device || null,
    user: auth.user,
    expiresAt: auth.expiresAt || null
  });
}

function handleLogout_(body) {
  var token = String(body.token || "").trim();
  if (!token) return jsonResponse_({ success: true });
  return withScriptLock_(function() {
    if (token.indexOf("adm_tok_") === 0) {
      var found = findAdminSessionByToken_(token);
      if (found && found.session && found.sessionsSheet) {
        var sMap = getHeaderMap_(found.sessionsSheet);
        found.sessionsSheet.getRange(found.session._rowIndex, sMap.Status).setValue("Logged_Out");
      }
    } else if (body.revokeDevice !== false) {
      var devFound = findDeviceByToken_(token, false);
      if (devFound && devFound.sheet && devFound.rowIndex) {
        var dMap = getHeaderMap_(devFound.sheet);
        devFound.sheet.getRange(devFound.rowIndex, dMap.Status).setValue("Signed_Out");
      }
    }
    return jsonResponse_({ success: true });
  });
}

function handleListDevices_() {
  var db = getDbSpreadsheet_();
  var sheet = getOrCreateTab_(db, "Devices", DEVICE_HEADERS);
  var rows = sheetToRecords_(sheet);
  var devices = rows.reverse().map(function(d) {
    // NEVER expose Token_Hash to the frontend!
    return {
      Device_ID: String(d.Device_ID || ""),
      Device_Name: String(d.Device_Name || "Member Device"),
      Member_Name: String(d.Member_Name || ""),
      Member_Phone: String(d.Member_Phone || ""),
      Created_At: String(d.Created_At || ""),
      Last_Seen: String(d.Last_Seen || ""),
      Status: String(d.Status || "Active")
    };
  });
  return jsonResponse_({ success: true, devices: devices });
}

function handleRevokeDevice_(body) {
  var deviceId = String(body.deviceId || "").trim();
  if (!deviceId) {
    return jsonResponse_({ success: false, code: "INVALID_INPUT", message: "deviceId is required." });
  }
  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var sheet = getOrCreateTab_(db, "Devices", DEVICE_HEADERS);
    var hMap = getHeaderMap_(sheet);
    var rows = sheetToRecords_(sheet);
    var found = false;
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].Device_ID || "") === deviceId) {
        sheet.getRange(rows[i]._rowIndex, hMap.Status).setValue("Revoked");
        found = true;
      }
    }
    if (!found) {
      return jsonResponse_({ success: false, code: "NOT_FOUND", message: "Device not found." });
    }
    return jsonResponse_({ success: true, revokedDeviceId: deviceId });
  });
}

function handleRevokeAllDevices_() {
  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var sheet = getOrCreateTab_(db, "Devices", DEVICE_HEADERS);
    var hMap = getHeaderMap_(sheet);
    var rows = sheetToRecords_(sheet);
    var count = 0;
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].Status || "").toLowerCase() === "active") {
        sheet.getRange(rows[i]._rowIndex, hMap.Status).setValue("Revoked");
        count++;
      }
    }
    return jsonResponse_({ success: true, revokedCount: count });
  });
}

/* ==================== PROTECTED VIDEO LIBRARY API ==================== */

function isRowVisible_(item) {
  var v = item.Visible;
  if (v === undefined || v === null || v === "") return true;
  if (v === false) return false;
  var s = String(v).trim().toLowerCase();
  return s !== "false" && s !== "no" && s !== "0" && s !== "hidden";
}

function handleGetLibrary_(body) {
  var auth = authorizeCaller_(body.token, true);
  if (!auth.ok) return jsonResponse_(auth.response);

  var includeHidden = Boolean(body.includeHidden) && auth.role === "admin";
  var forceRefresh = Boolean(body.forceRefresh);

  if (!includeHidden && !forceRefresh) {
    var cachedJson = getCachedPublicLibraryJson_();
    if (cachedJson) {
      return rawJsonResponse_(cachedJson);
    }
  }

  var ss = getLibrarySpreadsheet_();

  var videos = sheetToRecords_(ss.getSheetByName("Videos")).map(stripInternal_);
  var playlists = sheetToRecords_(ss.getSheetByName("Playlists")).map(stripInternal_);
  var sections = sheetToRecords_(ss.getSheetByName("Sections")).map(stripInternal_);

  if (!includeHidden) {
    videos = videos.filter(isRowVisible_);
    playlists = playlists.filter(isRowVisible_);
    sections = sections.filter(isRowVisible_);
  }

  var payloadStr = JSON.stringify({
    success: true,
    cached: false,
    updatedAt: new Date().toISOString(),
    videos: videos,
    playlists: playlists,
    sections: sections
  });

  if (!includeHidden) {
    setCachedPublicLibraryJson_(payloadStr);
  }

  return rawJsonResponse_(payloadStr);
}

function upsertLibraryRowById_(sheet, requiredCols, idValue, item) {
  var lastCol = Math.max(sheet.getLastColumn(), requiredCols.length, 1);
  var existingHeaders = sheet.getLastRow() > 0
    ? sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) { return String(h).trim(); }).filter(Boolean)
    : [];
  if (!existingHeaders.length) {
    existingHeaders = requiredCols.slice();
    sheet.getRange(1, 1, 1, existingHeaders.length).setValues([existingHeaders]);
  } else {
    requiredCols.forEach(function(col) {
      if (existingHeaders.indexOf(col) === -1) {
        existingHeaders.push(col);
        sheet.getRange(1, existingHeaders.length).setValue(col);
      }
    });
  }
  var idCol = existingHeaders.indexOf("ID");
  var values = sheet.getDataRange().getValues();
  var rowValues = existingHeaders.map(function(h) {
    if (h === "ID") return idValue;
    return item && item[h] !== undefined && item[h] !== null ? item[h] : "";
  });
  for (var r = 1; r < values.length; r++) {
    if (String(values[r][idCol] || "") === String(idValue)) {
      sheet.getRange(r + 1, 1, 1, rowValues.length).setValues([rowValues]);
      return "updated";
    }
  }
  sheet.appendRow(rowValues);
  return "inserted";
}

function handleUpsertLibraryItem_(sheetName, requiredCols, body, isVideo) {
  return withScriptLock_(function() {
    var ss = getLibrarySpreadsheet_();
    var sheet = getOrCreateTab_(ss, sheetName, requiredCols);
    var item = body.item || {};
    var idValue = String(body.id || item.ID || (sheetName.toLowerCase().slice(0, 3) + "_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12))).trim();
    item.ID = idValue;
    upsertLibraryRowById_(sheet, requiredCols, idValue, item);
    invalidateLibraryCache_();
    var res = { success: true, id: idValue, item: item };
    if (isVideo) res.video = item;
    return jsonResponse_(res);
  });
}

function handleDeleteLibraryItem_(sheetName, idValue) {
  var targetId = String(idValue || "").trim();
  if (!targetId) return jsonResponse_({ success: false, code: "INVALID_INPUT", message: "Missing ID." });
  return withScriptLock_(function() {
    var ss = getLibrarySpreadsheet_();
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) return jsonResponse_({ success: true, deleted: false });
    var values = sheet.getDataRange().getValues();
    if (values.length < 2) return jsonResponse_({ success: true, deleted: false });
    var headers = values[0].map(function(h) { return String(h).trim(); });
    var idCol = headers.indexOf("ID");
    if (idCol === -1) return jsonResponse_({ success: false, code: "MISSING_ID_COL", message: "ID column not found." });
    for (var r = values.length - 1; r >= 1; r--) {
      if (String(values[r][idCol] || "") === targetId) {
        sheet.deleteRow(r + 1);
        invalidateLibraryCache_();
        return jsonResponse_({ success: true, deleted: true });
      }
    }
    return jsonResponse_({ success: true, deleted: false });
  });
}
