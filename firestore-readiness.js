/* ==========================================================
   SHALOM TABERNACLE — FIRESTORE PREPARATION & ADC READINESS
   Standby preparation module for future Firestore migration
   using Google Cloud Run Application Default Credentials (ADC).

   SAFETY INVARIANTS:
   - Never activates Firestore production auth unless explicitly
     enabled (FIRESTORE_AUTH_ENABLED=true) AND live Cloud Run ADC
     connectivity & IAM permissions are verified.
   - Never embeds service-account private keys, secrets, or tokens.
   - Never writes or deletes production .data/families.json records.
   ========================================================== */

import fs from "node:fs";
import path from "node:path";
import { google } from "googleapis";
import {
  ACCOUNT_STATUSES,
  ROLES,
  formatScryptHashString,
  normalizeEmail,
  normalizeIndianMobile,
  normalizeLookupIdentifier,
  sanitizeText
} from "./auth-store.js";

export const FIRESTORE_COLLECTIONS = Object.freeze({
  ACCOUNTS: "accounts",
  SESSIONS: "sessions",
  DEVICES: "devices",
  LOGIN_HISTORY: "login_history",
  SECURITY_EVENTS: "security_events",
  AUDIT_LOGS: "audit_logs",
  APPLICATION_SETTINGS: "application_settings"
});

export function loadFirebaseAppletConfig(webRootDir) {
  const configPath = path.join(webRootDir, "firebase-applet-config.json");
  try {
    if (!fs.existsSync(configPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    return {
      projectId: String(parsed.projectId || "").trim(),
      firestoreDatabaseId: String(parsed.firestoreDatabaseId || "").trim() || "(default)",
      storageBucket: String(parsed.storageBucket || "").trim(),
      authDomain: String(parsed.authDomain || "").trim()
    };
  } catch {
    return null;
  }
}

export function toFirestoreAccountDoc(user) {
  const memberId = normalizeLookupIdentifier(user?.memberId || user?.familyId || "").toUpperCase();
  const normalizedMobile = normalizeIndianMobile(user?.mobile || "") || String(user?.mobile || "").trim();
  return {
    id: String(user?.id || memberId),
    memberId,
    fullName: sanitizeText(String(user?.fullName || memberId), 120),
    mobile: normalizedMobile,
    email: normalizeEmail(String(user?.email || "")),
    familyInfo: sanitizeText(String(user?.familyInfo || ""), 300),
    passwordHash: formatScryptHashString(user?.passwordHash || ""),
    role: user?.role || ROLES.MEMBER,
    permissions: Array.isArray(user?.permissions) ? [...user.permissions] : [],
    status: user?.status || ACCOUNT_STATUSES.APPROVED,
    verificationStatus: user?.verificationStatus || "VERIFIED",
    isBlocked: Boolean(user?.isBlocked),
    blockedReason: sanitizeText(String(user?.blockedReason || ""), 240),
    mustSetPassword: Boolean(user?.mustSetPassword),
    passwordUpdatedAt: user?.passwordUpdatedAt || null,
    createdAt: user?.createdAt || new Date().toISOString(),
    updatedAt: user?.updatedAt || new Date().toISOString(),
    lastLoginAt: user?.lastLoginAt || null,
    lastLoginDevice: sanitizeText(String(user?.lastLoginDevice || ""), 160)
  };
}

export function createFirestoreReadinessProbe({ env = process.env, webRootDir = process.cwd() } = {}) {
  function isActivationRequested() {
    return /^(true|1|yes)$/i.test(String(env.FIRESTORE_AUTH_ENABLED || "").trim());
  }

  async function verifyConnectionHealth() {
    const cfg = loadFirebaseAppletConfig(webRootDir);
    if (!cfg || !cfg.projectId) {
      return {
        provisioned: false,
        activationRequested: isActivationRequested(),
        activeInProduction: false,
        adcReachable: false,
        collectionsPlanned: Object.values(FIRESTORE_COLLECTIONS),
        error: "firebase-applet-config.json is missing projectId."
      };
    }

    const dbId = cfg.firestoreDatabaseId || "(default)";
    let runtimeEmail = "";
    let runtimeProject = "";
    try {
      const auth = new google.auth.GoogleAuth({
        scopes: [
          "https://www.googleapis.com/auth/cloud-platform",
          "https://www.googleapis.com/auth/datastore"
        ]
      });
      const creds = await auth.getCredentials().catch(() => ({}));
      runtimeEmail = String(creds?.client_email || "").trim();
      runtimeProject = String((await auth.getProjectId().catch(() => "")) || "").trim();
      const client = await auth.getClient();
      const tokenRes = await client.getAccessToken();
      const token = tokenRes?.token || "";
      if (!token) {
        return {
          provisioned: Boolean(cfg.firestoreDatabaseId),
          projectId: cfg.projectId,
          firestoreDatabaseId: dbId,
          runtimeServiceAccount: runtimeEmail || null,
          runtimeHostProject: runtimeProject || null,
          activationRequested: isActivationRequested(),
          activeInProduction: false,
          adcReachable: false,
          httpStatus: null,
          collectionsPlanned: Object.values(FIRESTORE_COLLECTIONS),
          error: "Cloud Run ADC did not return an access token."
        };
      }

      const probeUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(dbId)}/documents/test/connection`;
      const res = await fetch(probeUrl, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const body = await res.json().catch(() => ({}));
      const adcReachable = res.ok || res.status === 404; // 404 means IAM succeeded & doc simply doesn't exist yet

      return {
        provisioned: Boolean(cfg.firestoreDatabaseId),
        projectId: cfg.projectId,
        firestoreDatabaseId: dbId,
        runtimeServiceAccount: runtimeEmail || null,
        runtimeHostProject: runtimeProject || null,
        activationRequested: isActivationRequested(),
        activeInProduction: false,
        adcReachable,
        httpStatus: res.status,
        collectionsPlanned: Object.values(FIRESTORE_COLLECTIONS),
        requiredIamRole: "roles/datastore.user",
        error: adcReachable
          ? ""
          : String(body?.error?.message || `Firestore ADC probe returned HTTP ${res.status}.`)
      };
    } catch (err) {
      return {
        provisioned: Boolean(cfg.firestoreDatabaseId),
        projectId: cfg.projectId,
        firestoreDatabaseId: dbId,
        runtimeServiceAccount: runtimeEmail || null,
        runtimeHostProject: runtimeProject || null,
        activationRequested: isActivationRequested(),
        activeInProduction: false,
        adcReachable: false,
        httpStatus: null,
        collectionsPlanned: Object.values(FIRESTORE_COLLECTIONS),
        requiredIamRole: "roles/datastore.user",
        error: String(err?.message || "Unable to query Firestore via Cloud Run ADC.")
      };
    }
  }

  return {
    collections: FIRESTORE_COLLECTIONS,
    isActivationRequested,
    getConfig: () => loadFirebaseAppletConfig(webRootDir),
    toFirestoreAccountDoc,
    verifyConnectionHealth
  };
}
