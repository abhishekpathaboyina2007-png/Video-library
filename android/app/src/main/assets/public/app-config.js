/* =====================================================================
   SHALOM TABERNACLE — FRONTEND CONFIGURATION
   ---------------------------------------------------------------------
   1. UNIFIED GOOGLE APPS SCRIPT API (Shared QR Auth, Devices, Library):
      All universal QR verification, device authorization/revocation,
      admin login, and video/playlist/section API calls go directly to
      the deployed Google Apps Script Web App below.
      No secrets, QR tokens, or passwords are stored in frontend files.

   2. OPTIONAL EXPRESS BACKEND URL (Leave empty for GitHub Pages / APK):
      Leave SHALOM_API_BASE = "" when using the unified Google Apps
      Script backend. Do NOT use temporary AI Studio preview URLs.
   ===================================================================== */

window.SHALOM_UNIFIED_API_URL = "https://script.google.com/macros/s/AKfycbwDQNX5PColQOdTPpborPZjff8S7mAu8gawXXgpcgm2wLLUR_ip882C9IU_Iw934FJn/exec";
window.SHALOM_API_BASE = "";
window.SHALOM_APP_VERSION = "1.0.80";
window.SHALOM_BUILD_NUMBER = 80;


