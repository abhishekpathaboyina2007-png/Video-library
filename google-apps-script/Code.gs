/**
 * ============================================================================
 * SHALOM TABERNACLE — UNIFIED GOOGLE APPS SCRIPT BACKEND
 * (v4.0 — Shared Church QR, Member Registration, Request Access & Admin Approval)
 * ============================================================================
 * Paste this ENTIRE file into your PRIVATE "Shalom Tabernacle Database"
 * Google Sheet -> Extensions -> Apps Script -> Code.gs.
 *
 * REQUIRED SCRIPT PROPERTIES (Project Settings -> Script Properties):
 *   1. DB_SPREADSHEET_ID      = ID of "Shalom Tabernacle Database" spreadsheet
 *                               (optional if this script is bound directly to it)
 *   2. LIBRARY_SPREADSHEET_ID = ID of your existing Video Library spreadsheet
 *                               (the one containing Videos, Playlists, Sections tabs)
 *                               You may paste either the bare ID or full sheet URL.
 *
 * OPTIONAL FIRST-RUN SETUP SCRIPT PROPERTIES:
 *   - INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD -> run seedInitialAdmin() ONCE,
 *     then delete INIT_ADMIN_PASSWORD from Script Properties.
 *   - INIT_SHARED_QR_TOKEN (optional) -> run seedSharedQrConfig() ONCE (or
 *     generate the Shared Church QR directly inside the Admin Dashboard).
 *
 * PRIVATE DATABASE TABS (auto-created with exact headers if missing):
 *   1. Members:
 *      Member_ID | Full_Name | Normalized_Name | Registration_Method |
 *      Registration_Date | Approval_Status | Approval_Date | Last_Login |
 *      Device_Info | Credential_Hash | Credential_Salt | Device_Key_Hash |
 *      Approved_By | Notes
 *   2. Access Requests:
 *      Request_ID | Member_ID | Full_Name | Registration_Method |
 *      Request_Date | Approval_Status | Reviewed_Date | Reviewed_By |
 *      Device_Info | Notes
 *   3. Admin Accounts:
 *      Admin_ID | Username | Password_Hash | Salt | Status
 *   4. Authentication Sessions:
 *      Session_ID | User_Type | Member_ID | Token_Hash | Created_At |
 *      Expires_At | Status | Device_Info
 *   5. QR Configuration:
 *      Config_ID | QR_Token_Hash | Label | Created_At | Updated_At |
 *      Updated_By | Status
 *
 * VIDEO LIBRARY TABS (read/write via LIBRARY_SPREADSHEET_ID):
 *   - Videos, Playlists, Sections, Photos
 *   - Uploaded photos are saved inside Google Drive ("Shalom Tabernacle Photos")
 *     and served via fast CDN thumbnails (=w640 / =w1600).
 * ============================================================================
 */

var API_VERSION = "4.0-approval";
var QR_REG_AUTH_TTL_MS = 10 * 60 * 1000;        // 10 minutes to complete name registration after QR scan
var MEMBER_SESSION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days (re-checked against Approval_Status)
var ADMIN_SESSION_MS = 30 * 24 * 60 * 60 * 1000;  // 30 days
var LAST_LOGIN_THROTTLE_MS = 10 * 60 * 1000;    // throttle Last_Login sheet writes to once / 10 min
var LIBRARY_CACHE_PREFIX = "shalom_lib_v4_";
var LIBRARY_CACHE_TTL_SEC = 300;                // 5 min Apps Script cache (auto-cleared on Admin edits)
var LIBRARY_CACHE_CHUNK_SIZE = 85000;           // safely under CacheService 100 KB per-key limit
var HASH_ITERATIONS = 1000;

var MEMBER_HEADERS = [
  "Member_ID",
  "Full_Name",
  "Normalized_Name",
  "Registration_Method",
  "Registration_Date",
  "Approval_Status",
  "Approval_Date",
  "Last_Login",
  "Device_Info",
  "Credential_Hash",
  "Credential_Salt",
  "Device_Key_Hash",
  "Approved_By",
  "Notes"
];

var ACCESS_REQUEST_HEADERS = [
  "Request_ID",
  "Member_ID",
  "Full_Name",
  "Registration_Method",
  "Request_Date",
  "Approval_Status",
  "Reviewed_Date",
  "Reviewed_By",
  "Device_Info",
  "Notes"
];

var ADMIN_HEADERS = ["Admin_ID", "Username", "Password_Hash", "Salt", "Status"];

var SESSION_HEADERS = [
  "Session_ID",
  "User_Type",
  "Member_ID",
  "Token_Hash",
  "Created_At",
  "Expires_At",
  "Status",
  "Device_Info"
];

var QR_CONFIG_HEADERS = [
  "Config_ID",
  "QR_Token_Hash",
  "Label",
  "Created_At",
  "Updated_At",
  "Updated_By",
  "Status"
];

