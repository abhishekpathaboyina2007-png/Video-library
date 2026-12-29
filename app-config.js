/* =====================================================================
   SHALOM TABERNACLE — PUBLIC API ENDPOINT CONFIGURATION
   ---------------------------------------------------------------------
   This file is PUBLIC (no secrets, passwords, or keys ever go here).

   1. Local / Full-Stack Hosting (server.js serves both UI & API):
      Leave window.SHALOM_API_BASE = "";

   2. GitHub Pages Deployment:
      Site URL: https://abhishekpathaboyina2007-png.github.io/Video-library/
      Deploy server.js to a public HTTPS host, configure ALLOWED_ORIGINS
      to include https://abhishekpathaboyina2007-png.github.io, and set:
        window.SHALOM_API_BASE = "https://your-deployed-backend.example.com";
      Do NOT use temporary AI Studio preview URLs (ais-dev-* / ais-pre-*).

   3. Capacitor Android APK (org.shalomtabernacle.app):
      Set window.SHALOM_API_BASE to the same public HTTPS backend URL
      before running `npm run apk:prepare` or `npm run ota:build`.
   ===================================================================== */

window.SHALOM_API_BASE = "";
