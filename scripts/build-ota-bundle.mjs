import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const WWW_DIR = path.join(ROOT, "www");
const OUT_DIR = path.join(ROOT, "ota-dist");
const OTA_CONFIG_PATH = path.join(ROOT, "ota-config.json");

function loadOtaConfig() {
  if (!fs.existsSync(OTA_CONFIG_PATH)) {
    return {
      nativeVersion: "1.0",
      minNativeVersionCode: 1,
      maxNativeVersionCode: null,
      channel: "production"
    };
  }
  return JSON.parse(fs.readFileSync(OTA_CONFIG_PATH, "utf8"));
}

function buildBundleId() {
  const explicit = (process.env.OTA_BUNDLE_ID || "").trim();
  if (explicit) {
    if (explicit.toLowerCase() === "public") {
      throw new Error("OTA bundleId cannot be 'public' (reserved by LiveUpdate).");
    }
    return explicit;
  }
  const runNumber = (process.env.GITHUB_RUN_NUMBER || "local").replace(/[^A-Za-z0-9_-]/g, "");
  const sha = (process.env.GITHUB_SHA || Date.now().toString(36))
    .slice(0, 7)
    .replace(/[^A-Za-z0-9_-]/g, "");
  return `ota-b${runNumber}-${sha}`;
}

function injectRuntimeConfig({ appJsPath, repo, version, bundleId }) {
  let content = fs.readFileSync(appJsPath, "utf8");
  content = content
    .replace("__GITHUB_REPO__", repo)
    .replace("__APP_VERSION__", version)
    .replace("__OTA_BUNDLE_ID__", bundleId);
  fs.writeFileSync(appJsPath, content, "utf8");
}

function createFlatZip(sourceDir, zipOutPath) {
  // Always zip the CONTENTS of www/ at the ZIP root so index.html is at top level.
  // Use Python 3 zipfile (built-in) to avoid platform zip CLI differences.
  const pyScript = `
import os, sys, zipfile
src_dir = sys.argv[1]
out_zip = sys.argv[2]
with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for root, dirs, files in os.walk(src_dir):
        dirs.sort()
        files.sort()
        for name in files:
            full = os.path.join(root, name)
            rel = os.path.relpath(full, src_dir).replace(os.sep, '/')
            zf.write(full, rel)
with zipfile.ZipFile(out_zip, 'r') as zf:
    names = zf.namelist()
    if 'index.html' not in names:
        raise RuntimeError('index.html missing at ZIP root')
    print(f'Verified ZIP root ({len(names)} files): index.html present')
`;
  execFileSync("python3", ["-c", pyScript, sourceDir, zipOutPath], { stdio: "inherit" });
}

function sha256Hex(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function optionalSignBase64(filePath) {
  const pem = process.env.OTA_PRIVATE_KEY_PEM || "";
  if (!pem.trim()) return null;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(fs.readFileSync(filePath));
  signer.end();
  return signer.sign(pem, "base64");
}

const config = loadOtaConfig();
const bundleId = buildBundleId();
const repo = (process.env.GITHUB_REPOSITORY || "").trim();
const webVersion = (process.env.OTA_WEB_VERSION || `${config.nativeVersion}.${process.env.GITHUB_RUN_NUMBER || "0"}`).trim();
const commitSha = (process.env.GITHUB_SHA || "").trim();
const notes = (process.env.OTA_NOTES || "").trim().slice(0, 240);

if (!/^[A-Za-z0-9._-]+$/.test(bundleId) || bundleId.toLowerCase() === "public") {
  throw new Error(`Invalid OTA bundleId: ${bundleId}`);
}

// 1. Prepare fresh www/ folder using existing APK asset copier
execFileSync("node", [path.join(ROOT, "scripts", "prepare-apk-web.mjs")], {
  cwd: ROOT,
  stdio: "inherit"
});

// 2. Inject update config ONLY into packaged www/app.js (never mutates source app.js)
const wwwAppJs = path.join(WWW_DIR, "app.js");
if (!fs.existsSync(wwwAppJs)) {
  throw new Error("Missing www/app.js after prepare-apk-web.mjs");
}
injectRuntimeConfig({
  appJsPath: wwwAppJs,
  repo: repo || "__GITHUB_REPO__",
  version: config.nativeVersion || "1.0",
  bundleId
});

// 3. Create output directory and flat ZIP archive
fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const zipName = `${bundleId}.zip`;
const zipPath = path.join(OUT_DIR, zipName);
createFlatZip(WWW_DIR, zipPath);

// 4. Compute SHA-256 checksum (and optional RSA signature if OTA_PRIVATE_KEY_PEM is provided)
const checksum = sha256Hex(zipPath);
const signature = optionalSignBase64(zipPath);
const stat = fs.statSync(zipPath);

// 5. Build immutable GitHub Releases download URL for this bundle
const downloadUrl = repo
  ? `https://github.com/${repo}/releases/download/${bundleId}/${zipName}`
  : `https://example.invalid/${bundleId}/${zipName}`;

const manifest = {
  schemaVersion: 1,
  bundleId,
  webVersion,
  nativeVersion: String(config.nativeVersion || "1.0"),
  minNativeVersionCode: Number(config.minNativeVersionCode) || 1,
  maxNativeVersionCode:
    config.maxNativeVersionCode === null || config.maxNativeVersionCode === undefined
      ? null
      : Number(config.maxNativeVersionCode),
  channel: String(config.channel || "production"),
  url: downloadUrl,
  checksum,
  sizeBytes: stat.size,
  commitSha,
  notes,
  publishedAt: new Date().toISOString()
};

if (signature) {
  manifest.signature = signature;
}

const manifestPath = path.join(OUT_DIR, "ota-manifest.json");
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

console.log(`Built OTA bundle: ${zipName} (${(stat.size / 1024).toFixed(1)} KB)`);
console.log(`SHA-256: ${checksum}`);
console.log(`Manifest written: ota-dist/ota-manifest.json`);