var VIDEO_COLS = ["ID", "Title", "YouTube_URL", "YouTube_ID", "Audio_URL", "Category", "Preacher", "Description", "Date_Added", "Featured", "Visible"];
var PLAYLIST_COLS = ["ID", "Title", "YouTube_URL", "Playlist_ID", "Category", "Preacher", "Description", "Thumbnail_URL", "First_Video_ID", "Date_Added", "Featured", "Visible"];
var SECTION_COLS = ["ID", "Title", "Subtitle", "Description", "Video_IDs", "Category_Filter", "Layout", "Order", "Date_Added", "Visible"];
var PHOTO_COLS = ["ID", "Title", "Category", "Description", "Thumbnail_URL", "Full_URL", "Drive_File_ID", "Date_Added", "Featured", "Order", "Visible"];
var PHOTOS_DRIVE_FOLDER_NAME = "Shalom Tabernacle Photos";
var MAX_PHOTO_UPLOAD_BYTES = 2600000; // 2.6 MB hard cap for pre-compressed uploads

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
      mode: "shared-qr-member-approval"
    }, cb);
  }

  // Never expose video catalog on unauthenticated GET requests.
  if (action === "publicData" || action === "getLibrary") {
    return jsonResponse_({
      success: false,
      code: "AUTH_REQUIRED",
      message: "Authorization required. Please sign in or request church access."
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
        mode: "shared-qr-member-approval"
      });
    }

    // Block unauthenticated publicData access
    if (action === "publicData") {
      return jsonResponse_({
        success: false,
        code: "AUTH_REQUIRED",
        message: "Authorization required. Please sign in or request church access."
      });
    }

    /* ---------- Public Auth & Registration Endpoints ---------- */
    if (action === "adminLogin") {
      return handleAdminLogin_(body);
    }
    if (action === "verifyQrCode") {
      return handleVerifyQrCode_(body);
    }
    if (action === "registerMemberWithQr") {
      return handleRegisterMemberWithQr_(body);
    }
    if (action === "requestAccess") {
      return handleRequestAccess_(body);
    }
    if (action === "memberLogin") {
      return handleMemberLogin_(body);
    }
    if (action === "checkMemberStatus") {
      return handleCheckMemberStatus_(body);
    }

    /* ---------- Authenticated Member / Admin Endpoints ---------- */
    if (action === "verifySession" || action === "verifyDevice") {
      return handleVerifyAuth_(body);
    }
    if (action === "logout") {
      return handleLogout_(body);
    }
    if (action === "getLibrary") {
      return handleGetLibrary_(body);
    }

    if (action === "authorizeDeviceWithQr") {
      return jsonResponse_({
        success: false,
        code: "APP_UPDATE_REQUIRED",
        message: "This app version is outdated. Please update the app or refresh the page to register with Admin approval."
      });
    }

    /* ---------- Admin-Only Operations (Verified Server-Side) ---------- */
    var ADMIN_ACTIONS = {
      configureSharedQr: true,
      generateAccessQr: true,
      getActiveQrStatus: true,
      listMembers: true,
      listDevices: true,
      approveMember: true,
      rejectMember: true,
      deleteMember: true,
      revokeDevice: true,
      changeAdminPassword: true,
      upsertVideo: true,
      deleteVideo: true,
      upsertPlaylist: true,
      deletePlaylist: true,
      upsertSection: true,
      deleteSection: true,
      uploadPhoto: true,
      upsertPhoto: true,
      deletePhoto: true
    };
    if (!ADMIN_ACTIONS[action]) {
      return jsonResponse_({ success: false, code: "UNKNOWN_ACTION", message: "Unknown action: " + action });
    }

    var adminCtx = requireAdmin_(body.token);
    if (!adminCtx.ok) return jsonResponse_(adminCtx.response);

    if (action === "configureSharedQr" || action === "generateAccessQr") {
      return handleConfigureSharedQr_(adminCtx.admin, body);
    }
    if (action === "getActiveQrStatus") {
      return handleGetSharedQrStatus_();
    }
    if (action === "listMembers" || action === "listDevices") {
      return handleListMembers_();
    }
    if (action === "approveMember") {
      return handleApproveMember_(adminCtx.admin, body);
    }
    if (action === "rejectMember" || action === "revokeDevice") {
      return handleRejectMember_(adminCtx.admin, body);
    }
    if (action === "deleteMember") {
      return handleDeleteMember_(adminCtx.admin, body);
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
    if (action === "uploadPhoto") {
      return handleUploadPhoto_(adminCtx.admin, body);
    }
    if (action === "upsertPhoto") {
      return handleUpsertPhoto_(body);
    }
    if (action === "deletePhoto") {
      return handleDeletePhoto_(body.id);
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
    throw new Error(label + " looks like a Published URL (/d/e/...). Copy the ID from the normal Google Sheet editor URL.");
  }
  if (s.indexOf("script.google.com") !== -1) {
    throw new Error(label + " looks like an Apps Script URL, not a Google Sheet ID.");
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
    throw new Error("Cannot open Video Library spreadsheet (id=" + id + "). Google error: " + detail);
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

/**
 * Ensures "Admin Accounts" exists and transparently migrates any rows from
 * legacy "Admins" tab on first run so existing admin logins never break.
 */
function getAdminAccountsSheet_(db) {
  var sheet = getOrCreateTab_(db, "Admin Accounts", ADMIN_HEADERS);
  if (sheet.getLastRow() <= 1) {
    var legacy = db.getSheetByName("Admins");
    if (legacy && legacy.getLastRow() > 1) {
      var legacyRows = sheetToRecords_(legacy);
      legacyRows.forEach(function(a) {
        if (a.Username && a.Password_Hash) {
          sheet.appendRow([
            String(a.Admin_ID || ("adm_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12))),
            String(a.Username || "").trim().toLowerCase(),
            String(a.Password_Hash || ""),
            String(a.Salt || ""),
            String(a.Status || "Active")
          ]);
        }
      });
    }
  }
  return sheet;
}

/**
 * Ensures "Authentication Sessions" exists and migrates active Admin sessions
 * from legacy "Sessions" tab if present.
 */
function getAuthSessionsSheet_(db) {
  var sheet = getOrCreateTab_(db, "Authentication Sessions", SESSION_HEADERS);
  if (sheet.getLastRow() <= 1) {
    var legacy = db.getSheetByName("Sessions");
    if (legacy && legacy.getLastRow() > 1) {
      var legacyRows = sheetToRecords_(legacy);
      var now = Date.now();
      legacyRows.forEach(function(s) {
        var expMs = Date.parse(String(s.Expires_At || ""));
        if (String(s.Status || "").toLowerCase() === "active" && isFinite(expMs) && expMs > now) {
          sheet.appendRow([
            String(s.Session_ID || ""),
            String(s.User_Type || "Admin"),
            String(s.Member_ID || ""),
            String(s.Token_Hash || ""),
            String(s.Created_At || new Date().toISOString()),
            String(s.Expires_At || ""),
            "Active",
            ""
          ]);
        }
      });
    }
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

function appendMappedRow_(sheet, requiredHeaders, recordMap) {
  var hMap = getHeaderMap_(sheet);
  var rowLen = Math.max(sheet.getLastColumn(), requiredHeaders.length);
  var row = [];
  for (var c = 0; c < rowLen; c++) row.push("");
  Object.keys(recordMap).forEach(function(k) {
    if (hMap[k]) row[hMap[k] - 1] = recordMap[k];
  });
  sheet.appendRow(row);
}

function setCellIfColumn_(sheet, rowIndex, hMap, colName, value) {
  if (hMap[colName]) {
    sheet.getRange(rowIndex, hMap[colName]).setValue(value);
  }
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
  } catch (e) {}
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

/* ==================== CRYPTO & SANITIZATION HELPERS ==================== */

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

function hashPassword_(secret, salt) {
  var current = String(salt) + ":" + String(secret);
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

function sanitizeText_(raw, maxLen) {
  return String(raw || "")
    .replace(/[\r\n\t<>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen || 80);
}

function normalizeName_(raw) {
  return sanitizeText_(raw, 80).toLowerCase();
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

/* ==================== ONE-TIME SETUP FUNCTIONS ==================== */

function seedInitialAdmin() {
  var props = PropertiesService.getScriptProperties();
  var username = String(props.getProperty("INIT_ADMIN_USERNAME") || "admin").trim().toLowerCase();
  var password = String(props.getProperty("INIT_ADMIN_PASSWORD") || "");
  if (password.length < 8) {
    throw new Error("Set INIT_ADMIN_PASSWORD (min 8 chars) in Script Properties before running seedInitialAdmin().");
  }
  var db = getDbSpreadsheet_();
  var sheet = getAdminAccountsSheet_(db);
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
 * Optional: Run ONCE from Apps Script editor if you want to seed the Shared Church QR
 * from Script Property INIT_SHARED_QR_TOKEN. You can also generate & download it
 * directly from the Admin Dashboard -> Access QR & Members tab.
 */
function seedSharedQrConfig() {
  var props = PropertiesService.getScriptProperties();
  var rawQr = String(props.getProperty("INIT_SHARED_QR_TOKEN") || "").trim();
  if (!rawQr) {
    rawQr = randomToken_("SHALOM-CHURCH-QR-", 2);
  }
  if (rawQr.length < 16) {
    throw new Error("INIT_SHARED_QR_TOKEN must be at least 16 characters.");
  }
  var db = getDbSpreadsheet_();
  var qrSheet = getOrCreateTab_(db, "QR Configuration", QR_CONFIG_HEADERS);
  var hMap = getHeaderMap_(qrSheet);
  var existing = sheetToRecords_(qrSheet);
  var nowIso = new Date().toISOString();
  for (var i = 0; i < existing.length; i++) {
    if (String(existing[i].Status || "").toLowerCase() === "active") {
      setCellIfColumn_(qrSheet, existing[i]._rowIndex, hMap, "Status", "Replaced");
      setCellIfColumn_(qrSheet, existing[i]._rowIndex, hMap, "Updated_At", nowIso);
    }
  }
  appendMappedRow_(qrSheet, QR_CONFIG_HEADERS, {
    Config_ID: "qr_" + Utilities.getUuid().replace(/-/g, "").slice(0, 10),
    QR_Token_Hash: sha256Hex_(rawQr),
    Label: "Shalom Tabernacle Shared Church QR",
    Created_At: nowIso,
    Updated_At: nowIso,
    Updated_By: "script_seed",
    Status: "Active"
  });
  Logger.log("Shared Church QR saved (hash stored). Token value (save/generate QR image): " + rawQr);
}

/**
 * Run ONCE from Apps Script editor to initialize all 5 database tabs and approve
 * Google Sheets permissions for both spreadsheets.
 */
function authorizeAllSpreadsheets() {
  var db = getDbSpreadsheet_();
  var members = getOrCreateTab_(db, "Members", MEMBER_HEADERS);
  var requests = getOrCreateTab_(db, "Access Requests", ACCESS_REQUEST_HEADERS);
  var admins = getAdminAccountsSheet_(db);
  var sessions = getAuthSessionsSheet_(db);
  var qrConfig = getOrCreateTab_(db, "QR Configuration", QR_CONFIG_HEADERS);
  Logger.log(
    "DB OK: " + db.getName() +
    " | Members=" + Math.max(0, members.getLastRow() - 1) +
    ", Access Requests=" + Math.max(0, requests.getLastRow() - 1) +
    ", Admin Accounts=" + Math.max(0, admins.getLastRow() - 1) +
    ", Authentication Sessions=" + Math.max(0, sessions.getLastRow() - 1) +
    ", QR Configuration=" + Math.max(0, qrConfig.getLastRow() - 1)
  );

  var lib = getLibrarySpreadsheet_();
  var v = lib.getSheetByName("Videos");
  var p = lib.getSheetByName("Playlists");
  var s = lib.getSheetByName("Sections");
  var ph = getOrCreateTab_(lib, "Photos", PHOTO_COLS);
  var folder = getOrCreatePhotosDriveFolder_();
  Logger.log(
    "LIBRARY OK: " + lib.getName() +
    " | Videos=" + (v ? Math.max(0, v.getLastRow() - 1) : "MISSING") +
    ", Playlists=" + (p ? Math.max(0, p.getLastRow() - 1) : "MISSING") +
    ", Sections=" + (s ? Math.max(0, s.getLastRow() - 1) : "MISSING") +
    ", Photos=" + Math.max(0, ph.getLastRow() - 1) +
    " | Drive Folder=" + folder.getName() + " (" + folder.getId() + ")"
  );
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
    var adminsSheet = getAdminAccountsSheet_(db);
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

    var sessionsSheet = getAuthSessionsSheet_(db);
    var rawToken = randomToken_("adm_tok_", 2);
    var tokenHash = sha256Hex_(rawToken);
    var sessionId = "ses_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12);
    var nowIso = new Date().toISOString();
    var expiresAt = new Date(Date.now() + ADMIN_SESSION_MS).toISOString();

    appendMappedRow_(sessionsSheet, SESSION_HEADERS, {
      Session_ID: sessionId,
      User_Type: "Admin",
      Member_ID: String(found.Admin_ID),
      Token_Hash: tokenHash,
      Created_At: nowIso,
      Expires_At: expiresAt,
      Status: "Active",
      Device_Info: sanitizeText_(body.deviceInfo || "", 120)
    });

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
  var sessionsSheet = getAuthSessionsSheet_(db);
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
      var adminsSheet = getAdminAccountsSheet_(db);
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
    var adminsSheet = getAdminAccountsSheet_(db);
    var adminHeaderMap = getHeaderMap_(adminsSheet);
    var newSalt = randomToken_("s_", 2);
    var newHash = hashPassword_(newPassword, newSalt);
    setCellIfColumn_(adminsSheet, admin._rowIndex, adminHeaderMap, "Password_Hash", newHash);
    setCellIfColumn_(adminsSheet, admin._rowIndex, adminHeaderMap, "Salt", newSalt);

    var sessionsSheet = getAuthSessionsSheet_(db);
    var sHeaders = getHeaderMap_(sessionsSheet);
    var sessions = sheetToRecords_(sessionsSheet);
    for (var i = 0; i < sessions.length; i++) {
      if (String(sessions[i].User_Type) === "Admin" && String(sessions[i].Member_ID) === String(admin.Admin_ID) && String(sessions[i].Status) === "Active") {
        setCellIfColumn_(sessionsSheet, sessions[i]._rowIndex, sHeaders, "Status", "Revoked");
      }
    }
    var rawToken = randomToken_("adm_tok_", 2);
    var tokenHash = sha256Hex_(rawToken);
    var sessionId = "ses_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12);
    var nowIso = new Date().toISOString();
    var expiresAt = new Date(Date.now() + ADMIN_SESSION_MS).toISOString();

    appendMappedRow_(sessionsSheet, SESSION_HEADERS, {
      Session_ID: sessionId,
      User_Type: "Admin",
      Member_ID: String(admin.Admin_ID),
      Token_Hash: tokenHash,
      Created_At: nowIso,
      Expires_At: expiresAt,
      Status: "Active",
      Device_Info: ""
    });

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

/* ==================== SHARED CHURCH QR CONFIGURATION & VERIFICATION ==================== */

function handleConfigureSharedQr_(admin, body) {
  var customQr = String(body.customQrCode || "").trim();
  if (customQr && customQr.length < 16) {
    return jsonResponse_({
      success: false,
      code: "INVALID_INPUT",
      message: "Shared QR code text must be at least 16 characters (or leave blank to auto-generate a secure shared QR)."
    });
  }
  var label = sanitizeText_(body.label || "Shalom Tabernacle Shared Church QR", 80) || "Shalom Tabernacle Shared Church QR";

  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var qrSheet = getOrCreateTab_(db, "QR Configuration", QR_CONFIG_HEADERS);
    var hMap = getHeaderMap_(qrSheet);
    var existing = sheetToRecords_(qrSheet);
    var nowIso = new Date().toISOString();

    for (var i = 0; i < existing.length; i++) {
      if (String(existing[i].Status || "").toLowerCase() === "active") {
        setCellIfColumn_(qrSheet, existing[i]._rowIndex, hMap, "Status", "Replaced");
        setCellIfColumn_(qrSheet, existing[i]._rowIndex, hMap, "Updated_At", nowIso);
      }
    }

    var rawQrToken = customQr || randomToken_("SHALOM-CHURCH-QR-", 2);
    var tokenHash = sha256Hex_(rawQrToken);
    var configId = "qr_" + Utilities.getUuid().replace(/-/g, "").slice(0, 10);

    appendMappedRow_(qrSheet, QR_CONFIG_HEADERS, {
      Config_ID: configId,
      QR_Token_Hash: tokenHash,
      Label: label,
      Created_At: nowIso,
      Updated_At: nowIso,
      Updated_By: String(admin.Username || "admin"),
      Status: "Active"
    });

    return jsonResponse_({
      success: true,
      qrToken: rawQrToken,
      configId: configId,
      label: label,
      createdAt: nowIso,
      sharedPermanent: true
    });
  });
}

function handleGetSharedQrStatus_() {
  var db = getDbSpreadsheet_();
  var qrSheet = getOrCreateTab_(db, "QR Configuration", QR_CONFIG_HEADERS);
  var rows = sheetToRecords_(qrSheet);
  var active = null;
  for (var i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i].Status || "").toLowerCase() === "active") {
      active = {
        configId: String(rows[i].Config_ID || ""),
        label: String(rows[i].Label || "Shalom Tabernacle Shared Church QR"),
        createdAt: String(rows[i].Created_At || ""),
        updatedAt: String(rows[i].Updated_At || ""),
        updatedBy: String(rows[i].Updated_By || ""),
        status: "Active"
      };
      break;
    }
  }
  return jsonResponse_({
    success: true,
    active: Boolean(active),
    qr: active,
    sharedPermanent: true,
    serverNow: new Date().toISOString()
  });
}

/**
 * Step 1 of Option A (Sign in with QR Code):
 * Verifies the shared church QR code against "QR Configuration".
 * Returns a short-lived, single-use qrVerificationToken stored (hashed) in
 * "Authentication Sessions" so callers cannot bypass QR verification.
 */
function handleVerifyQrCode_(body) {
  var qrToken = String(body.qrToken || body.token || "").trim();
  if (!qrToken || qrToken.length < 16) {
    return jsonResponse_({
      success: false,
      code: "INVALID_QR",
      message: "This QR code is not a valid Shalom Tabernacle church QR code."
    });
  }

  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var qrSheet = getOrCreateTab_(db, "QR Configuration", QR_CONFIG_HEADERS);
    var rows = sheetToRecords_(qrSheet);
    var qrHash = sha256Hex_(qrToken);

    var matched = null;
    for (var i = rows.length - 1; i >= 0; i--) {
      if (timingSafeEqual_(String(rows[i].QR_Token_Hash || ""), qrHash)) {
        matched = rows[i];
        break;
      }
    }

    if (!matched) {
      return jsonResponse_({
        success: false,
        code: "INVALID_QR",
        message: "Unrecognized QR code. Please scan the official Shalom Tabernacle church QR code."
      });
    }

    if (String(matched.Status || "").toLowerCase() !== "active") {
      return jsonResponse_({
        success: false,
        code: "QR_REPLACED",
        message: "This QR code is no longer active. Please scan the current church QR code or use Request Access."
      });
    }

    // Create a short-lived registration authorization token (single-use, 10-minute TTL)
    var sessionsSheet = getAuthSessionsSheet_(db);
    var rawVerifyToken = randomToken_("qrreg_", 2);
    var verifyHash = sha256Hex_(rawVerifyToken);
    var sessionId = "ses_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12);
    var nowMs = Date.now();
    var nowIso = new Date(nowMs).toISOString();
    var expiresAt = new Date(nowMs + QR_REG_AUTH_TTL_MS).toISOString();

    appendMappedRow_(sessionsSheet, SESSION_HEADERS, {
      Session_ID: sessionId,
      User_Type: "QR_REG_AUTH",
      Member_ID: String(matched.Config_ID || "shared_qr"),
      Token_Hash: verifyHash,
      Created_At: nowIso,
      Expires_At: expiresAt,
      Status: "Active",
      Device_Info: sanitizeText_(body.deviceInfo || "", 120)
    });

    return jsonResponse_({
      success: true,
      qrVerificationToken: rawVerifyToken,
      expiresAt: expiresAt,
      validitySeconds: Math.round(QR_REG_AUTH_TTL_MS / 1000)
    });
  });
}

/* ==================== MEMBER REGISTRATION, REQUEST ACCESS & DUPLICATE PROTECTION ==================== */

function toPublicMember_(m) {
  return {
    memberId: String(m.Member_ID || ""),
    fullName: String(m.Full_Name || ""),
    registrationMethod: String(m.Registration_Method || ""),
    registrationDate: String(m.Registration_Date || ""),
    approvalStatus: String(m.Approval_Status || "PENDING").toUpperCase(),
    approvalDate: String(m.Approval_Date || ""),
    lastLogin: String(m.Last_Login || ""),
    deviceInfo: String(m.Device_Info || "")
  };
}

function createPendingMemberCore_(db, params) {
  var fullName = sanitizeText_(params.fullName, 80);
  var normalizedName = normalizeName_(fullName);
  var passcode = String(params.passcode || "");
  var deviceKey = String(params.deviceKey || "").trim();
  var method = params.method === "QR" ? "QR" : "Request Access";
  var autoApprove = Boolean(params.autoApprove && method === "QR");
  var deviceInfo = sanitizeText_(params.deviceInfo || "Unknown Device", 120);

  if (fullName.length < 2) {
    return {
      ok: false,
      response: { success: false, code: "INVALID_NAME", message: "Please enter your full name (at least 2 characters)." }
    };
  }
  if (passcode.length < 4 && deviceKey.length < 24) {
    return {
      ok: false,
      response: { success: false, code: "INVALID_PASSCODE", message: "Please choose a Personal PIN / Passcode (at least 4 characters)." }
    };
  }
  if (passcode && passcode.length < 4) {
    return {
      ok: false,
      response: { success: false, code: "INVALID_PASSCODE", message: "Personal PIN / Passcode must be at least 4 characters." }
    };
  }

  var membersSheet = getOrCreateTab_(db, "Members", MEMBER_HEADERS);
  var requestsSheet = getOrCreateTab_(db, "Access Requests", ACCESS_REQUEST_HEADERS);
  var members = sheetToRecords_(membersSheet);
  var mMap = getHeaderMap_(membersSheet);

  var deviceKeyHash = deviceKey.length >= 24 ? sha256Hex_(deviceKey) : "";
  var nowIso = new Date().toISOString();

  // Duplicate check #1: Same device already has a PENDING or APPROVED registration
  for (var i = members.length - 1; i >= 0; i--) {
    var existing = members[i];
    var st = String(existing.Approval_Status || "").toUpperCase();
    if (deviceKeyHash && existing.Device_Key_Hash && timingSafeEqual_(String(existing.Device_Key_Hash), deviceKeyHash)) {
      if (autoApprove && st === "PENDING") {
        // Member previously requested access from this same device and now verified the official church QR code
        setCellIfColumn_(membersSheet, existing._rowIndex, mMap, "Approval_Status", "APPROVED");
        setCellIfColumn_(membersSheet, existing._rowIndex, mMap, "Approval_Date", nowIso);
        setCellIfColumn_(membersSheet, existing._rowIndex, mMap, "Last_Login", nowIso);
        setCellIfColumn_(membersSheet, existing._rowIndex, mMap, "Registration_Method", "QR");
        setCellIfColumn_(membersSheet, existing._rowIndex, mMap, "Approved_By", "QR Verified");
        setCellIfColumn_(membersSheet, existing._rowIndex, mMap, "Notes", "Auto-approved via church QR scan");
        if (deviceInfo) {
          setCellIfColumn_(membersSheet, existing._rowIndex, mMap, "Device_Info", deviceInfo);
        }
        var existingPublic = toPublicMember_(existing);
        existingPublic.registrationMethod = "QR";
        existingPublic.approvalStatus = "APPROVED";
        existingPublic.approvalDate = nowIso;
        existingPublic.lastLogin = nowIso;
        return { ok: true, member: existingPublic, requestId: "", upgradedFromPending: true };
      }
      if (st === "PENDING" || st === "APPROVED") {
        return {
          ok: false,
          response: {
            success: false,
            code: st === "APPROVED" ? "ALREADY_APPROVED" : "DUPLICATE_PENDING",
            approvalStatus: st,
            member: toPublicMember_(existing),
            message: st === "APPROVED"
              ? "This device already has an approved registration (" + existing.Full_Name + "). Sign in using your PIN or Quick Sign In."
              : "A registration for " + existing.Full_Name + " is already pending Admin approval on this device."
          }
        };
      }
    }
  }

  // Duplicate check #2: Same normalized full name already PENDING or APPROVED
  for (var j = members.length - 1; j >= 0; j--) {
    var sameName = members[j];
    var sameStatus = String(sameName.Approval_Status || "").toUpperCase();
    if (String(sameName.Normalized_Name || "") === normalizedName && (sameStatus === "PENDING" || sameStatus === "APPROVED")) {
      return {
        ok: false,
        response: {
          success: false,
          code: "DUPLICATE_NAME",
          approvalStatus: sameStatus,
          message: sameStatus === "APPROVED"
            ? "An approved member with this name already exists. Sign in with your Member ID/Name and Personal PIN, or include your surname/initial if you are a different person."
            : "A registration under this name is already pending Admin approval. Please wait for approval or add your surname/initial if you are a different person."
        }
      };
    }
  }

  var memberId = "MEM-" + Utilities.getUuid().replace(/-/g, "").slice(0, 8).toUpperCase();
  var requestId = autoApprove ? "" : ("REQ-" + Utilities.getUuid().replace(/-/g, "").slice(0, 8).toUpperCase());
  var approvalStatus = autoApprove ? "APPROVED" : "PENDING";

  var credSalt = randomToken_("ms_", 2);
  var secretToHash = passcode || deviceKey;
  var credHash = hashPassword_(secretToHash, credSalt);

  appendMappedRow_(membersSheet, MEMBER_HEADERS, {
    Member_ID: memberId,
    Full_Name: fullName,
    Normalized_Name: normalizedName,
    Registration_Method: method,
    Registration_Date: nowIso,
    Approval_Status: approvalStatus,
    Approval_Date: autoApprove ? nowIso : "",
    Last_Login: autoApprove ? nowIso : "",
    Device_Info: deviceInfo,
    Credential_Hash: credHash,
    Credential_Salt: credSalt,
    Device_Key_Hash: deviceKeyHash,
    Approved_By: autoApprove ? "QR Verified" : "",
    Notes: autoApprove ? "Auto-approved via church QR scan" : "Awaiting Admin approval"
  });

  if (!autoApprove) {
    appendMappedRow_(requestsSheet, ACCESS_REQUEST_HEADERS, {
      Request_ID: requestId,
      Member_ID: memberId,
      Full_Name: fullName,
      Registration_Method: method,
      Request_Date: nowIso,
      Approval_Status: "PENDING",
      Reviewed_Date: "",
      Reviewed_By: "",
      Device_Info: deviceInfo,
      Notes: "Submitted via " + method
    });
  }

  return {
    ok: true,
    member: {
      memberId: memberId,
      fullName: fullName,
      registrationMethod: method,
      registrationDate: nowIso,
      approvalStatus: approvalStatus,
      approvalDate: autoApprove ? nowIso : "",
      lastLogin: autoApprove ? nowIso : "",
      deviceInfo: deviceInfo
    },
    requestId: requestId
  };
}

/**
 * Step 2 of Option A (Sign in with QR Code):
 * Strictly requires a valid, unexpired, unused qrVerificationToken created by verifyQrCode.
 * Auto-approves the member and immediately returns a real authenticated session token
 * so the member enters the Home tab without waiting for Admin approval.
 */
function handleRegisterMemberWithQr_(body) {
  var verifyToken = String(body.qrVerificationToken || "").trim();
  if (!verifyToken || verifyToken.length < 24) {
    return jsonResponse_({
      success: false,
      code: "QR_VERIFICATION_REQUIRED",
      message: "QR verification is required before registering. Please scan the church QR code first."
    });
  }

  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var sessionsSheet = getAuthSessionsSheet_(db);
    var sMap = getHeaderMap_(sessionsSheet);
    var sessions = sheetToRecords_(sessionsSheet);
    var verifyHash = sha256Hex_(verifyToken);
    var nowMs = Date.now();

    var matchedSession = null;
    for (var i = sessions.length - 1; i >= 0; i--) {
      if (String(sessions[i].User_Type || "") !== "QR_REG_AUTH") continue;
      if (timingSafeEqual_(String(sessions[i].Token_Hash || ""), verifyHash)) {
        matchedSession = sessions[i];
        break;
      }
    }

    if (!matchedSession) {
      return jsonResponse_({
        success: false,
        code: "QR_VERIFICATION_REQUIRED",
        message: "Invalid QR verification session. Please scan the church QR code again."
      });
    }

    var st = String(matchedSession.Status || "").toLowerCase();
    var expMs = Date.parse(String(matchedSession.Expires_At || ""));
    if (st === "used") {
      return jsonResponse_({
        success: false,
        code: "QR_TOKEN_USED",
        message: "This QR verification has already been used. Please sign in or scan the church QR code again."
      });
    }
    if (st !== "active" || !isFinite(expMs) || expMs <= nowMs) {
      if (st === "active") {
        setCellIfColumn_(sessionsSheet, matchedSession._rowIndex, sMap, "Status", "Expired");
      }
      return jsonResponse_({
        success: false,
        code: "QR_VERIFICATION_EXPIRED",
        message: "QR verification timed out. Please scan the church QR code again."
      });
    }

    var deviceInfo = sanitizeText_(body.deviceInfo || body.deviceName || "Unknown Device", 120);
    var created = createPendingMemberCore_(db, {
      fullName: body.fullName || body.memberName,
      passcode: body.passcode,
      deviceKey: body.deviceKey,
      method: "QR",
      autoApprove: true,
      deviceInfo: deviceInfo
    });

    if (!created.ok) {
      return jsonResponse_(created.response);
    }

    // Consume the short-lived registration authorization so it cannot be replayed
    setCellIfColumn_(sessionsSheet, matchedSession._rowIndex, sMap, "Status", "Used");

    // Issue a real server-side Member session token for immediate Home access
    var rawToken = randomToken_("mem_tok_", 2);
    var tokenHash = sha256Hex_(rawToken);
    var sessionId = "ses_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12);
    var nowIso = new Date().toISOString();
    var expiresAt = new Date(Date.now() + MEMBER_SESSION_MS).toISOString();

    appendMappedRow_(sessionsSheet, SESSION_HEADERS, {
      Session_ID: sessionId,
      User_Type: "Member",
      Member_ID: String(created.member.memberId),
      Token_Hash: tokenHash,
      Created_At: nowIso,
      Expires_At: expiresAt,
      Status: "Active",
      Device_Info: deviceInfo
    });

    return jsonResponse_({
      success: true,
      approvalStatus: "APPROVED",
      member: created.member,
      token: rawToken,
      expiresAt: expiresAt,
      user: {
        id: String(created.member.memberId),
        memberId: String(created.member.memberId),
        username: String(created.member.memberId),
        name: String(created.member.fullName),
        displayName: String(created.member.fullName),
        registrationMethod: "QR",
        approvalStatus: "APPROVED",
        approvalDate: String(created.member.approvalDate || nowIso),
        role: "member",
        status: "Approved",
        createdAt: String(created.member.registrationDate || nowIso),
        lastLogin: nowIso
      },
      message: "Welcome! Your church QR access is approved and ready."
    });
  });
}

/**
 * Option B (Request Access without QR scanning):
 */
function handleRequestAccess_(body) {
  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var created = createPendingMemberCore_(db, {
      fullName: body.fullName || body.memberName,
      passcode: body.passcode,
      deviceKey: body.deviceKey,
      method: "Request Access",
      deviceInfo: body.deviceInfo || body.deviceName
    });

    if (!created.ok) {
      return jsonResponse_(created.response);
    }

    return jsonResponse_({
      success: true,
      approvalStatus: "PENDING",
      member: created.member,
      requestId: created.requestId,
      message: "Access request submitted! Once approved by an administrator, you can sign in to watch videos."
    });
  });
}

