#!/usr/bin/env node
/* ==========================================================
   SHALOM TABERNACLE — SAFE ACCOUNT LOGIN VERIFICATION SCRIPT
   Verifies family account logins against a live backend URL
   using a temporary JSON or CSV credential file.

   Usage:
     node scripts/verify-accounts.mjs --file /tmp/families.json --url https://your-domain.org
     node scripts/verify-accounts.mjs --file /tmp/families.csv --url https://your-domain.org --blocked-id FAM-099 --delete-source

   Input JSON format:
     [ { "familyName": "NAME", "memberId": "FAM-001", "password": "..." }, ... ]
   Input CSV format (header row required):
     Family name,Member ID,Initial password
     NAME,FAM-001,...

   Safety guarantees:
   - Zero hardcoded passwords or credentials.
   - NEVER logs plaintext passwords, password hashes, or tokens.
   - Automatically logs out each verified session immediately after testing.
   - Verifies invalid credentials are rejected (HTTP 401).
   - Optionally verifies a blocked account stays blocked (HTTP 403).
   - Securely wipes and deletes the source file when --delete-source is passed.
   ========================================================== */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  let filePath = "";
  let baseUrl = "http://127.0.0.1:3000";
  let blockedId = "";
  let deleteSource = false;
  let clientPlatform = "web";
  let origin = "";
  let timeoutMs = 15000;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--file" && argv[i + 1]) {
      filePath = path.resolve(argv[++i]);
    } else if (a === "--url" && argv[i + 1]) {
      baseUrl = String(argv[++i]).trim().replace(/\/+$/, "");
    } else if (a === "--blocked-id" && argv[i + 1]) {
      blockedId = String(argv[++i]).trim();
    } else if (a === "--client-platform" && argv[i + 1]) {
      clientPlatform = String(argv[++i]).trim().toLowerCase() === "android" ? "android" : "web";
    } else if (a === "--origin" && argv[i + 1]) {
      origin = String(argv[++i]).trim();
    } else if (a === "--timeout-ms" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 1000 && n <= 60000) timeoutMs = n;
    } else if (a === "--delete-source") {
      deleteSource = true;
    }
  }
  return { filePath, baseUrl, blockedId, deleteSource, clientPlatform, origin, timeoutMs };
}

