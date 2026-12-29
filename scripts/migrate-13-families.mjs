#!/usr/bin/env node
/* ==========================================================
   SHALOM TABERNACLE — IDEMPOTENT 13-FAMILY MIGRATION CLI
   Safely seeds or updates FAM-001..FAM-013 in the configured
   authoritative Google Sheet without hardcoding or logging passwords.

   Usage:
     node scripts/migrate-13-families.mjs --file /tmp/families.json
     node scripts/migrate-13-families.mjs --file /tmp/families.csv --delete-source
     node scripts/migrate-13-families.mjs --file /tmp/families.json --dry-run
     node scripts/migrate-13-families.mjs --file /tmp/families.json --overwrite

   Safety guarantees:
   - Never overwrites existing valid accounts unless --overwrite is explicitly set.
   - Hashes passwords with Node scrypt (scrypt$<salt>$<hash>) before writing to Sheets.
   - Never prints plaintext passwords, hashes, or Service Account secrets.
   - Securely zero-fills and deletes the source file when --delete-source is passed.
   ========================================================== */

import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import {
  INTENDED_13_FAMILIES,
  normalizeLookupIdentifier,
  validatePasswordStrength
} from "../auth-store.js";
import { createGoogleSheetsAuthStore } from "../google-sheets-auth-store.js";

function parseArgs(argv) {
  let filePath = "";
  let overwrite = false;
  let dryRun = false;
  let deleteSource = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--file" && argv[i + 1]) {
      filePath = path.resolve(argv[++i]);
    } else if (a === "--overwrite") {
      overwrite = true;
    } else if (a === "--dry-run") {
      dryRun = true;
    } else if (a === "--delete-source") {
      deleteSource = true;
    }
  }
  return { filePath, overwrite, dryRun, deleteSource };
}

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function loadEntriesFromFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const trimmed = raw.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.families)
        ? parsed.families
        : [];
    return list.map((r) => ({
      memberId: normalizeLookupIdentifier(r.memberId ?? r.familyId ?? r["Member ID"] ?? r["Family Member ID"] ?? r.Family_ID ?? "").toUpperCase(),
      familyName: String(r.familyName ?? r.fullName ?? r["Family name"] ?? r["Family Name"] ?? r.Family_Name ?? "").trim(),
      password: typeof (r.password ?? r["Initial password"] ?? r.initialPassword ?? r.Password) === "string"
        ? String(r.password ?? r["Initial password"] ?? r.initialPassword ?? r.Password).trim()
        : "",
      mobile: String(r.mobile ?? r.Mobile ?? "").trim(),
      email: String(r.email ?? r.Email ?? "").trim(),
      familyInfo: String(r.familyInfo ?? r.Family_Info ?? "").trim()
    }));
  }

  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const idxId = headers.findIndex((h) => h.includes("member") || h.includes("family_id") || h === "id" || h === "memberid" || h === "familyid");
  const idxName = headers.findIndex((h) => h.includes("family name") || h.includes("family_name") || h === "name");
  const idxPw = headers.findIndex((h) => h.includes("password"));
  const idxMobile = headers.findIndex((h) => h.includes("mobile") || h.includes("phone"));
  const idxEmail = headers.findIndex((h) => h.includes("email"));
  const idxInfo = headers.findIndex((h) => h.includes("info") || h.includes("details"));

  if (idxId === -1 || idxPw === -1) {
    throw new Error("CSV must include Member ID (or Family_ID) and Password columns.");
  }

  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    return {
      memberId: normalizeLookupIdentifier(cols[idxId] ?? "").toUpperCase(),
      familyName: idxName >= 0 ? String(cols[idxName] ?? "").trim() : "",
      password: String(cols[idxPw] ?? "").trim(),
      mobile: idxMobile >= 0 ? String(cols[idxMobile] ?? "").trim() : "",
      email: idxEmail >= 0 ? String(cols[idxEmail] ?? "").trim() : "",
      familyInfo: idxInfo >= 0 ? String(cols[idxInfo] ?? "").trim() : ""
    };
  });
}

function wipeAndDelete(filePath) {
  try {
    const st = fs.statSync(filePath);
    if (st.isFile() && st.size > 0 && st.size < 10 * 1024 * 1024) {
      fs.writeFileSync(filePath, Buffer.alloc(st.size, 0));
    }
    fs.unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const { filePath, overwrite, dryRun, deleteSource } = parseArgs(process.argv.slice(2));
  if (!filePath || !fs.existsSync(filePath)) {
    console.error(
      "Usage: node scripts/migrate-13-families.mjs --file <families.json|csv> [--overwrite] [--dry-run] [--delete-source]"
    );
    process.exit(1);
  }

  const entries = loadEntriesFromFile(filePath);
  if (!entries.length) {
    console.error("No records found in source file.");
    process.exit(1);
  }

  const store = createGoogleSheetsAuthStore({ env: process.env });
  if (!store.isConfigured()) {
    console.error(JSON.stringify({
      success: false,
      error: "GOOGLE_SHEETS_NOT_CONFIGURED",
      message: "Set GOOGLE_SHEETS_SPREADSHEET_ID and Service Account credentials before running migration."
    }, null, 2));
    process.exit(1);
  }

  if (dryRun) {
    const existingStatus = await store.get13FamiliesStatus();
    const byId = new Map(entries.map((e) => [e.memberId, e]));
    const preview = INTENDED_13_FAMILIES.map((spec) => {
      const sheetRec = existingStatus.find((s) => s.memberId === spec.memberId);
      const inputRec = byId.get(spec.memberId);
      const pwErr = inputRec?.password ? validatePasswordStrength(inputRec.password) : "Missing password input";
      let plannedAction = "skip_needs_password";
      if (sheetRec?.presentInSheets && sheetRec?.hasValidHash && !overwrite) {
        plannedAction = "skip_existing_preserved";
      } else if (inputRec?.password && !pwErr) {
        plannedAction = sheetRec?.presentInSheets ? "update_overwrite" : "insert_new";
      } else if (inputRec?.password && pwErr) {
        plannedAction = "fail_weak_password";
      }
      return {
        memberId: spec.memberId,
        expectedName: spec.familyName,
        presentInSheets: Boolean(sheetRec?.presentInSheets),
        hasValidHash: Boolean(sheetRec?.hasValidHash),
        plannedAction,
        ...(plannedAction === "fail_weak_password" ? { reason: pwErr } : {})
      };
    });
    console.log(JSON.stringify({
      success: true,
      dryRun: true,
      overwrite,
      totalIntended: INTENDED_13_FAMILIES.length,
      preview
    }, null, 2));
    return;
  }

  const outcome = await store.migrate13Families({
    entries,
    overwriteExisting: overwrite
  });

  const sourceDeleted = deleteSource ? wipeAndDelete(filePath) : false;
  console.log(JSON.stringify({
    success: outcome.failed === 0,
    dryRun: false,
    overwrite,
    sourceDeleted,
    ...outcome
  }, null, 2));

  if (outcome.failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(JSON.stringify({
    success: false,
    error: err?.code || "MIGRATION_FAILED",
    message: err?.message || "13-family migration failed."
  }, null, 2));
  process.exit(1);
});