/* ==================== MEMBER IDENTITY VERIFICATION & SIGN-IN ==================== */

function findMemberAndVerifyCredential_(db, body) {
  var memberId = sanitizeText_(body.memberId || "", 40).toUpperCase();
  var fullName = sanitizeText_(body.fullName || body.identity || "", 80);
  var normalizedName = normalizeName_(fullName);
  var passcode = String(body.passcode || "");
  var deviceKey = String(body.deviceKey || "").trim();
  var deviceKeyHash = deviceKey.length >= 24 ? sha256Hex_(deviceKey) : "";

  if (!passcode && !deviceKeyHash) {
    return {
      ok: false,
      response: {
        success: false,
        code: "CREDENTIALS_REQUIRED",
        message: "Please enter your Personal PIN / Passcode to verify your identity."
      }
    };
  }

  var membersSheet = getOrCreateTab_(db, "Members", MEMBER_HEADERS);
  var members = sheetToRecords_(membersSheet);
  var candidate = null;

  if (memberId) {
    for (var i = members.length - 1; i >= 0; i--) {
      if (String(members[i].Member_ID || "").trim().toUpperCase() === memberId) {
        candidate = members[i];
        break;
      }
    }
  }

  if (!candidate && fullName) {
    var upperAsId = fullName.trim().toUpperCase();
    for (var j = members.length - 1; j >= 0; j--) {
      if (
        String(members[j].Member_ID || "").trim().toUpperCase() === upperAsId ||
        String(members[j].Normalized_Name || "") === normalizedName
      ) {
        candidate = members[j];
        break;
      }
    }
  }

  if (!candidate && deviceKeyHash) {
    for (var k = members.length - 1; k >= 0; k--) {
      if (candidate == null && members[k].Device_Key_Hash && timingSafeEqual_(String(members[k].Device_Key_Hash), deviceKeyHash)) {
        candidate = members[k];
        break;
      }
    }
  }

  if (!candidate) {
    return {
      ok: false,
      response: {
        success: false,
        code: "MEMBER_NOT_FOUND",
        message: "No matching registration found. Please register via QR Code or Request Access first."
      }
    };
  }

  // Verify credential (Name alone is NEVER sufficient)
  var verified = false;
  if (passcode && candidate.Credential_Hash && candidate.Credential_Salt) {
    var computed = hashPassword_(passcode, String(candidate.Credential_Salt));
    if (timingSafeEqual_(computed, String(candidate.Credential_Hash))) {
      verified = true;
    }
  }
  if (!verified && deviceKeyHash && candidate.Device_Key_Hash) {
    if (timingSafeEqual_(String(candidate.Device_Key_Hash), deviceKeyHash)) {
      verified = true;
    }
  }

  if (!verified) {
    return {
      ok: false,
      response: {
        success: false,
        code: "INVALID_CREDENTIALS",
        message: "Incorrect Personal PIN / Passcode or unrecognized device for this member."
      }
    };
  }

  return { ok: true, memberRow: candidate, membersSheet: membersSheet };
}

