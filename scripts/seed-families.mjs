#!/usr/bin/env node
/* ==========================================================
   SHALOM TABERNACLE — ONE-TIME FAMILY ACCOUNT SEED SCRIPT
   Reads initial family credentials from a temporary file
   passed via --file <path> (JSON array or CSV). NEVER stores
   plaintext passwords inside this script or the repository.

   Usage:
     node scripts/seed-families.mjs --file /tmp/families.json --delete-source
     DATA_DIR=/path/to/data node scripts/seed-families.mjs --file /tmp/families.csv --delete-source

   Input JSON format:
     [ { "familyName": "NAME", "memberId": "FAM-001", "password": "..." }, ... ]
   Input CSV format (header row required):
     Family name,Member ID,Initial password
     NAME,FAM-001,...

   Safety guarantees:
   - Hashes every password immediately using Node.js scrypt + random 16-byte salt.
   - Idempotent: skips existing Member IDs; never duplicates or overwrites.
   - Report NEVER prints passwords or password hashes.
   - Deletes temporary credential file when --delete-source is passed.
   ========================================================== */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ACCOUNT_STATUSES,
  ROLES,
  VERIFICATION_STATUSES,
  createAuthStore,
  hashPasswordWithScrypt,
  sanitizeText
} from "../auth-store.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  let filePath = "";
  let deleteSource = false;
  let dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, ".data");
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--file" && argv[i + 1]) {
      filePath = path.resolve(argv[++i]);
    } else if (a === "--data-dir" && argv[i + 1]) {
      dataDir = path.resolve(argv[++i]);
    } else if (a === "--delete-source") {
      deleteSource = true;
    }
  }
  return { filePath, dataDir, deleteSource };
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

function loadRecords(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.families) ? parsed.families : [];
    return list.map((r) => ({
      familyName: String(r.familyName ?? r["Family name"] ?? r["Family Name"] ?? r.name ?? "").trim(),
      memberId: String(r.memberId ?? r["Member ID"] ?? r["Family Member ID"] ?? "").trim(),
      password: typeof (r.password ?? r["Initial password"] ?? r.initialPassword) === "string"
        ? String(r.password ?? r["Initial password"] ?? r.initialPassword).trim()
        : ""
    }));
  }
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const idxName = headers.findIndex((h) => h.includes("family") && h.includes("name") || h === "name");
  const idxId = headers.findIndex((h) => h.includes("member") || h === "id" || h === "memberid");
  const idxPw = headers.findIndex((h) => h.includes("password"));
  if (idxName === -1 || idxId === -1 || idxPw === -1) {
    throw new Error("CSV must include Family name, Member ID, and Initial password headers.");
  }
  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    return {
      familyName: String(cols[idxName] ?? "").trim(),
      memberId: String(cols[idxId] ?? "").trim(),
      password: String(cols[idxPw] ?? "").trim()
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
  const { filePath, dataDir, deleteSource } = parseArgs(process.argv.slice(2));
  if (!filePath || !fs.existsSync(filePath)) {
    console.error("Usage: node scripts/seed-families.mjs --file <credentials.json|csv> [--data-dir <dir>] [--delete-source]");
    process.exit(1);
  }

  const records = loadRecords(filePath);
  if (!records.length) {
    console.error("No records found in source file.");
    process.exit(1);
  }

  const store = createAuthStore({ dataDir, legacyAdminAuthPath: path.join(dataDir, "admin-auth.json") });
  await store.init();
  await store.createBackup("pre-seed-families").catch(() => {});

  const report = await store.mutate((db) => {
    const created = [];
    const skipped = [];
    const failed = [];
    const nowIso = new Date().toISOString();

    for (const rec of records) {
      const familyName = sanitizeText(rec.familyName, 120);
      const memberId = sanitizeText(
        String(rec.memberId ?? "")
          .replace(/[\u200B-\u200D\uFEFF]/g, "")
          .replace(/\u00A0/g, " ")
          .replace(/[\u2010-\u2015\u2212]/g, "-"),
        40
      ).toUpperCase();
      const rawPassword = rec.password;

      if (!familyName || !memberId || !rawPassword) {
        failed.push({ memberId: memberId || "(missing)", reason: "Missing family name, Member ID, or password" });
        continue;
      }

      if (!/^[A-Z0-9_-]{3,40}$/.test(memberId)) {
        failed.push({ memberId, reason: "Invalid Member ID format" });
        continue;
      }

      const existing = db.users.find(
        (u) => String(u.memberId || "").trim().toUpperCase() === memberId
      );
      if (existing) {
        skipped.push(memberId);
        continue;
      }

      // Hash exact initial password immediately with scrypt + unique random salt
      const passwordHash = hashPasswordWithScrypt(rawPassword);
      const newUser = {
        id: `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        memberId,
        fullName: familyName,
        mobile: "",
        email: "",
        profilePhotoUrl: "",
        familyInfo: `Family: ${familyName}`,
        role: ROLES.MEMBER,
        permissions: [],
        status: ACCOUNT_STATUSES.APPROVED,
        verificationStatus: VERIFICATION_STATUSES.VERIFIED,
        isBlocked: false,
        blockedReason: "",
        blockedAt: null,
        blockedBy: "",
        mustSetPassword: false,
        passwordHash,
        passwordUpdatedAt: nowIso,
        adminNotes: "Preloaded via one-time secure seed script.",
        createdAt: nowIso,
        createdBy: "seed-script",
        updatedAt: nowIso,
        lastLoginAt: null,
        lastLoginDevice: "",
        isEnvManaged: false
      };
      db.users.push(newUser);
      store.appendVerificationRecord(db, {
        user: newUser,
        previousStatus: "NONE",
        newStatus: ACCOUNT_STATUSES.APPROVED,
        previousVerification: "NONE",
        newVerification: VERIFICATION_STATUSES.VERIFIED,
        actor: null,
        reason: "Preloaded authorized Shalom Tabernacle family account"
      });
      created.push(memberId);
    }

    if (created.length > 0) {
      store.appendAuditLog(db, {
        actor: null,
        action: "seed.families",
        targetType: "batch",
        targetId: "initial-seed",
        summary: `Initial seed: ${created.length} created, ${skipped.length} skipped, ${failed.length} failed.`
      });
    }

    return {
      totalInFile: records.length,
      createdCount: created.length,
      skippedCount: skipped.length,
      failedCount: failed.length,
      createdMemberIds: created,
      skippedMemberIds: skipped,
      failed
    };
  });

  let sourceDeleted = false;
  if (deleteSource) {
    sourceDeleted = wipeAndDelete(filePath);
  }

  console.log(JSON.stringify({ success: true, dataDir, sourceDeleted, ...report }, null, 2));
}

main().catch((err) => {
  console.error("Seed failed:", err.message);
  process.exit(1);
});
