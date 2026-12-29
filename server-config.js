/* ==========================================================
   SHALOM TABERNACLE — PROTECTED SERVER CONFIGURATION MODULE
   Zero-environment-variable startup: automatically generates
   and persists a cryptographically secure sessionSecret in
   DATA_DIR/app-config.json (mode 0600) on first startup.

   SAFETY RULES:
   - Never regenerates sessionSecret if app-config.json exists.
   - Fails safely with clear recovery steps if app-config.json
     is corrupted or missing a valid sessionSecret.
   - Never exposes sessionSecret to browser clients or logs.
   ========================================================== */

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

const DEFAULT_CONFIG = Object.freeze({
  schemaVersion: 1,
  maxDevicesPerFamily: 3,
  refreshTtlRememberDays: 30,
  backupKeepCount: 30,
  cookieSecureMode: "auto",
  port: 3000,
  host: "0.0.0.0"
});

function ensurePrivateDirSync(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  } else {
    try {
      fs.chmodSync(dir, 0o700);
    } catch {}
  }
}

function writeAtomicSync(filePath, data) {
  const dir = path.dirname(filePath);
  ensurePrivateDirSync(dir);
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(tmpPath, 0o600);
  } catch {}
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {}
}

async function writeAtomicAsync(filePath, data) {
  const dir = path.dirname(filePath);
  ensurePrivateDirSync(dir);
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
  await fsp.chmod(tmpPath, 0o600).catch(() => {});
  await fsp.rename(tmpPath, filePath);
  await fsp.chmod(filePath, 0o600).catch(() => {});
}

function validateLoadedConfig(parsed, configPath) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(
      `Corrupted configuration file at ${configPath}. ` +
        `Recovery: restore app-config.json from the latest snapshot folder in .data/backups/ and restart the server. ` +
        `The server will NOT regenerate your secret automatically.`
    );
  }
  if (typeof parsed.sessionSecret !== "string" || parsed.sessionSecret.trim().length < 32) {
    throw new Error(
      `Missing or invalid sessionSecret in ${configPath}. ` +
        `Recovery: restore app-config.json from the latest snapshot folder in .data/backups/ and restart the server. ` +
        `To intentionally invalidate all active sessions and start fresh, rename ${configPath} before restarting.`
    );
  }
  const maxDevices = Number(parsed.maxDevicesPerFamily);
  const refreshDays = Number(parsed.refreshTtlRememberDays);
  const keepCount = Number(parsed.backupKeepCount);
  const port = Number(parsed.port);
  return {
    schemaVersion: Number(parsed.schemaVersion) || 1,
    sessionSecret: parsed.sessionSecret.trim(),
    maxDevicesPerFamily: Number.isInteger(maxDevices) && maxDevices >= 1 && maxDevices <= 20 ? maxDevices : DEFAULT_CONFIG.maxDevicesPerFamily,
    refreshTtlRememberDays: Number.isFinite(refreshDays) && refreshDays >= 1 && refreshDays <= 365 ? refreshDays : DEFAULT_CONFIG.refreshTtlRememberDays,
    backupKeepCount: Number.isInteger(keepCount) && keepCount >= 1 && keepCount <= 500 ? keepCount : DEFAULT_CONFIG.backupKeepCount,
    cookieSecureMode: parsed.cookieSecureMode === "always" || parsed.cookieSecureMode === "never" ? parsed.cookieSecureMode : "auto",
    port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : DEFAULT_CONFIG.port,
    host: typeof parsed.host === "string" && parsed.host.trim() ? parsed.host.trim() : DEFAULT_CONFIG.host,
    createdAt: parsed.createdAt || new Date().toISOString(),
    updatedAt: parsed.updatedAt || parsed.createdAt || new Date().toISOString()
  };
}

export function parseAllowedOrigins(rawEnvOrigins = "", appUrl = "") {
  const out = new Set();
  const candidates = String(rawEnvOrigins || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (appUrl && typeof appUrl === "string" && appUrl.trim()) {
    candidates.push(appUrl.trim());
  }
  for (const raw of candidates) {
    if (raw === "*") continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        out.add(parsed.origin);
      }
    } catch {}
  }
  return Array.from(out);
}

export function createServerConfig(dataDir) {
  const configPath = path.join(dataDir, "app-config.json");
  let current = null;

  function loadSync() {
    ensurePrivateDirSync(dataDir);
    if (!fs.existsSync(configPath)) {
      const nowIso = new Date().toISOString();
      const generated = {
        ...DEFAULT_CONFIG,
        sessionSecret: crypto.randomBytes(32).toString("hex"),
        createdAt: nowIso,
        updatedAt: nowIso
      };
      writeAtomicSync(configPath, generated);
      current = generated;
      return current;
    }

    let parsed;
    try {
      const raw = fs.readFileSync(configPath, "utf8");
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(
        `Failed to parse server configuration at ${configPath}: ${err.message}. ` +
          `Recovery: restore app-config.json from the latest snapshot folder in .data/backups/ and restart the server. ` +
          `The server will NOT regenerate your secret automatically.`
      );
    }

    current = validateLoadedConfig(parsed, configPath);
    try {
      fs.chmodSync(configPath, 0o600);
    } catch {}
    return current;
  }

  function get() {
    if (!current) return loadSync();
    return current;
  }

  async function update(patch = {}) {
    const base = get();
    const next = { ...base, updatedAt: new Date().toISOString() };
    if (patch.maxDevicesPerFamily !== undefined) {
      const n = Number(patch.maxDevicesPerFamily);
      if (!Number.isInteger(n) || n < 1 || n > 20) {
        throw new Error("Device limit per family must be a whole number between 1 and 20.");
      }
      next.maxDevicesPerFamily = n;
    }
    if (patch.refreshTtlRememberDays !== undefined) {
      const n = Number(patch.refreshTtlRememberDays);
      if (!Number.isFinite(n) || n < 1 || n > 365) {
        throw new Error("Remember-me duration must be between 1 and 365 days.");
      }
      next.refreshTtlRememberDays = n;
    }
    if (patch.backupKeepCount !== undefined) {
      const n = Number(patch.backupKeepCount);
      if (!Number.isInteger(n) || n < 1 || n > 500) {
        throw new Error("Backup retention count must be between 1 and 500.");
      }
      next.backupKeepCount = n;
    }
    // sessionSecret is intentionally immutable via update()
    next.sessionSecret = base.sessionSecret;
    await writeAtomicAsync(configPath, next);
    current = next;
    return getPublicPolicy();
  }

  function getPublicPolicy() {
    const c = get();
    return {
      maxDevicesPerFamily: c.maxDevicesPerFamily,
      refreshTtlRememberDays: c.refreshTtlRememberDays,
      backupKeepCount: c.backupKeepCount,
      cookieSecureMode: c.cookieSecureMode
    };
  }

  return {
    configPath,
    loadSync,
    get,
    update,
    getPublicPolicy
  };
}