function handleCheckMemberStatus_(body) {
  var db = getDbSpreadsheet_();
  var lookup = findMemberAndVerifyCredential_(db, body);
  if (!lookup.ok) return jsonResponse_(lookup.response);

  var m = lookup.memberRow;
  var status = String(m.Approval_Status || "PENDING").toUpperCase();
  return jsonResponse_({
    success: true,
    approvalStatus: status,
    member: toPublicMember_(m),
    message: status === "APPROVED"
      ? "Your registration is approved! Signing you in..."
      : status === "REJECTED"
      ? "Your access request was declined by the administrator."
      : "Your registration is still pending administrator approval."
  });
}

function handleMemberLogin_(body) {
  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var lookup = findMemberAndVerifyCredential_(db, body);
    if (!lookup.ok) return jsonResponse_(lookup.response);

    var m = lookup.memberRow;
    var status = String(m.Approval_Status || "PENDING").toUpperCase();
    var publicMember = toPublicMember_(m);

    if (status === "PENDING") {
      return jsonResponse_({
        success: false,
        code: "APPROVAL_PENDING",
        approvalStatus: "PENDING",
        member: publicMember,
        message: "Admin approval is still required before you can enter the video library."
      });
    }
    if (status !== "APPROVED") {
      return jsonResponse_({
        success: false,
        code: "APPROVAL_REJECTED",
        approvalStatus: status,
        member: publicMember,
        message: "This account is not approved for access. Contact the church administrator."
      });
    }

    // Bind deviceKey on first sign-in from a new authorized login if provided
    var mMap = getHeaderMap_(lookup.membersSheet);
    var nowIso = new Date().toISOString();
    var deviceInfo = sanitizeText_(body.deviceInfo || body.deviceName || m.Device_Info || "", 120);
    setCellIfColumn_(lookup.membersSheet, m._rowIndex, mMap, "Last_Login", nowIso);
    if (deviceInfo) {
      setCellIfColumn_(lookup.membersSheet, m._rowIndex, mMap, "Device_Info", deviceInfo);
    }
    var deviceKey = String(body.deviceKey || "").trim();
    if (deviceKey.length >= 24 && !m.Device_Key_Hash) {
      setCellIfColumn_(lookup.membersSheet, m._rowIndex, mMap, "Device_Key_Hash", sha256Hex_(deviceKey));
    }

    var sessionsSheet = getAuthSessionsSheet_(db);
    var rawToken = randomToken_("mem_tok_", 2);
    var tokenHash = sha256Hex_(rawToken);
    var sessionId = "ses_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12);
    var expiresAt = new Date(Date.now() + MEMBER_SESSION_MS).toISOString();

    appendMappedRow_(sessionsSheet, SESSION_HEADERS, {
      Session_ID: sessionId,
      User_Type: "Member",
      Member_ID: String(m.Member_ID),
      Token_Hash: tokenHash,
      Created_At: nowIso,
      Expires_At: expiresAt,
      Status: "Active",
      Device_Info: deviceInfo
    });

    return jsonResponse_({
      success: true,
      token: rawToken,
      expiresAt: expiresAt,
      user: {
        id: String(m.Member_ID),
        memberId: String(m.Member_ID),
        username: String(m.Member_ID),
        name: String(m.Full_Name),
        displayName: String(m.Full_Name),
        registrationMethod: String(m.Registration_Method || ""),
        approvalStatus: "APPROVED",
        approvalDate: String(m.Approval_Date || ""),
        role: "member",
        status: "Approved",
        createdAt: String(m.Registration_Date || ""),
        lastLogin: nowIso
      }
    });
  });
}