function normalizeMemberId(value) {
  return String(value ?? "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .trim()
    .toUpperCase();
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
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.families)
        ? parsed.families
        : [];
    return list.map((r) => ({
      memberId: normalizeMemberId(r.memberId ?? r["Member ID"] ?? r["Family Member ID"] ?? ""),
      password: typeof (r.password ?? r["Initial password"] ?? r.initialPassword) === "string"
        ? String(r.password ?? r["Initial password"] ?? r.initialPassword).trim()
        : ""
    }));
  }
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const idxId = headers.findIndex((h) => h.includes("member") || h === "id" || h === "memberid");
  const idxPw = headers.findIndex((h) => h.includes("password"));
  if (idxId === -1 || idxPw === -1) {
    throw new Error("CSV must include Member ID and Initial password headers.");
  }
  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    return {
      memberId: normalizeMemberId(cols[idxId] ?? ""),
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

async function postJson(url, payload, { clientPlatform, origin, timeoutMs, authToken, cookie }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = {
      "Content-Type": "application/json",
      "X-Requested-With": "ShalomTabernacle"
    };
    if (clientPlatform === "android") {
      headers["X-Client-Platform"] = "android";
    }
    if (origin) {
      headers.Origin = origin;
    }
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    if (cookie) {
      headers.Cookie = cookie;
    }
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const setCookies = typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : res.headers.get("set-cookie")
        ? [res.headers.get("set-cookie")]
        : [];
    let cookiePair = "";
    for (const sc of setCookies) {
      const m = /(?:^|[,\s])(shalom_rt=[^;]+)/i.exec(String(sc || ""));
      if (m) cookiePair = m[1];
    }
    const contentType = String(res.headers.get("content-type") || "").toLowerCase();
    const isJson = contentType.includes("application/json");
    let data = {};
    if (isJson) {
      try {
        data = await res.json();
      } catch {
        data = {};
      }
    }
    return { ok: res.ok, status: res.status, isJson, contentType, data, cookiePair };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const { filePath, baseUrl, blockedId, deleteSource, clientPlatform, origin, timeoutMs } =
    parseArgs(process.argv.slice(2));

  if (!/^https?:\/\//i.test(baseUrl)) {
    console.error("Invalid --url. Must start with http:// or https://");
    process.exit(1);
  }
  if (!filePath || !fs.existsSync(filePath)) {
    console.error(
      "Usage: node scripts/verify-accounts.mjs --file <credentials.json|csv> --url <http(s)://...> [--blocked-id <id>] [--client-platform web|android] [--origin <origin>] [--delete-source]"
    );
    process.exit(1);
  }

  const records = loadRecords(filePath);
  if (!records.length) {
    console.error("No records found in source file.");
    process.exit(1);
  }

  const results = [];
  let passedCount = 0;
  let failedCount = 0;
  const loginUrl = `${baseUrl}/api/auth/login`;
  const refreshUrl = `${baseUrl}/api/auth/refresh`;
  const logoutUrl = `${baseUrl}/api/auth/logout`;

  // Check backend status endpoint first
  let statusCheck = { ok: false, status: 0, isJson: false, configured: false, envManaged: false };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`${baseUrl}/api/auth/status`, {
      headers: origin ? { Origin: origin } : undefined,
      signal: controller.signal
    });
    clearTimeout(timer);
    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    const isJson = ct.includes("application/json");
    const body = isJson ? await res.json().catch(() => ({})) : {};
    statusCheck = {
      ok: res.ok && isJson && Boolean(body.success),
      status: res.status,
      isJson,
      configured: Boolean(body.configured),
      envManaged: Boolean(body.envManaged)
    };
  } catch (err) {
    statusCheck.error = err?.name === "AbortError" ? "TIMEOUT" : "NETWORK_ERROR";
  }

  if (!statusCheck.isJson) {
    if (deleteSource) wipeAndDelete(filePath);
    console.log(JSON.stringify({
      success: false,
      baseUrl,
      error: "BACKEND_NON_JSON_RESPONSE",
      statusCheck,
      message: "Backend did not return JSON from /api/auth/status. Check that the URL points directly to your Shalom Tabernacle Node.js server."
    }, null, 2));
    process.exit(2);
  }

  const normalizedBlockedId = blockedId ? normalizeMemberId(blockedId) : "";
  const activeRecords = normalizedBlockedId
    ? records.filter((r) => r.memberId !== normalizedBlockedId)
    : records;

  let refreshRotationVerified = false;

  for (const rec of activeRecords) {
    if (!rec.memberId || !rec.password) {
      failedCount++;
      results.push({ memberId: rec.memberId || "(missing)", ok: false, status: 0, code: "MISSING_FIELDS" });
      continue;
    }

    try {
      const loginRes = await postJson(
        loginUrl,
        {
          identifier: rec.memberId,
          password: rec.password,
          rememberMe: false,
          clientPlatform,
          appVersion: clientPlatform === "android" ? "verification" : ""
        },
        { clientPlatform, origin, timeoutMs }
      );

      if (loginRes.ok && loginRes.isJson && loginRes.data?.success) {
        let token = typeof loginRes.data.accessToken === "string" ? loginRes.data.accessToken : "";
        let cookiePair = loginRes.cookiePair || "";
        let refreshOk = true;

        if (clientPlatform === "web" && !refreshRotationVerified && cookiePair) {
          const refRes = await postJson(refreshUrl, {}, { clientPlatform, origin, timeoutMs, cookie: cookiePair });
          refreshOk = Boolean(refRes.ok && refRes.isJson && refRes.data?.success && refRes.data?.accessToken);
          if (refreshOk) {
            refreshRotationVerified = true;
            token = refRes.data.accessToken;
            if (refRes.cookiePair) cookiePair = refRes.cookiePair;
          }
        }

        if (refreshOk) {
          passedCount++;
        } else {
          failedCount++;
        }
        const returnedMemberId = loginRes.data?.user?.memberId || rec.memberId;
        results.push({
          memberId: returnedMemberId,
          ok: refreshOk,
          status: loginRes.status,
          code: refreshOk ? "AUTHENTICATED" : "REFRESH_ROTATION_FAILED"
        });

        // Clean up temporary verification session immediately (never log token/cookie)
        if (token || cookiePair) {
          await postJson(logoutUrl, {}, { clientPlatform, origin, timeoutMs, authToken: token, cookie: cookiePair }).catch(() => {});
        }
      } else {
        failedCount++;
        results.push({
          memberId: rec.memberId,
          ok: false,
          status: loginRes.status,
          code: loginRes.isJson
            ? String(loginRes.data?.code || "LOGIN_REJECTED")
            : "NON_JSON_RESPONSE"
        });
      }
    } catch (err) {
      failedCount++;
      results.push({
        memberId: rec.memberId,
        ok: false,
        status: 0,
        code: err?.name === "AbortError" ? "TIMEOUT" : "NETWORK_ERROR"
      });
    }
  }

  // Verify invalid password is rejected for the first valid active Member ID
  const sampleMemberId = activeRecords.find((r) => r.memberId)?.memberId || "NONEXISTENT-ID";
  const bogusPw = `invalid-${crypto.randomBytes(12).toString("hex")}`;
  let invalidCredentialsRejected = false;
  let invalidCredentialsStatus = 0;
  let invalidCredentialsCode = "UNKNOWN";
  try {
    const invRes = await postJson(
      loginUrl,
      { identifier: sampleMemberId, password: bogusPw, rememberMe: false, clientPlatform },
      { clientPlatform, origin, timeoutMs }
    );
    invalidCredentialsStatus = invRes.status;
    invalidCredentialsCode = invRes.isJson ? String(invRes.data?.code || "REJECTED") : "NON_JSON_RESPONSE";
    invalidCredentialsRejected = !invRes.ok && invRes.isJson && invRes.status === 401;
  } catch {
    invalidCredentialsCode = "NETWORK_ERROR";
  }

  // Optionally confirm a blocked account stays blocked (requires known password to return 403 ACCOUNT_BLOCKED without account enumeration)
  let blockedAccountCheck = null;
  if (normalizedBlockedId) {
    const matchingRec = records.find((r) => r.memberId === normalizedBlockedId);
    const probePw = matchingRec?.password || `probe-${crypto.randomBytes(12).toString("hex")}`;
    try {
      const blkRes = await postJson(
        loginUrl,
        { identifier: normalizedBlockedId, password: probePw, rememberMe: false, clientPlatform },
        { clientPlatform, origin, timeoutMs }
      );
      blockedAccountCheck = {
        memberId: normalizedBlockedId,
        usedKnownPassword: Boolean(matchingRec?.password),
        status: blkRes.status,
        code: blkRes.isJson ? String(blkRes.data?.code || "UNKNOWN") : "NON_JSON_RESPONSE",
        blocked: blkRes.status === 403 && blkRes.data?.code === "ACCOUNT_BLOCKED"
      };
    } catch {
      blockedAccountCheck = {
        memberId: normalizedBlockedId,
        status: 0,
        code: "NETWORK_ERROR",
        blocked: false
      };
    }
  }

  let sourceDeleted = false;
  if (deleteSource) {
    sourceDeleted = wipeAndDelete(filePath);
  }

  const allOk =
    failedCount === 0 &&
    invalidCredentialsRejected &&
    (!blockedAccountCheck || blockedAccountCheck.blocked);

  console.log(JSON.stringify({
    success: allOk,
    baseUrl,
    clientPlatform,
    statusCheck,
    totalInFile: records.length,
    passedCount,
    failedCount,
    refreshRotationVerified,
    invalidCredentialsCheck: {
      rejected: invalidCredentialsRejected,
      status: invalidCredentialsStatus,
      code: invalidCredentialsCode
    },
    ...(blockedAccountCheck ? { blockedAccountCheck } : {}),
    sourceDeleted,
    results
  }, null, 2));

  if (!allOk) process.exit(1);
}

main().catch((err) => {
  console.error("Verification failed:", err.message);
  process.exit(1);
});
