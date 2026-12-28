/* ==========================================================
   SHALOM TABERNACLE — PURE NODE.JS APK INSPECTOR & VERIFIER
   Zero external dependencies, zero shell execution for parsing.

   Extracts & validates directly from an Android .apk archive:
   - ZIP integrity & magic bytes (bounded memory reads, no extraction)
   - AndroidManifest.xml (AXML binary XML): package, versionCode, versionName
   - APK Signature Scheme v2 / v3 X.509 certificate & cryptographic signature
   - JAR (v1) META-INF/*.RSA|DSA|EC certificate fallback (via openssl execFile)
   - Exact SHA-256 checksum of the entire APK file
   - Exact SHA-256 fingerprint of the signing certificate
   ========================================================== */

import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import zlib from "node:zlib";

export const EXPECTED_PACKAGE_NAME = "org.shalomtabernacle.app";

const ZIP_LOCAL_SIG = 0x04034b50;
const ZIP_CD_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;

const APK_SIG_BLOCK_MAGIC = Buffer.from("APK Sig Block 42", "ascii");
const APK_SIG_V2_ID = 0x7109871a;
const APK_SIG_V3_ID = 0xf05368c0;
const APK_SIG_V31_ID = 0x1b93ad61;

const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
const MAX_CERT_ENTRY_BYTES = 512 * 1024;
const MAX_CD_ENTRIES = 100_000;

export function normalizeCertSha256(raw) {
  if (typeof raw !== "string") return "";
  const cleaned = raw.replace(/[^a-fA-F0-9]/g, "").toLowerCase();
  return cleaned.length === 64 ? cleaned : "";
}

export function formatCertSha256Colons(hex) {
  const clean = normalizeCertSha256(hex).toUpperCase();
  if (!clean) return "";
  return clean.match(/.{2}/g).join(":");
}

export function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

function readExact(fd, length, position) {
  if (length <= 0) return Buffer.alloc(0);
  const buf = Buffer.alloc(length);
  let total = 0;
  while (total < length) {
    const n = fs.readSync(fd, buf, total, length - total, position + total);
    if (n <= 0) throw new Error("Unexpected end of APK archive.");
    total += n;
  }
  return buf;
}

function findZipEocd(fd, fileSize) {
  if (fileSize < 22) {
    throw new Error("File is too small to be a valid Android APK.");
  }
  const head = readExact(fd, 4, 0);
  if (head.readUInt32LE(0) !== ZIP_LOCAL_SIG) {
    throw new Error("Uploaded file is not a valid APK/ZIP archive.");
  }

  const tailLen = Math.min(fileSize, 65557);
  const tailPos = fileSize - tailLen;
  const tail = readExact(fd, tailLen, tailPos);

  for (let i = tail.length - 22; i >= 0; i -= 1) {
    if (tail.readUInt32LE(i) === ZIP_EOCD_SIG) {
      const commentLen = tail.readUInt16LE(i + 20);
      if (i + 22 + commentLen === tail.length) {
        const totalEntries = tail.readUInt16LE(i + 10);
        const cdSize = tail.readUInt32LE(i + 12);
        const cdOffset = tail.readUInt32LE(i + 16);
        if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
          throw new Error("ZIP64 APKs are not supported by this verifier.");
        }
        if (cdOffset + cdSize > fileSize) {
          throw new Error("Corrupted APK central directory bounds.");
        }
        if (totalEntries > MAX_CD_ENTRIES) {
          throw new Error("APK contains too many archive entries.");
        }
        return { totalEntries, cdSize, cdOffset };
      }
    }
  }
  throw new Error("Invalid APK archive: ZIP End of Central Directory not found.");
}