/* ==================== SESSION VERIFICATION & LOGOUT ==================== */

function findMemberSessionByToken_(rawToken, touchLastLogin) {
  var token = String(rawToken || "").trim();
  if (!token || token.length < 24) return null;
  var tokenHash = sha256Hex_(token);
  var db = getDbSpreadsheet_();
  var sessionsSheet = getAuthSessionsSheet_(db);
  var sessions = sheetToRecords_(sessionsSheet);
  var nowMs = Date.now();

  for (var i = sessions.length - 1; i >= 0; i--) {
    var s = sessions[i];
    if (String(s.User_Type || "") !== "Member") continue;
    if (timingSafeEqual_(String(s.Token_Hash || ""), tokenHash)) {
      if (String(s.Status || "").toLowerCase() !== "active") {
        return { error: { success: false, code: "SESSION_EXPIRED", message: "Session ended. Please sign in again." } };
      }
      var expMs = Date.parse(String(s.Expires_At || ""));
      if (!isFinite(expMs) || expMs <= nowMs) {
        return { error: { success: false, code: "SESSION_EXPIRED", message: "Session expired. Please sign in again." } };
      }

      var membersSheet = getOrCreateTab_(db, "Members", MEMBER_HEADERS);
      var members = sheetToRecords_(membersSheet);
      var member = null;
      for (var j = members.length - 1; j >= 0; j--) {
        if (String(members[j].Member_ID || "") === String(s.Member_ID || "")) {
          member = members[j];
          break;
        }
      }

      if (!member) {
        return { error: { success: false, code: "ACCOUNT_INACTIVE", message: "Member registration not found." } };
      }
      var approvalStatus = String(member.Approval_Status || "").toUpperCase();
      if (approvalStatus !== "APPROVED") {
        return {
          error: {
            success: false,
            code: approvalStatus === "REJECTED" ? "ACCOUNT_INACTIVE" : "APPROVAL_PENDING",
            message: approvalStatus === "REJECTED"
              ? "Your access was revoked or declined by the administrator."
              : "Your registration is pending administrator approval."
          }
        };
      }

      var lastLoginIso = String(member.Last_Login || "");
      var lastMs = Date.parse(lastLoginIso);
      if (touchLastLogin && (!isFinite(lastMs) || (nowMs - lastMs) >= LAST_LOGIN_THROTTLE_MS)) {
        try {
          var mMap = getHeaderMap_(membersSheet);
          lastLoginIso = new Date(nowMs).toISOString();
          setCellIfColumn_(membersSheet, member._rowIndex, mMap, "Last_Login", lastLoginIso);
        } catch (ignored) {}
      }

      return {
        session: s,
        sessionsSheet: sessionsSheet,
        expiresAt: String(s.Expires_At || ""),
        user: {
          id: String(member.Member_ID),
          memberId: String(member.Member_ID),
          username: String(member.Member_ID),
          name: String(member.Full_Name),
          displayName: String(member.Full_Name),
          registrationMethod: String(member.Registration_Method || ""),
          approvalStatus: "APPROVED",
          approvalDate: String(member.Approval_Date || ""),
          role: "member",
          status: "Approved",
          createdAt: String(member.Registration_Date || ""),
          lastLogin: lastLoginIso
        }
      };
    }
  }
  return null;
}

