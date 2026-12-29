#!/usr/bin/env node
/* ==========================================================
   SHALOM TABERNACLE — SYNC LOCAL ACCOUNTS TO GOOGLE SHEETS
   Safely syncs existing scrypt-hashed accounts (Super Admin +
   families) from local .data/families.json into the configured
   authoritative Google Sheet without needing plaintext passwords.

   Usage:
     node scripts/sync-local-to-sheets.mjs
     node scripts/sync-local-to-sheets.mjs --overwrite

   Security guarantees:
   - Never prints password hashes or private keys.
   - Idempotent by default (skips existing Google Sheet rows
     with a valid Password_Hash unless --overwrite is passed).
   ========================================================== */

import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAuthStore, normalizeLookupIdentifier } from "../auth-store.js";
import { createGoogleSheetsAuthStore } from "../google-sheets-auth-store.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

async function main() {
  const overwrite = process.argv.includes("--overwrite");
  const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, ".data");

  const localStore = createAuthStore({
    dataDir,
    legacyAdminAuthPath: path.join(dataDir, "admin-auth.json")
  });
  const sheetsStore = createGoogleSheetsAuthStore({ env: process.env, webRootDir: ROOT });

  if (!sheetsStore.isConfigured()) {
    console.error(
      JSON.stringify(
        {
          success: false,
          error: "GOOGLE_SHEETS_NOT_CONFIGURED",
          message:
            "Set GOOGLE_SHEETS_SPREADSHEET_ID and Service Account credentials (.secrets/google-service-account.json or env keys) before syncing."
        },
        null,
        2
      )
    );
    process.exit(1);
  }

  await localStore.init();
  const db = await localStore.readDb();
  const localUsers = (db.users || []).filter((u) => Boolean(u.passwordHash));

  await sheetsStore.ensureInitialized();
  const sheetUsers = await sheetsStore.listFamilies({ forceRefresh: true });
  const sheetById = new Map(sheetUsers.map((u) => [u.familyId, u]));

  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  let failed = 0;
  const results = [];

  for (const user of localUsers) {
    const memberId = normalizeLookupIdentifier(user.memberId || "").toUpperCase();
    if (!memberId) continue;

    const existing = sheetById.get(memberId);
    if (existing && existing.hasValidHash && !overwrite) {
      skipped += 1;
      results.push({ memberId, role: user.role, status: "skipped" });
      continue;
    }

    try {
      const outcome = await sheetsStore.upsertFamily(
        {
          memberId,
          fullName: user.fullName,
          mobile: user.mobile || "",
          email: user.email || "",
          familyInfo: user.familyInfo || "",
          role: user.role,
          status: user.status,
          isBlocked: Boolean(user.isBlocked),
          blockedReason: user.blockedReason || "",
          mustSetPassword: Boolean(user.mustSetPassword),
          passwordHash: user.passwordHash,
          passwordUpdatedAt: user.passwordUpdatedAt || user.createdAt,
          createdAt: user.createdAt,
          sessionVersion: 1
        },
        { overwrite: Boolean(existing) }
      );
      if (outcome.action === "updated") updated += 1;
      else inserted += 1;
      results.push({ memberId, role: user.role, status: outcome.action });
    } catch (err) {
      failed += 1;
      results.push({ memberId, role: user.role, status: "failed", reason: err?.message || "Sync failed" });
    }
  }

  console.log(
    JSON.stringify(
      {
        success: failed === 0,
        totalLocalUsers: localUsers.length,
        inserted,
        updated,
        skipped,
        failed,
        results
      },
      null,
      2
    )
  );

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(
    JSON.stringify(
      {
        success: false,
        error: err?.code || "SYNC_FAILED",
        message: err?.message || "Local-to-Sheets sync failed."
      },
      null,
      2
    )
  );
  process.exit(1);
});
