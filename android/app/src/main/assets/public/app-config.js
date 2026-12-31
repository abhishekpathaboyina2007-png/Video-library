/* =====================================================================
   SHALOM TABERNACLE — FRONTEND CONFIGURATION
   ---------------------------------------------------------------------
   1. UNIVERSAL VIEWER PASSWORD (for GitHub Pages & Android APK):
      Change the value below to your chosen shared password before
      pushing to GitHub Pages or building the Android APK.

      NOTE: Because GitHub Pages and APKs run client-side, this value
      is visible to anyone who inspects the app's frontend source code.
      It is intended as a lightweight access gate for viewers, NOT
      strong server-side security or Admin authorization.

   2. OPTIONAL BACKEND URL (Admin Dashboard Only):
      Leave SHALOM_API_BASE = "" when running without a hosted backend.
      Regular viewers do NOT need a server or database.
      If you host server.js separately for the Admin Dashboard, set:
        window.SHALOM_API_BASE = "https://your-deployed-backend.example.com";
      Do NOT use temporary AI Studio preview URLs (ais-dev-* / ais-pre-*).
   ===================================================================== */

window.UNIVERSAL_PASSWORD = "Shalom@2022";
window.SHALOM_API_BASE = "";
window.SHALOM_APP_VERSION = "1.0.53";
window.SHALOM_BUILD_NUMBER = 53;