function authorizeCaller_(rawToken, touchLastLogin) {
  var token = String(rawToken || "").trim();
  if (!token) {
    return {
      ok: false,
      response: {
        success: false,
        code: "UNAUTHORIZED",
        message: "Sign-in is required to view the video library."
      }
    };
  }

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

  var memFound = findMemberSessionByToken_(token, touchLastLogin);
  if (memFound && memFound.user) {
    return {
      ok: true,
      role: "member",
      user: memFound.user,
      expiresAt: memFound.expiresAt
    };
  }
  if (memFound && memFound.error) {
    return { ok: false, response: memFound.error };
  }

  return {
    ok: false,
    response: {
      success: false,
      code: "UNAUTHORIZED",
      message: "Your session has expired. Please sign in again."
    }
  };
}

function handleVerifyAuth_(body) {
  var auth = authorizeCaller_(body.token, true);
  if (!auth.ok) return jsonResponse_(auth.response);
  return jsonResponse_({
    success: true,
    role: auth.role,
    user: auth.user,
    expiresAt: auth.expiresAt || null
  });
}

function handleLogout_(body) {
  var token = String(body.token || "").trim();
  if (!token) return jsonResponse_({ success: true });
  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var sessionsSheet = getAuthSessionsSheet_(db);
    var sMap = getHeaderMap_(sessionsSheet);
    var sessions = sheetToRecords_(sessionsSheet);
    var tokenHash = sha256Hex_(token);
    for (var i = sessions.length - 1; i >= 0; i--) {
      if (timingSafeEqual_(String(sessions[i].Token_Hash || ""), tokenHash)) {
        setCellIfColumn_(sessionsSheet, sessions[i]._rowIndex, sMap, "Status", "Logged_Out");
        break;
      }
    }
    return jsonResponse_({ success: true });
  });
}

/* ==================== ADMIN MEMBER MANAGEMENT ==================== */

function handleListMembers_() {
  var db = getDbSpreadsheet_();
  var membersSheet = getOrCreateTab_(db, "Members", MEMBER_HEADERS);
  var requestsSheet = getOrCreateTab_(db, "Access Requests", ACCESS_REQUEST_HEADERS);

  var memberRows = sheetToRecords_(membersSheet).reverse();
  var requestRows = sheetToRecords_(requestsSheet).reverse();

  var stats = { total: 0, pending: 0, approved: 0, rejected: 0 };
  var members = memberRows.map(function(m) {
    var st = String(m.Approval_Status || "PENDING").toUpperCase();
    stats.total++;
    if (st === "APPROVED") stats.approved++;
    else if (st === "REJECTED") stats.rejected++;
    else stats.pending++;

    // NEVER expose Credential_Hash, Credential_Salt, or Device_Key_Hash!
    return {
      Member_ID: String(m.Member_ID || ""),
      Full_Name: String(m.Full_Name || ""),
      Registration_Method: String(m.Registration_Method || ""),
      Registration_Date: String(m.Registration_Date || ""),
      Approval_Status: st,
      Approval_Date: String(m.Approval_Date || ""),
      Last_Login: String(m.Last_Login || ""),
      Device_Info: String(m.Device_Info || ""),
      Approved_By: String(m.Approved_By || ""),
      Notes: String(m.Notes || "")
    };
  });

  var accessRequests = requestRows.slice(0, 100).map(stripInternal_);

  return jsonResponse_({
    success: true,
    stats: stats,
    members: members,
    accessRequests: accessRequests
  });
}

