import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const ANDROID_DIR = path.join(ROOT, "android");
const CAP_SETTINGS_PATH = path.join(ANDROID_DIR, "capacitor.settings.gradle");

if (!fs.existsSync(CAP_SETTINGS_PATH)) {
  throw new Error(`Missing ${CAP_SETTINGS_PATH}. Run "npx cap sync android" first.`);
}

const original = fs.readFileSync(CAP_SETTINGS_PATH, "utf8");
const updated = original.replace(
  /project\('([^']+)'\)\.projectDir\s*=\s*new File\((?:settingsDir,\s*)?'([^']+)'\)/g,
  (_match, projectPath, relDir) => {
    const resolvedDir = path.resolve(ANDROID_DIR, relDir);
    const pluginBuildGradle = path.join(resolvedDir, "build.gradle");
    if (!fs.existsSync(pluginBuildGradle)) {
      throw new Error(
        `Android Gradle configuration missing for ${projectPath} at ${resolvedDir} (expected build.gradle). Run "npm install" first.`
      );
    }
    return `project('${projectPath}').projectDir = new File(settingsDir, '${relDir}')`;
  }
);

if (updated !== original) {
  fs.writeFileSync(CAP_SETTINGS_PATH, updated, "utf8");
  console.log("Anchored android/capacitor.settings.gradle projectDir paths to settingsDir.");
} else {
  console.log("android/capacitor.settings.gradle projectDir paths verified.");
}
