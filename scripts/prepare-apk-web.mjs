import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "www");

const REQUIRED_FILES = [
  "index.html",
  "app-config.js",
  "auth-ui.js",
  "app.js",
  "manifest.json",
  "service-worker.js",
  "version.json",
  "logo.png",
  "app-icon-192.png",
  "app-icon-512.png",
  "vendor/jsQR.js",
  "vendor/qrcode.js"
];

const OPTIONAL_FILES = [
  "admin.html",
  "admin.js",
  "intro.mp4",
  "Dash.jpg"
];

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

for (const file of REQUIRED_FILES) {
  const src = path.join(ROOT, file);
  if (!fs.existsSync(src)) {
    throw new Error(`Required web asset missing: ${file}`);
  }
  const dest = path.join(OUT_DIR, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

const copiedOptional = [];
for (const file of OPTIONAL_FILES) {
  const src = path.join(ROOT, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(OUT_DIR, file));
    copiedOptional.push(file);
  }
}

console.log(
  `Prepared www/ for Capacitor (${REQUIRED_FILES.length} required, ${copiedOptional.length} optional files copied).`
);