function updateMemberApprovalStatus_(admin, targetIdRaw, nextStatus, notesText) {
  var targetId = sanitizeText_(targetIdRaw || "", 40).toUpperCase();
  if (!targetId) {
    return jsonResponse_({ success: false, code: "INVALID_INPUT", message: "memberId is required." });
  }

  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var membersSheet = getOrCreateTab_(db, "Members", MEMBER_HEADERS);
    var mMap = getHeaderMap_(membersSheet);
    var members = sheetToRecords_(membersSheet);
    var nowIso = new Date().toISOString();
    var adminName = String(admin.Username || "admin");

    var updatedMember = null;
    for (var i = 0; i < members.length; i++) {
      if (String(members[i].Member_ID || "").trim().toUpperCase() === targetId) {
        setCellIfColumn_(membersSheet, members[i]._rowIndex, mMap, "Approval_Status", nextStatus);
        setCellIfColumn_(membersSheet, members[i]._rowIndex, mMap, "Approval_Date", nowIso);
        setCellIfColumn_(membersSheet, members[i]._rowIndex, mMap, "Approved_By", adminName);
        if (notesText !== undefined) {
          setCellIfColumn_(membersSheet, members[i]._rowIndex, mMap, "Notes", sanitizeText_(notesText, 200));
        }
        updatedMember = toPublicMember_(members[i]);
        updatedMember.approvalStatus = nextStatus;
        updatedMember.approvalDate = nowIso;
        break;
      }
    }

    if (!updatedMember) {
      return jsonResponse_({ success: false, code: "NOT_FOUND", message: "Member not found." });
    }

    // Sync Access Requests sheet
    var reqSheet = getOrCreateTab_(db, "Access Requests", ACCESS_REQUEST_HEADERS);
    var rMap = getHeaderMap_(reqSheet);
    var reqs = sheetToRecords_(reqSheet);
    for (var r = 0; r < reqs.length; r++) {
      if (String(reqs[r].Member_ID || "").trim().toUpperCase() === targetId) {
        setCellIfColumn_(reqSheet, reqs[r]._rowIndex, rMap, "Approval_Status", nextStatus);
        setCellIfColumn_(reqSheet, reqs[r]._rowIndex, rMap, "Reviewed_Date", nowIso);
        setCellIfColumn_(reqSheet, reqs[r]._rowIndex, rMap, "Reviewed_By", adminName);
        if (notesText !== undefined) {
          setCellIfColumn_(reqSheet, reqs[r]._rowIndex, rMap, "Notes", sanitizeText_(notesText, 200));
        }
      }
    }

    // If REJECTED, immediately terminate all active member sessions for this Member_ID
    if (nextStatus === "REJECTED") {
      var sessionsSheet = getAuthSessionsSheet_(db);
      var sMap = getHeaderMap_(sessionsSheet);
      var sessions = sheetToRecords_(sessionsSheet);
      for (var s = 0; s < sessions.length; s++) {
        if (
          String(sessions[s].User_Type || "") === "Member" &&
          String(sessions[s].Member_ID || "").trim().toUpperCase() === targetId &&
          String(sessions[s].Status || "").toLowerCase() === "active"
        ) {
          setCellIfColumn_(sessionsSheet, sessions[s]._rowIndex, sMap, "Status", "Revoked");
        }
      }
    }

    return jsonResponse_({
      success: true,
      member: updatedMember,
      approvalStatus: nextStatus
    });
  });
}

function handleApproveMember_(admin, body) {
  return updateMemberApprovalStatus_(
    admin,
    body.memberId || body.id,
    "APPROVED",
    body.notes || "Approved by admin"
  );
}

function handleRejectMember_(admin, body) {
  return updateMemberApprovalStatus_(
    admin,
    body.memberId || body.deviceId || body.id,
    "REJECTED",
    body.reason || body.notes || "Rejected by admin"
  );
}

