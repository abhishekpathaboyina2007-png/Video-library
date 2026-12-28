/* ==========================================================
   SHALOM TABERNACLE — APP UPDATE MANIFEST & RELEASE STORE
   Persists release metadata strictly in DATA_DIR/app-updates.json (0600)
   and stores signed APKs outside the web root in DATA_DIR/protected-apks/ (0700).
   Zero external databases, zero environment variables required.
   ========================================================== */

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { EXPECTED_PACKAGE_NAME, formatCertSha256Colons, normalizeCertSha256 } from "./apk-verifier.js";

const DEFAULT_STORE = () => ({
  schemaVersion: 1,
  packageName: EXPECTED_PACKAGE_NAME,
  pinnedCertSha256: "",
  activeReleaseId: "",
  minimumSupportedVersionCode: 1,
  releases: [],
  updatedAt: new Date().toISOString()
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

async function writeAtomicJson(filePath, data) {
  const dir = path.dirname(filePath);
  ensurePrivateDirSync(dir);
  const tmp = `${filePath}.${crypto.randomUUID()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
  await fsp.chmod(tmp, 0o600).catch(() => {});
  await fsp.rename(tmp, filePath);
  await fsp.chmod(filePath, 0o600).catch(() => {});
}

function sanitizeText(val, maxLen) {
  return String(val || "").trim().slice(0, maxLen);
}

export function createAppUpdateStore({ dataDir }) {
  const storePath = path.join(dataDir, "app-updates.json");
  const apkDir = path.join(dataDir, "protected-apks");
  let writeChain = Promise.resolve();

  function ensureApkDirSync() {
    ensurePrivateDirSync(apkDir);
  }

  function resolveSafeApkPath(storageKey) {
    const clean = path.basename(String(storageKey || "").trim());
    if (!clean || clean === "." || clean === ".." || clean.includes("\0")) return null;
    if (!/^[a-zA-Z0-9._-]+\.apk$/i.test(clean)) return null;
    ensureApkDirSync();
    const base = path.resolve(apkDir);
    const full = path.resolve(base, clean);
    if (!full.startsWith(base + path.sep)) return null;
    return full;
  }

  function normalizeStore(parsed) {
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_STORE();
    }
    const minCode = Number(parsed.minimumSupportedVersionCode);
    return {
      schemaVersion: 1,
      packageName: EXPECTED_PACKAGE_NAME,
      pinnedCertSha256: normalizeCertSha256(parsed.pinnedCertSha256 || ""),
      activeReleaseId: typeof parsed.activeReleaseId === "string" ? parsed.activeReleaseId : "",
      minimumSupportedVersionCode: Number.isInteger(minCode) && minCode >= 1 ? minCode : 1,
      releases: Array.isArray(parsed.releases) ? parsed.releases : [],
      updatedAt: parsed.updatedAt || new Date().toISOString()
    };
  }

  async function read() {
    ensurePrivateDirSync(dataDir);
    ensureApkDirSync();
    try {
      const raw = await fsp.readFile(storePath, "utf8");
      return normalizeStore(JSON.parse(raw));
    } catch (err) {
      if (err && err.code === "ENOENT") {
        return DEFAULT_STORE();
      }
      throw new Error(
        `Unable to read app-updates.json: ${err.message}. Restore from .data/backups/ or inspect file permissions.`
      );
    }
  }

  function mutate(fn) {
    const run = writeChain.then(async () => {
      const store = await read();
      const result = await fn(store);
      store.updatedAt = new Date().toISOString();
      await writeAtomicJson(storePath, store);
      return result;
    });
    writeChain = run.catch(() => {});
    return run;
  }

  function getActiveRelease(store) {
    if (!store.activeReleaseId) return null;
    return store.releases.find((r) => r.id === store.activeReleaseId && r.status === "published") || null;
  }

  /**
   * Public manifest payload hosted at GET /api/app-update/manifest.
   * Never exposes internal disk paths or private uploader metadata.
   */
  async function getPublicManifest(baseDownloadOrigin = "") {
    const store = await read();
    const active = getActiveRelease(store);
    const minCode = Math.max(1, Number(store.minimumSupportedVersionCode) || 1);

    if (!active) {
      return {
        has_release: false,
        package_name: store.packageName,
        latest_version: null,
        latest_version_code: 0,
        minimum_supported_version_code: minCode,
        apk_download_url: "",
        release_notes: "",
        file_size: 0,
        sha256_checksum: "",
        signing_cert_sha256: store.pinnedCertSha256 || "",
        published_at: null,
        force_update: false,
        release_id: ""
      };
    }

    const relUrl = `api/app-update/download/${encodeURIComponent(active.id)}`;
    const downloadUrl = baseDownloadOrigin
      ? `${baseDownloadOrigin.replace(/\/+$/, "")}/${relUrl}`
      : `./${relUrl}`;

    return {
      has_release: true,
      release_id: active.id,
      package_name: store.packageName,
      latest_version: active.versionName,
      latest_version_code: active.versionCode,
      minimum_supported_version_code: Math.max(minCode, Number(active.minSupportedVersionCode) || 1),
      apk_download_url: downloadUrl,
      release_notes: active.releaseNotes || "",
      file_size: Number(active.fileSize) || 0,
      sha256_checksum: active.sha256,
      signing_cert_sha256: active.certSha256 || store.pinnedCertSha256 || "",
      published_at: active.publishedAt || active.createdAt,
      force_update: Boolean(active.isMandatory)
    };
  }

  async function listForAdmin() {
    const store = await read();
    const active = getActiveRelease(store);
    return {
      packageName: store.packageName,
      pinnedCertSha256: store.pinnedCertSha256,
      pinnedCertSha256Formatted: formatCertSha256Colons(store.pinnedCertSha256),
      activeReleaseId: active ? active.id : "",
      minimumSupportedVersionCode: store.minimumSupportedVersionCode,
      releases: [...store.releases]
        .sort((a, b) => Number(b.versionCode) - Number(a.versionCode) || String(b.createdAt).localeCompare(String(a.createdAt)))
        .map((r) => ({
          id: r.id,
          packageName: r.packageName,
          versionName: r.versionName,
          versionCode: r.versionCode,
          minSupportedVersionCode: r.minSupportedVersionCode,
          releaseNotes: r.releaseNotes,
          isMandatory: Boolean(r.isMandatory),
          status: r.status,
          isActive: r.id === (active ? active.id : ""),
          fileSize: r.fileSize,
          sha256: r.sha256,
          certSha256: r.certSha256,
          certSha256Formatted: formatCertSha256Colons(r.certSha256),
          signingScheme: r.signingScheme,
          signatureVerified: Boolean(r.signatureVerified),
          verifyDetail: r.verifyDetail || "",
          uploadedBy: r.uploadedBy || "",
          originalFilename: r.originalFilename || "",
          publishedAt: r.publishedAt || null,
          createdAt: r.createdAt
        }))
    };
  }

  async function createRelease({
    versionName,
    versionCode,
    minSupportedVersionCode,
    releaseNotes,
    isMandatory,
    publishNow,
    storageKey,
    originalFilename,
    verification,
    uploadedBy
  }) {
    return mutate((store) => {
      if (store.releases.some((r) => Number(r.versionCode) === Number(versionCode))) {
        throw new Error(`A release with version code ${versionCode} already exists. Increment versionCode for a new APK.`);
      }

      // Pin signing certificate on first verified release so all future APKs must match
      if (!store.pinnedCertSha256 && verification.certSha256) {
        store.pinnedCertSha256 = normalizeCertSha256(verification.certSha256);
      } else if (
        store.pinnedCertSha256 &&
        normalizeCertSha256(verification.certSha256) !== store.pinnedCertSha256
      ) {
        throw new Error("Signing certificate does not match the pinned Shalom Tabernacle release certificate.");
      }

      const nowIso = new Date().toISOString();
      const id = `rel_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      const minCode = Math.max(1, Math.min(Number(versionCode), Number(minSupportedVersionCode) || 1));

      const release = {
        id,
        packageName: verification.packageName,
        versionName: sanitizeText(versionName, 40),
        versionCode: Number(versionCode),
        minSupportedVersionCode: minCode,
        releaseNotes: sanitizeText(releaseNotes, 4000),
        isMandatory: Boolean(isMandatory),
        status: publishNow ? "published" : "draft",
        storageKey: path.basename(storageKey),
        originalFilename: sanitizeText(path.basename(String(originalFilename || "shalom-tabernacle.apk")), 120),
        fileSize: Number(verification.fileSize) || 0,
        sha256: verification.sha256,
        certSha256: normalizeCertSha256(verification.certSha256),
        signingScheme: verification.signingScheme || "",
        signatureVerified: Boolean(verification.signatureVerified),
        verifyDetail: sanitizeText(verification.verifyDetail, 200),
        uploadedBy: sanitizeText(uploadedBy, 60),
        publishedAt: publishNow ? nowIso : null,
        createdAt: nowIso
      };

      store.releases.unshift(release);
      if (publishNow) {
        store.activeReleaseId = release.id;
        if (release.isMandatory) {
          store.minimumSupportedVersionCode = Math.max(store.minimumSupportedVersionCode, minCode);
        } else if (minSupportedVersionCode !== undefined && minSupportedVersionCode !== null && String(minSupportedVersionCode).trim() !== "") {
          store.minimumSupportedVersionCode = minCode;
        }
      }
      return release;
    });
  }

  async function publishRelease(releaseId) {
    return mutate((store) => {
      const target = store.releases.find((r) => r.id === releaseId);
      if (!target) throw new Error("Release not found.");
      const apkPath = resolveSafeApkPath(target.storageKey);
      if (!apkPath || !fs.existsSync(apkPath)) {
        throw new Error("Stored APK file for this release is missing.");
      }
      target.status = "published";
      target.publishedAt = new Date().toISOString();
      store.activeReleaseId = target.id;
      if (target.isMandatory) {
        store.minimumSupportedVersionCode = Math.max(1, Math.min(target.versionCode, target.minSupportedVersionCode || target.versionCode));
      }
      return target;
    });
  }

  async function rollbackToRelease(releaseId) {
    return mutate((store) => {
      const target = store.releases.find((r) => r.id === releaseId);
      if (!target) throw new Error("Target release not found.");
      if (store.pinnedCertSha256 && target.certSha256 !== store.pinnedCertSha256) {
        throw new Error("Cannot roll back to a release signed with a different certificate.");
      }
      const apkPath = resolveSafeApkPath(target.storageKey);
      if (!apkPath || !fs.existsSync(apkPath)) {
        throw new Error("Stored APK file for the target release is missing.");
      }
      target.status = "published";
      target.publishedAt = new Date().toISOString();
      store.activeReleaseId = target.id;
      if (store.minimumSupportedVersionCode > target.versionCode) {
        store.minimumSupportedVersionCode = Math.max(1, target.versionCode);
      }
      return target;
    });
  }

  async function updateReleaseMetadata(releaseId, patch = {}) {
    return mutate((store) => {
      const target = store.releases.find((r) => r.id === releaseId);
      if (!target) throw new Error("Release not found.");
      if (patch.releaseNotes !== undefined) {
        target.releaseNotes = sanitizeText(patch.releaseNotes, 4000);
      }
      if (patch.isMandatory !== undefined) {
        target.isMandatory = Boolean(patch.isMandatory);
      }
      if (patch.minSupportedVersionCode !== undefined) {
        const mc = Number(patch.minSupportedVersionCode);
        if (!Number.isInteger(mc) || mc < 1 || mc > target.versionCode) {
          throw new Error(`Minimum supported version code must be between 1 and ${target.versionCode}.`);
        }
        target.minSupportedVersionCode = mc;
      }
      if (store.activeReleaseId === target.id && patch.minSupportedVersionCode !== undefined) {
        store.minimumSupportedVersionCode = target.minSupportedVersionCode;
      }
      return target;
    });
  }

  async function updatePolicy({ minimumSupportedVersionCode, pinnedCertSha256 }) {
    return mutate((store) => {
      if (minimumSupportedVersionCode !== undefined) {
        const mc = Number(minimumSupportedVersionCode);
        if (!Number.isInteger(mc) || mc < 1 || mc > 2_000_000_000) {
          throw new Error("Minimum supported version code must be a whole number >= 1.");
        }
        store.minimumSupportedVersionCode = mc;
      }
      if (pinnedCertSha256 !== undefined) {
        const raw = String(pinnedCertSha256 || "").trim();
        if (!raw) {
          // Only allow clearing pin if no releases exist
          if (store.releases.length > 0) {
            throw new Error("Cannot clear pinned signing certificate while releases exist.");
          }
          store.pinnedCertSha256 = "";
        } else {
          const norm = normalizeCertSha256(raw);
          if (!norm) {
            throw new Error("Signing certificate fingerprint must be a valid 64-character SHA-256 hex string.");
          }
          store.pinnedCertSha256 = norm;
        }
      }
      return {
        minimumSupportedVersionCode: store.minimumSupportedVersionCode,
        pinnedCertSha256: store.pinnedCertSha256,
        pinnedCertSha256Formatted: formatCertSha256Colons(store.pinnedCertSha256)
      };
    });
  }

  async function deleteRelease(releaseId) {
    let storageKeyToDelete = "";
    const deleted = await mutate((store) => {
      const idx = store.releases.findIndex((r) => r.id === releaseId);
      if (idx === -1) throw new Error("Release not found.");
      const target = store.releases[idx];
      if (store.activeReleaseId === target.id) {
        throw new Error("Cannot delete the currently published active release. Roll back or publish another release first.");
      }
      store.releases.splice(idx, 1);
      if (!store.releases.some((r) => r.storageKey === target.storageKey)) {
        storageKeyToDelete = target.storageKey;
      }
      return target;
    });
    if (storageKeyToDelete) {
      const full = resolveSafeApkPath(storageKeyToDelete);
      if (full) await fsp.unlink(full).catch(() => {});
    }
    return deleted;
  }

  async function getReleaseById(releaseId) {
    const store = await read();
    return store.releases.find((r) => r.id === releaseId) || null;
  }

  /**
   * Checks whether an authenticated request comes from an unsupported Android APK version.
   * Checks both the client header AND the server-side session record so omitting headers
   * from an outdated Android session cannot bypass enforcement.
   */
  async function checkVersionAllowed(req) {
    const store = await read();
    const minCode = Math.max(1, Number(store.minimumSupportedVersionCode) || 1);
    if (minCode <= 1) return { allowed: true, minSupportedVersionCode: minCode };

    const headerPlatform = String(req.headers["x-client-platform"] || "").trim().toLowerCase();
    const sessionPlatform = String(req.auth?.session?.clientPlatform || "").trim().toLowerCase();
    const isAndroid = headerPlatform === "android" || sessionPlatform === "android";
    if (!isAndroid) return { allowed: true, minSupportedVersionCode: minCode };

    // Admins managing the server can still access admin endpoints (handled by route exemption)
    const rawHeaderCode = req.headers["x-app-version-code"];
    const headerCode = rawHeaderCode !== undefined && rawHeaderCode !== "" ? Number(rawHeaderCode) : NaN;
    const sessionCode = Number(req.auth?.session?.appVersionCode);

    // Pick the most trustworthy lower bound when both exist
    let effectiveCode = NaN;
    if (Number.isInteger(headerCode) && headerCode >= 1 && Number.isInteger(sessionCode) && sessionCode >= 1) {
      effectiveCode = Math.min(headerCode, sessionCode);
    } else if (Number.isInteger(headerCode) && headerCode >= 1) {
      effectiveCode = headerCode;
    } else if (Number.isInteger(sessionCode) && sessionCode >= 1) {
      effectiveCode = sessionCode;
    }

    if (!Number.isInteger(effectiveCode) || effectiveCode < minCode) {
      const active = getActiveRelease(store);
      return {
        allowed: false,
        code: "APP_UPDATE_REQUIRED",
        installedVersionCode: Number.isInteger(effectiveCode) ? effectiveCode : 0,
        minimumSupportedVersionCode: minCode,
        latestVersion: active?.versionName || "",
        latestVersionCode: active?.versionCode || minCode,
        message: `Your Shalom Tabernacle Android app is outdated (minimum build ${minCode} required). Please update to continue.`
      };
    }

    return { allowed: true, minSupportedVersionCode: minCode };
  }

  return {
    storePath,
    apkDir,
    ensureApkDirSync,
    resolveSafeApkPath,
    read,
    getPublicManifest,
    listForAdmin,
    createRelease,
    publishRelease,
    rollbackToRelease,
    updateReleaseMetadata,
    updatePolicy,
    deleteRelease,
    getReleaseById,
    checkVersionAllowed
  };
}