function listZipEntries(fd, eocd) {
  const cdBuf = readExact(fd, eocd.cdSize, eocd.cdOffset);
  const entries = [];
  let pos = 0;
  while (pos + 46 <= cdBuf.length && entries.length < eocd.totalEntries) {
    const sig = cdBuf.readUInt32LE(pos);
    if (sig !== ZIP_CD_SIG) break;
    const method = cdBuf.readUInt16LE(pos + 10);
    const compressedSize = cdBuf.readUInt32LE(pos + 20);
    const uncompressedSize = cdBuf.readUInt32LE(pos + 24);
    const nameLen = cdBuf.readUInt16LE(pos + 28);
    const extraLen = cdBuf.readUInt16LE(pos + 30);
    const commentLen = cdBuf.readUInt16LE(pos + 32);
    const localHeaderOffset = cdBuf.readUInt32LE(pos + 42);
    if (pos + 46 + nameLen > cdBuf.length) break;
    const name = cdBuf.toString("utf8", pos + 46, pos + 46 + nameLen);
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readZipEntryBytes(fd, fileSize, entry, maxBytes) {
  if (entry.compressedSize > maxBytes * 2 || entry.uncompressedSize > maxBytes) {
    throw new Error(`APK entry "${entry.name}" exceeds allowed safety size limit.`);
  }
  if (entry.localHeaderOffset + 30 > fileSize) {
    throw new Error(`Corrupted local header offset for "${entry.name}".`);
  }
  const lh = readExact(fd, 30, entry.localHeaderOffset);
  if (lh.readUInt32LE(0) !== ZIP_LOCAL_SIG) {
    throw new Error(`Invalid local header signature for "${entry.name}".`);
  }
  const lhNameLen = lh.readUInt16LE(26);
  const lhExtraLen = lh.readUInt16LE(28);
  const dataPos = entry.localHeaderOffset + 30 + lhNameLen + lhExtraLen;
  if (dataPos + entry.compressedSize > fileSize) {
    throw new Error(`Truncated data for APK entry "${entry.name}".`);
  }
  const raw = readExact(fd, entry.compressedSize, dataPos);
  if (entry.method === 0) {
    if (raw.length > maxBytes) {
      throw new Error(`APK entry "${entry.name}" exceeds size limit.`);
    }
    return raw;
  }
  if (entry.method === 8) {
    return zlib.inflateRawSync(raw, { maxOutputLength: maxBytes });
  }
  throw new Error(`Unsupported compression method (${entry.method}) for "${entry.name}".`);
}

/* ---------- Android Binary XML (AXML) Manifest Parser ---------- */

function decodeLengthUtf8(buf, offset) {
  let len = buf[offset];
  let pos = offset + 1;
  if (len & 0x80) {
    len = ((len & 0x7f) << 8) | buf[pos];
    pos += 1;
  }
  return { len, pos };
}

function decodeLengthUtf16(buf, offset) {
  let len = buf.readUInt16LE(offset);
  let pos = offset + 2;
  if (len & 0x8000) {
    const low = buf.readUInt16LE(pos);
    len = ((len & 0x7fff) << 16) | low;
    pos += 2;
  }
  return { len, pos };
}

function parseAxmlStringPool(buf, chunkStart, chunkSize) {
  const headerSize = buf.readUInt16LE(chunkStart + 2);
  const stringCount = buf.readUInt32LE(chunkStart + 8);
  const flags = buf.readUInt32LE(chunkStart + 16);
  const stringsStart = buf.readUInt32LE(chunkStart + 20);
  const isUtf8 = (flags & 0x100) !== 0;

  if (stringCount > 50_000) {
    throw new Error("AndroidManifest string pool is abnormally large.");
  }

  const offsetsBase = chunkStart + headerSize;
  const dataBase = chunkStart + stringsStart;
  const chunkEnd = chunkStart + chunkSize;
  const strings = new Array(stringCount);

  for (let i = 0; i < stringCount; i += 1) {
    if (offsetsBase + i * 4 + 4 > chunkEnd) {
      strings[i] = "";
      continue;
    }
    const rel = buf.readUInt32LE(offsetsBase + i * 4);
    const p = dataBase + rel;
    if (p >= chunkEnd) {
      strings[i] = "";
      continue;
    }
    if (isUtf8) {
      const charInfo = decodeLengthUtf8(buf, p);
      const byteInfo = decodeLengthUtf8(buf, charInfo.pos);
      const end = Math.min(byteInfo.pos + byteInfo.len, chunkEnd);
      strings[i] = buf.toString("utf8", byteInfo.pos, end);
    } else {
      const u16Info = decodeLengthUtf16(buf, p);
      const byteLen = u16Info.len * 2;
      const end = Math.min(u16Info.pos + byteLen, chunkEnd);
      strings[i] = buf.toString("utf16le", u16Info.pos, end);
    }
  }
  return strings;
}

function parseAndroidManifestBinary(buf) {
  if (buf.length < 8) {
    throw new Error("AndroidManifest.xml is empty or corrupted.");
  }
  const docType = buf.readUInt16LE(0);
  if (docType !== 0x0003) {
    throw new Error("AndroidManifest.xml is not valid Android binary XML.");
  }

  let strings = [];
  let packageName = "";
  let versionCode = null;
  let versionName = "";

  let pos = buf.readUInt16LE(2);
  while (pos + 8 <= buf.length) {
    const chunkType = buf.readUInt16LE(pos);
    const chunkSize = buf.readUInt32LE(pos + 4);
    if (chunkSize < 8 || pos + chunkSize > buf.length) break;

    if (chunkType === 0x0001) {
      strings = parseAxmlStringPool(buf, pos, chunkSize);
    } else if (chunkType === 0x0102) {
      // START_ELEMENT
      if (pos + 36 <= pos + chunkSize) {
        const nameIdx = buf.readInt32LE(pos + 20);
        const attrStart = buf.readUInt16LE(pos + 24);
        const attrSize = buf.readUInt16LE(pos + 26);
        const attrCount = buf.readUInt16LE(pos + 28);
        const elemName = nameIdx >= 0 && nameIdx < strings.length ? strings[nameIdx] : "";

        if (elemName === "manifest" && attrSize >= 20) {
          let attrPos = pos + 16 + attrStart;
          for (let i = 0; i < attrCount; i += 1) {
            if (attrPos + 20 > pos + chunkSize) break;
            const attrNameIdx = buf.readInt32LE(attrPos + 4);
            const rawValIdx = buf.readInt32LE(attrPos + 8);
            const dataType = buf.readUInt8(attrPos + 15);
            const data = buf.readUInt32LE(attrPos + 16);
            const attrName = attrNameIdx >= 0 && attrNameIdx < strings.length ? strings[attrNameIdx] : "";

            if (attrName === "package") {
              if (rawValIdx >= 0 && rawValIdx < strings.length) packageName = strings[rawValIdx];
              else if (dataType === 0x03 && data < strings.length) packageName = strings[data];
            } else if (attrName === "versionCode") {
              if (dataType === 0x10 || dataType === 0x11) {
                versionCode = buf.readInt32LE(attrPos + 16);
              }
            } else if (attrName === "versionName") {
              if (dataType === 0x03 && data < strings.length) versionName = strings[data];
              else if (rawValIdx >= 0 && rawValIdx < strings.length) versionName = strings[rawValIdx];
              else if (dataType === 0x10) versionName = String(buf.readInt32LE(attrPos + 16));
            }
            attrPos += attrSize;
          }
          break;
        }
      }
    }
    pos += chunkSize;
  }

  return { packageName, versionCode, versionName };
}

/* ---------- APK Signature Scheme v2 / v3 Parser & Verifier ---------- */

function readLenPrefixedU32(buf, state) {
  if (state.pos + 4 > buf.length) return null;
  const len = buf.readUInt32LE(state.pos);
  state.pos += 4;
  if (len > buf.length - state.pos) return null;
  const slice = buf.subarray(state.pos, state.pos + len);
  state.pos += len;
  return slice;
}

function verifyV2V3Signature(signedDataBuf, signaturesBuf, certDer, pubKeyDer) {
  // Check certificate public key matches declared SPKI publicKey if provided
  let x509;
  try {
    x509 = new crypto.X509Certificate(certDer);
  } catch {
    return { verified: false, reason: "Invalid X.509 signing certificate DER." };
  }

  if (pubKeyDer && pubKeyDer.length > 0) {
    try {
      const certSpki = x509.publicKey.export({ type: "spki", format: "der" });
      if (!certSpki.equals(pubKeyDer)) {
        return { verified: false, reason: "APK public key does not match certificate public key." };
      }
    } catch {
      return { verified: false, reason: "Unable to compare APK public key with certificate." };
    }
  }

  if (!signaturesBuf || signaturesBuf.length === 0) {
    return { verified: false, reason: "No signature entries in APK signing block." };
  }

  const sigList = signaturesBuf;
  const cursor = { pos: 0 };
  let attempted = 0;
  while (cursor.pos < sigList.length) {
    const entry = readLenPrefixedU32(sigList, cursor);
    if (!entry || entry.length < 8) break;
    const algoId = entry.readUInt32LE(0);
    const sigCursor = { pos: 4 };
    const sigBytes = readLenPrefixedU32(entry, sigCursor);
    if (!sigBytes) continue;

    let digestAlg = null;
    let verifyOpts = null;
    // Standard Android APK Signature Scheme algorithm IDs
    if (algoId === 0x0103) digestAlg = "sha256"; // RSASSA-PKCS1-v1_5 SHA-256
    else if (algoId === 0x0104) digestAlg = "sha512"; // RSASSA-PKCS1-v1_5 SHA-512
    else if (algoId === 0x0101) {
      digestAlg = "sha256"; // RSASSA-PSS SHA-256
      verifyOpts = {
        padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
        saltLength: 32
      };
    } else if (algoId === 0x0102) {
      digestAlg = "sha512"; // RSASSA-PSS SHA-512
      verifyOpts = {
        padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
        saltLength: 64
      };
    } else if (algoId === 0x0201) digestAlg = "sha256"; // ECDSA SHA-256
    else if (algoId === 0x0202) digestAlg = "sha512"; // ECDSA SHA-512
    else if (algoId === 0x0301) digestAlg = "sha256"; // DSA SHA-256

    if (!digestAlg) continue;
    attempted += 1;

    try {
      const keyInput = verifyOpts ? { key: x509.publicKey, ...verifyOpts } : x509.publicKey;
      const ok = crypto.verify(digestAlg, signedDataBuf, keyInput, sigBytes);
      if (ok) {
        return { verified: true, algorithmId: `0x${algoId.toString(16)}`, subject: x509.subject, issuer: x509.issuer, validTo: x509.validTo };
      }
    } catch {
      // try next signature algorithm if present
    }
  }

  return {
    verified: false,
    reason: attempted
      ? "APK signing block signature verification failed."
      : "Unsupported APK signature algorithm ID."
  };
}

function parseApkSigningBlock(fd, cdOffset) {
  if (cdOffset < 32) return null;
  const footer = readExact(fd, 24, cdOffset - 24);
  const magic = footer.subarray(8, 24);
  if (!magic.equals(APK_SIG_BLOCK_MAGIC)) {
    return null;
  }
  const blockSizeFooter = Number(footer.readBigUInt64LE(0));
  if (!Number.isSafeInteger(blockSizeFooter) || blockSizeFooter < 24 || blockSizeFooter > 16 * 1024 * 1024) {
    return null;
  }
  const blockStart = cdOffset - blockSizeFooter - 8;
  if (blockStart < 0) return null;

  const blockHeader = readExact(fd, 8, blockStart);
  const blockSizeHeader = Number(blockHeader.readBigUInt64LE(0));
  if (blockSizeHeader !== blockSizeFooter) {
    throw new Error("Corrupted APK Signing Block header/footer mismatch.");
  }

  const pairsLen = blockSizeFooter - 24;
  const pairsBuf = readExact(fd, pairsLen, blockStart + 8);
  const signers = [];
  let pos = 0;

  while (pos + 12 <= pairsBuf.length) {
    const pairLen = Number(pairsBuf.readBigUInt64LE(pos));
    pos += 8;
    if (!Number.isSafeInteger(pairLen) || pairLen < 4 || pos + pairLen > pairsBuf.length) break;
    const id = pairsBuf.readUInt32LE(pos);
    const val = pairsBuf.subarray(pos + 4, pos + pairLen);
    pos += pairLen;

    if (id === APK_SIG_V2_ID || id === APK_SIG_V3_ID || id === APK_SIG_V31_ID) {
      const scheme = id === APK_SIG_V2_ID ? "v2" : id === APK_SIG_V3_ID ? "v3" : "v3.1";
      const list = readLenPrefixedU32(val, { pos: 0 });
      if (!list) continue;
      const sCursor = { pos: 0 };
      while (sCursor.pos < list.length) {
        const signer = readLenPrefixedU32(list, sCursor);
        if (!signer) break;
        const cur = { pos: 0 };
        const signedData = readLenPrefixedU32(signer, cur);
        if (!signedData) continue;
        // In v3/v3.1, minSdk (4 bytes) and maxSdk (4 bytes) follow signedData
        if (scheme !== "v2") {
          cur.pos += 8;
        }
        const signatures = readLenPrefixedU32(signer, cur);
        const pubKey = readLenPrefixedU32(signer, cur);
        if (!signatures) continue;

        const sdCur = { pos: 0 };
        const _digests = readLenPrefixedU32(signedData, sdCur);
        const certsSeq = readLenPrefixedU32(signedData, sdCur);
        if (!certsSeq) continue;
        const firstCert = readLenPrefixedU32(certsSeq, { pos: 0 });
        if (!firstCert || firstCert.length < 32) continue;

        const certSha256 = crypto.createHash("sha256").update(firstCert).digest("hex");
        const sigCheck = verifyV2V3Signature(signedData, signatures, firstCert, pubKey);
        signers.push({
          scheme,
          certSha256,
          signatureVerified: sigCheck.verified,
          verifyDetail: sigCheck.verified ? sigCheck.algorithmId : sigCheck.reason,
          subject: sigCheck.subject || "",
          validTo: sigCheck.validTo || ""
        });
      }
    }
  }

  return signers.length ? signers : null;
}

function extractV1CertFallback(fd, fileSize, entries) {
  const sigEntries = entries.filter((e) =>
    /^META-INF\/[^/]+\.(RSA|DSA|EC)$/i.test(e.name)
  );
  if (!sigEntries.length) return null;

  for (const entry of sigEntries) {
    try {
      const pkcs7Der = readZipEntryBytes(fd, fileSize, entry, MAX_CERT_ENTRY_BYTES);
      const pemOutput = execFileSync("openssl", ["pkcs7", "-inform", "DER", "-print_certs"], {
        input: pkcs7Der,
        timeout: 5000,
        maxBuffer: 2 * 1024 * 1024
      }).toString("utf8");
      const match = pemOutput.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
      if (match) {
        const x509 = new crypto.X509Certificate(match[0]);
        const certSha256 = crypto.createHash("sha256").update(x509.raw).digest("hex");
        return [
          {
            scheme: "v1",
            certSha256,
            signatureVerified: false,
            verifyDetail: "v1 JAR certificate extracted; confirm full APK signature with apksigner.",
            subject: x509.subject,
            validTo: x509.validTo
          }
        ];
      }
    } catch {
      // continue to next META-INF signature file
    }
  }
  return null;
}

/**
 * Inspects and validates an Android APK file on disk.
 * Does NOT extract arbitrary archive contents and uses zero shell interpolation.
 */
export async function inspectAndVerifyApk(filePath, options = {}) {
  const expectedPackage = options.expectedPackageName || EXPECTED_PACKAGE_NAME;
  const expectedCertSha256 = normalizeCertSha256(options.expectedCertSha256 || "");
  const requireCryptoSignature = options.requireCryptoSignature !== false;

  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size < 100) {
    throw new Error("Uploaded APK file is empty or invalid.");
  }

  const fileSha256 = await computeFileSha256(filePath);

  const fd = fs.openSync(filePath, "r");
  let manifest;
  let signers = null;
  let hasManifest = false;

  try {
    const eocd = findZipEocd(fd, stat.size);
    const entries = listZipEntries(fd, eocd);

    const manifestEntry = entries.find((e) => e.name === "AndroidManifest.xml");
    if (!manifestEntry) {
      throw new Error("Invalid APK: AndroidManifest.xml not found inside archive.");
    }
    hasManifest = true;

    const manifestBuf = readZipEntryBytes(fd, stat.size, manifestEntry, MAX_MANIFEST_BYTES);
    manifest = parseAndroidManifestBinary(manifestBuf);

    // Inspect APK Signature Scheme v2/v3 first, then v1 JAR signature fallback
    signers = parseApkSigningBlock(fd, eocd.cdOffset);
    if (!signers) {
      signers = extractV1CertFallback(fd, stat.size, entries);
    }
  } finally {
    fs.closeSync(fd);
  }

  if (!hasManifest || !manifest.packageName) {
    throw new Error("Could not read Android package name from AndroidManifest.xml.");
  }

  if (manifest.packageName !== expectedPackage) {
    throw new Error(
      `Wrong package name: found "${manifest.packageName}", expected "${expectedPackage}". Upload rejected.`
    );
  }

  if (!signers || !signers.length) {
    throw new Error("Unsigned APK rejected: no Android signing certificate (v2/v3 or v1) found.");
  }

  // Prefer highest verified scheme (v3/v3.1 > v2 > v1)
  const ordered = [...signers].sort((a, b) => {
    const score = (s) => (s.scheme === "v3.1" ? 4 : s.scheme === "v3" ? 3 : s.scheme === "v2" ? 2 : 1) + (s.signatureVerified ? 10 : 0);
    return score(b) - score(a);
  });
  const primary = ordered[0];

  if (requireCryptoSignature && (primary.scheme === "v2" || primary.scheme === "v3" || primary.scheme === "v3.1") && !primary.signatureVerified) {
    throw new Error(`APK signature verification failed: ${primary.verifyDetail}`);
  }

  if (expectedCertSha256 && primary.certSha256 !== expectedCertSha256) {
    throw new Error(
      `Signing certificate mismatch! Uploaded APK certificate (${formatCertSha256Colons(primary.certSha256).slice(0, 23)}...) ` +
        `does not match the pinned release certificate (${formatCertSha256Colons(expectedCertSha256).slice(0, 23)}...). ` +
        `Always sign updates with the same Shalom Tabernacle keystore.`
    );
  }

  return {
    fileSize: stat.size,
    sha256: fileSha256,
    packageName: manifest.packageName,
    versionCode: Number.isInteger(manifest.versionCode) ? manifest.versionCode : null,
    versionName: manifest.versionName || "",
    signingScheme: primary.scheme,
    signatureVerified: primary.signatureVerified,
    verifyDetail: primary.verifyDetail,
    certSha256: primary.certSha256,
    certSha256Formatted: formatCertSha256Colons(primary.certSha256),
    certSubject: primary.subject,
    certValidTo: primary.validTo
  };
}