function handleDeleteMember_(admin, body) {
  var targetId = sanitizeText_(body.memberId || body.deviceId || body.id || "", 40).toUpperCase();
  if (!targetId) {
    return jsonResponse_({ success: false, code: "INVALID_INPUT", message: "memberId is required." });
  }

  return withScriptLock_(function() {
    var db = getDbSpreadsheet_();
    var membersSheet = getOrCreateTab_(db, "Members", MEMBER_HEADERS);
    var members = sheetToRecords_(membersSheet);
    var deletedMember = false;
    for (var i = members.length - 1; i >= 0; i--) {
      if (String(members[i].Member_ID || "").trim().toUpperCase() === targetId) {
        membersSheet.deleteRow(members[i]._rowIndex);
        deletedMember = true;
      }
    }

    var reqSheet = getOrCreateTab_(db, "Access Requests", ACCESS_REQUEST_HEADERS);
    var reqs = sheetToRecords_(reqSheet);
    var removedRequests = 0;
    for (var r = reqs.length - 1; r >= 0; r--) {
      if (String(reqs[r].Member_ID || "").trim().toUpperCase() === targetId) {
        reqSheet.deleteRow(reqs[r]._rowIndex);
        removedRequests++;
      }
    }

    var sessionsSheet = getAuthSessionsSheet_(db);
    var sessions = sheetToRecords_(sessionsSheet);
    var removedSessions = 0;
    for (var s = sessions.length - 1; s >= 0; s--) {
      if (
        String(sessions[s].User_Type || "") === "Member" &&
        String(sessions[s].Member_ID || "").trim().toUpperCase() === targetId
      ) {
        sessionsSheet.deleteRow(sessions[s]._rowIndex);
        removedSessions++;
      }
    }

    if (!deletedMember && removedRequests === 0) {
      return jsonResponse_({ success: false, code: "NOT_FOUND", message: "Member not found." });
    }

    return jsonResponse_({
      success: true,
      deletedMemberId: targetId,
      removedRequests: removedRequests,
      removedSessions: removedSessions,
      deletedBy: String(admin.Username || "admin")
    });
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
  var photos = sheetToRecords_(ss.getSheetByName("Photos")).map(stripInternal_);

  if (!includeHidden) {
    videos = videos.filter(isRowVisible_);
    playlists = playlists.filter(isRowVisible_);
    sections = sections.filter(isRowVisible_);
    photos = photos.filter(isRowVisible_);
  }

  photos.sort(function(a, b) {
    var oa = Number(a.Order);
    var ob = Number(b.Order);
    var hasOa = isFinite(oa) && String(a.Order !== undefined ? a.Order : "").trim() !== "";
    var hasOb = isFinite(ob) && String(b.Order !== undefined ? b.Order : "").trim() !== "";
    if (hasOa && hasOb && oa !== ob) return oa - ob;
    if (hasOa && !hasOb) return -1;
    if (!hasOa && hasOb) return 1;
    return String(b.Date_Added || "").localeCompare(String(a.Date_Added || ""));
  });

  var payloadStr = JSON.stringify({
    success: true,
    cached: false,
    updatedAt: new Date().toISOString(),
    videos: videos,
    playlists: playlists,
    sections: sections,
    photos: photos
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

/* ==================== CHURCH PHOTO DRIVE UPLOAD & CRUD ==================== */

function normalizePhotoMime_(rawMime) {
  var m = String(rawMime || "").trim().toLowerCase();
  if (m === "image/jpg") m = "image/jpeg";
  if (m === "image/webp" || m === "image/jpeg" || m === "image/png") return m;
  return "";
}

function getOrCreatePhotosDriveFolder_() {
  var folders = DriveApp.getFoldersByName(PHOTOS_DRIVE_FOLDER_NAME);
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(PHOTOS_DRIVE_FOLDER_NAME);
  try {
    folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (shareErr) {}
  return folder;
}

function handleUploadPhoto_(admin, body) {
  var meta = (body && body.item && typeof body.item === "object") ? body.item : {};
  var title = String(meta.Title || body.title || "").trim().slice(0, 200);
  if (!title) {
    return jsonResponse_({ success: false, code: "INVALID_INPUT", message: "Photo title is required." });
  }

  var rawBase64 = String(body.base64Data || body.imageBase64 || "").trim();
  var dataUrlMatch = rawBase64.match(/^data:([^;]+);base64,(.+)$/i);
  var mimeType = normalizePhotoMime_(body.mimeType || (dataUrlMatch ? dataUrlMatch[1] : ""));
  var cleanBase64 = (dataUrlMatch ? dataUrlMatch[2] : rawBase64).replace(/\s+/g, "");

  if (!mimeType) {
    return jsonResponse_({ success: false, code: "INVALID_MIME", message: "Only WebP, JPEG, or PNG images are supported." });
  }
  if (!cleanBase64 || cleanBase64.length < 32) {
    return jsonResponse_({ success: false, code: "INVALID_IMAGE", message: "Image payload is missing or empty." });
  }

  var bytes;
  try {
    bytes = Utilities.base64Decode(cleanBase64);
  } catch (decErr) {
    return jsonResponse_({ success: false, code: "INVALID_BASE64", message: "Could not decode image data." });
  }

  if (!bytes || bytes.length < 32 || bytes.length > MAX_PHOTO_UPLOAD_BYTES) {
    return jsonResponse_({
      success: false,
      code: "IMAGE_TOO_LARGE",
      message: "Compressed image must be under 2.5 MB. Please try a smaller photo."
    });
  }

  var dataUrl = "data:" + mimeType + ";base64," + cleanBase64;
  var driveFileId = "";
  var thumbUrl = "";
  var fullUrl = "";

  try {
    var folder = getOrCreatePhotosDriveFolder_();
    var ext = mimeType === "image/png" ? "png" : (mimeType === "image/webp" ? "webp" : "jpg");
    var safeFileBase = title.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 60) || "church_photo";
    var fileName = safeFileBase + "_" + Date.now() + "." + ext;
    var blob = Utilities.newBlob(bytes, mimeType, fileName);
    var file = folder.createFile(blob);
    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (permErr) {}
    driveFileId = String(file.getId() || "").trim();
    if (driveFileId) {
      thumbUrl = "https://drive.google.com/thumbnail?id=" + encodeURIComponent(driveFileId) + "&sz=w640";
      fullUrl = "https://drive.google.com/thumbnail?id=" + encodeURIComponent(driveFileId) + "&sz=w1600";
    }
  } catch (driveErr) {
    if (dataUrl.length <= 49000) {
      thumbUrl = dataUrl;
      fullUrl = dataUrl;
    } else {
      return jsonResponse_({
        success: false,
        code: "DRIVE_UPLOAD_FAILED",
        message: "Could not upload photo to Google Drive (" + String(driveErr && driveErr.message || driveErr) + "). Check Drive permission in Apps Script."
      });
    }
  }

  if (!thumbUrl) {
    if (dataUrl.length <= 49000) {
      thumbUrl = dataUrl;
      fullUrl = dataUrl;
    } else {
      return jsonResponse_({
        success: false,
        code: "IMAGE_TOO_LARGE_FOR_SHEET",
        message: "Photo exceeds sheet cell limit and Drive file ID was unavailable."
      });
    }
  }

  return withScriptLock_(function() {
    var ss = getLibrarySpreadsheet_();
    var sheet = getOrCreateTab_(ss, "Photos", PHOTO_COLS);
    var editId = String(body.id || meta.ID || "").trim();

    var idValue = editId || ("pho_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12));
    var orderNum = Number(meta.Order);
    var item = {
      ID: idValue,
      Title: title,
      Category: String(meta.Category || body.category || "Church Life").trim().slice(0, 80) || "Church Life",
      Description: String(meta.Description || body.description || "").trim().slice(0, 1000),
      Thumbnail_URL: thumbUrl,
      Full_URL: fullUrl,
      Drive_File_ID: driveFileId,
      Date_Added: String(meta.Date_Added || new Date().toISOString().slice(0, 10)).slice(0, 32),
      Featured: meta.Featured === true || String(meta.Featured).toLowerCase() === "true",
      Order: (isFinite(orderNum) && String(meta.Order !== undefined ? meta.Order : "").trim() !== "") ? orderNum : "",
      Visible: meta.Visible !== false && String(meta.Visible).toLowerCase() !== "false"
    };

    upsertLibraryRowById_(sheet, PHOTO_COLS, idValue, item);
    invalidateLibraryCache_();

    return jsonResponse_({
      success: true,
      id: idValue,
      photo: item,
      item: item
    });
  });
}

function handleUpsertPhoto_(body) {
  var item = (body && body.item && typeof body.item === "object") ? body.item : {};
  var thumbUrl = String(item.Thumbnail_URL || "").trim();
  var fullUrl = String(item.Full_URL || thumbUrl).trim();
  if (!String(item.Title || "").trim()) {
    return jsonResponse_({ success: false, code: "INVALID_INPUT", message: "Photo title is required." });
  }
  var isSafePhotoUrl_ = function(u) {
    if (!u) return true;
    return /^https:\/\//i.test(u) || /^data:image\/(webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=\s]+$/i.test(u);
  };
  if (thumbUrl && !isSafePhotoUrl_(thumbUrl)) {
    return jsonResponse_({ success: false, code: "INVALID_URL", message: "Photo URL must use https:// or a valid uploaded image." });
  }
  if (fullUrl && !isSafePhotoUrl_(fullUrl)) {
    return jsonResponse_({ success: false, code: "INVALID_URL", message: "Photo URL must use https:// or a valid uploaded image." });
  }
  var cleanItem = {
    ID: String(body.id || item.ID || ("pho_" + Utilities.getUuid().replace(/-/g, "").slice(0, 12))).trim(),
    Title: String(item.Title || "").trim().slice(0, 200),
    Category: String(item.Category || "Church Life").trim().slice(0, 80) || "Church Life",
    Description: String(item.Description || "").trim().slice(0, 1000),
    Thumbnail_URL: thumbUrl || fullUrl,
    Full_URL: fullUrl || thumbUrl,
    Drive_File_ID: String(item.Drive_File_ID || "").trim(),
    Date_Added: String(item.Date_Added || new Date().toISOString().slice(0, 10)).slice(0, 32),
    Featured: item.Featured === true || String(item.Featured).toLowerCase() === "true",
    Order: item.Order !== undefined && item.Order !== null && String(item.Order).trim() !== "" ? Number(item.Order) || 0 : "",
    Visible: item.Visible !== false && String(item.Visible).toLowerCase() !== "false"
  };
  return handleUpsertLibraryItem_("Photos", PHOTO_COLS, { id: cleanItem.ID, item: cleanItem }, false);
}

function handleDeletePhoto_(idValue) {
  var targetId = String(idValue || "").trim();
  if (!targetId) return jsonResponse_({ success: false, code: "INVALID_INPUT", message: "Missing photo ID." });
  return withScriptLock_(function() {
    var ss = getLibrarySpreadsheet_();
    var sheet = ss.getSheetByName("Photos");
    if (!sheet) return jsonResponse_({ success: true, deleted: false });
    var values = sheet.getDataRange().getValues();
    if (values.length < 2) return jsonResponse_({ success: true, deleted: false });
    var headers = values[0].map(function(h) { return String(h).trim(); });
    var idCol = headers.indexOf("ID");
    var driveCol = headers.indexOf("Drive_File_ID");
    if (idCol === -1) return jsonResponse_({ success: false, code: "MISSING_ID_COL", message: "ID column not found." });
    for (var r = values.length - 1; r >= 1; r--) {
      if (String(values[r][idCol] || "") === targetId) {
        var driveFileId = driveCol !== -1 ? String(values[r][driveCol] || "").trim() : "";
        sheet.deleteRow(r + 1);
        invalidateLibraryCache_();
        if (driveFileId) {
          try {
            DriveApp.getFileById(driveFileId).setTrashed(true);
          } catch (trashErr) {}
        }
        return jsonResponse_({ success: true, deleted: true });
      }
    }
    return jsonResponse_({ success: true, deleted: false });
  });
}
