#!/usr/bin/env node
/* ==========================================================
   SHALOM TABERNACLE — GOOGLE SHEETS HEALTH & INIT CLI
   Verifies Service Account connectivity to the configured
   Google Spreadsheet and optionally initializes the required
   worksheets (Families, Login_Audit, App_Settings).

   Usage:
     node scripts/check-google-sheets.mjs
     node scripts/check-google-sheets.mjs --init

   Security:
   - Never prints private keys, tokens, or password hashes.
   ========================================================== */

import "dotenv/config";
import { createGoogleSheetsAuthStore } from "../google-sheets-auth-store.js";

function parseArgs(argv) {
  return {
    init: argv.includes("--init")
  };
}

async function main() {
  const { init } = parseArgs(process.argv.slice(2));
  const store = createGoogleSheetsAuthStore({ env: process.env });

  if (init) {
    if (!store.isConfigured()) {
      console.error(JSON.stringify({
        success: false,
        error: "GOOGLE_SHEETS_NOT_CONFIGURED",
        message: "Set GOOGLE_SHEETS_SPREADSHEET_ID and Service Account credentials in .env or .secrets/ before running --init."
      }, null, 2));
      process.exit(1);
    }
    await store.ensureInitialized();
  }

  const health = await store.verifyConnectionHealth({ checkWorksheets: true });
  const out = {
    success: Boolean(health.configured && health.reachable && health.allRequiredTabsPresent),
    initialized: init,
    ...health
  };
  console.log(JSON.stringify(out, null, 2));
  if (!out.success) {
    process.exit(health.configured ? 2 : 1);
  }
}

main().catch((err) => {
  console.error(JSON.stringify({
    success: false,
    error: err?.code || "CHECK_FAILED",
    message: err?.message || "Google Sheets verification failed."
  }, null, 2));
  process.exit(1);
});
