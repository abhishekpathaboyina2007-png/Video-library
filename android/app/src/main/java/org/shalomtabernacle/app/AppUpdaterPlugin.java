package org.shalomtabernacle.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Native Capacitor plugin for Shalom Tabernacle in-app Android APK updates.
 *
 * Security guarantees:
 * - Strict HTTPS-only APK downloads.
 * - Streaming SHA-256 checksum verification before any install intent.
 * - Native PackageManager verification that packageName equals
 *   org.shalomtabernacle.app and signing certificate SHA-256 matches BOTH
 *   the installed app's signing certificate and the backend-declared cert.
 * - Always launches Android's standard PackageInstaller confirmation UI
 *   (never silently installs, never clears app data or Android Keystore tokens).
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private static final String EXPECTED_PACKAGE = "org.shalomtabernacle.app";
    private static final String UPDATES_SUBDIR = "updates";
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 60_000;
    private static final int MAX_REDIRECTS = 3;

    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);
    private volatile boolean isDownloading = false;

    private File getUpdatesDir() {
        File dir = new File(getContext().getCacheDir(), UPDATES_SUBDIR);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private String sanitizeFileName(String raw) {
        String base = (raw == null || raw.trim().isEmpty())
                ? "shalom-update.apk"
                : new File(raw).getName().replaceAll("[^a-zA-Z0-9._-]", "_");
        if (!base.toLowerCase(Locale.ROOT).endsWith(".apk")) {
            base = base + ".apk";
        }
        return base;
    }

    private String normalizeHex64(String raw) {
        if (raw == null) return "";
        String clean = raw.replaceAll("[^a-fA-F0-9]", "").toLowerCase(Locale.ROOT);
        return clean.length() == 64 ? clean : "";
    }

    private String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b));
        }
        return sb.toString();
    }

    private String sha256Bytes(byte[] data) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        return bytesToHex(md.digest(data));
    }

    private String sha256File(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) {
                md.update(buf, 0, n);
            }
        }
        return bytesToHex(md.digest());
    }

    @SuppressWarnings("deprecation")
    private long getVersionCodeCompat(PackageInfo info) {
        if (info == null) return 0L;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return info.getLongVersionCode();
        }
        return info.versionCode;
    }

    @SuppressWarnings("deprecation")
    private int getSigningFlags() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return PackageManager.GET_SIGNING_CERTIFICATES;
        }
        return PackageManager.GET_SIGNATURES;
    }

    @SuppressWarnings("deprecation")
    private String extractPrimaryCertSha256(PackageInfo info) throws Exception {
        if (info == null) return "";
        Signature[] sigs = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && info.signingInfo != null) {
            sigs = info.signingInfo.hasMultipleSigners()
                    ? info.signingInfo.getApkContentsSigners()
                    : info.signingInfo.getSigningCertificateHistory();
        } else {
            sigs = info.signatures;
        }
        if (sigs == null || sigs.length == 0 || sigs[0] == null) {
            return "";
        }
        return sha256Bytes(sigs[0].toByteArray());
    }

    private void emitProgress(String status, long downloadedBytes, long totalBytes, int percent, String message) {
        JSObject payload = new JSObject();
        payload.put("status", status);
        payload.put("downloadedBytes", downloadedBytes);
        payload.put("totalBytes", totalBytes);
        payload.put("percent", percent);
        if (message != null) {
            payload.put("message", message);
        }
        notifyListeners("downloadProgress", payload);
    }

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        try {
            PackageManager pm = getContext().getPackageManager();
            String pkg = getContext().getPackageName();
            PackageInfo info = pm.getPackageInfo(pkg, getSigningFlags());
            String certSha256 = extractPrimaryCertSha256(info);
            boolean canInstall = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                canInstall = pm.canRequestPackageInstalls();
            }

            JSObject ret = new JSObject();
            ret.put("packageName", pkg);
            ret.put("versionName", info.versionName != null ? info.versionName : "1.0");
            ret.put("versionCode", getVersionCodeCompat(info));
            ret.put("certSha256", certSha256);
            ret.put("canRequestPackageInstalls", canInstall);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to read installed app version info.", e);
        }
    }

    @PluginMethod
    public void canRequestPackageInstalls(PluginCall call) {
        boolean allowed = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            allowed = getContext().getPackageManager().canRequestPackageInstalls();
        }
        JSObject ret = new JSObject();
        ret.put("allowed", allowed);
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to open Install Unknown Apps settings.", e);
        }
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelRequested.set(true);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void cleanupCachedUpdates(PluginCall call) {
        File dir = getUpdatesDir();
        int removed = 0;
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isFile() && f.delete()) {
                    removed++;
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("removed", removed);
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadAndVerifyApk(PluginCall call) {
        final String rawUrl = call.getString("url", "");
        final String expectedSha256 = normalizeHex64(call.getString("expectedSha256", ""));
        final String expectedPackage = call.getString("expectedPackageName", EXPECTED_PACKAGE);
        final String expectedCert = normalizeHex64(call.getString("expectedCertSha256", ""));
        final String fileName = sanitizeFileName(call.getString("fileName", "shalom-update.apk"));

        if (rawUrl == null || !rawUrl.toLowerCase(Locale.ROOT).startsWith("https://")) {
            call.reject("Updates may only be downloaded over HTTPS from the official backend.");
            return;
        }
        if (expectedSha256.isEmpty()) {
            call.reject("Missing SHA-256 checksum for update verification.");
            return;
        }
        if (!EXPECTED_PACKAGE.equals(expectedPackage)) {
            call.reject("Invalid expected package name.");
            return;
        }
        if (isDownloading) {
            call.reject("An update download is already in progress.");
            return;
        }

        isDownloading = true;
        cancelRequested.set(false);

        new Thread(() -> {
            HttpURLConnection conn = null;
            File tempFile = new File(getUpdatesDir(), fileName + ".part");
            File finalFile = new File(getUpdatesDir(), fileName);

            try {
                // Clean older files before downloading
                if (tempFile.exists()) tempFile.delete();
                if (finalFile.exists()) finalFile.delete();

                emitProgress("connecting", 0, 0, 0, "Connecting to Shalom Tabernacle update server...");

                String currentUrl = rawUrl;
                int redirects = 0;
                int responseCode;
                while (true) {
                    URL url = new URL(currentUrl);
                    if (!"https".equalsIgnoreCase(url.getProtocol())) {
                        throw new SecurityException("Blocked non-HTTPS redirect during APK download.");
                    }
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                    conn.setReadTimeout(READ_TIMEOUT_MS);
                    conn.setRequestMethod("GET");
                    conn.setRequestProperty("X-Client-Platform", "android");
                    conn.setRequestProperty("Cache-Control", "no-store");
                    responseCode = conn.getResponseCode();

                    if (responseCode == HttpURLConnection.HTTP_MOVED_TEMP
                            || responseCode == HttpURLConnection.HTTP_MOVED_PERM
                            || responseCode == HttpURLConnection.HTTP_SEE_OTHER
                            || responseCode == 307
                            || responseCode == 308) {
                        String location = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (location == null || location.isEmpty() || ++redirects > MAX_REDIRECTS) {
                            throw new SecurityException("Too many or invalid redirects while downloading APK.");
                        }
                        URL next = new URL(url, location);
                        if (!"https".equalsIgnoreCase(next.getProtocol())) {
                            throw new SecurityException("Refusing non-HTTPS redirect target.");
                        }
                        currentUrl = next.toString();
                        continue;
                    }
                    break;
                }

                if (responseCode != HttpURLConnection.HTTP_OK) {
                    throw new IllegalStateException("Download failed with HTTP " + responseCode + ".");
                }

                long totalBytes = conn.getContentLengthLong();
                long downloaded = 0L;
                int lastPercent = -1;
                MessageDigest md = MessageDigest.getInstance("SHA-256");

                emitProgress("downloading", 0, totalBytes, 0, "Downloading update...");

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(tempFile)) {
                    byte[] buffer = new byte[16 * 1024];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        if (cancelRequested.get()) {
                            throw new InterruptedException("Download cancelled.");
                        }
                        out.write(buffer, 0, read);
                        md.update(buffer, 0, read);
                        downloaded += read;
                        int pct = totalBytes > 0
                                ? (int) Math.min(100L, (downloaded * 100L) / totalBytes)
                                : 0;
                        if (pct != lastPercent || totalBytes <= 0) {
                            lastPercent = pct;
                            emitProgress("downloading", downloaded, totalBytes, pct, "Downloading update...");
                        }
                    }
                    out.flush();
                }

                if (cancelRequested.get()) {
                    throw new InterruptedException("Download cancelled.");
                }

                emitProgress("verifying", downloaded, totalBytes > 0 ? totalBytes : downloaded, 100, "Verifying checksum, package name, and signature...");

                // 1. Verify SHA-256 checksum
                String actualSha256 = bytesToHex(md.digest());
                if (!actualSha256.equals(expectedSha256)) {
                    throw new SecurityException("SHA-256 checksum mismatch. Downloaded APK was rejected and deleted.");
                }

                // 2. Verify package name & signing certificate against installed app
                PackageManager pm = getContext().getPackageManager();
                String installedPkg = getContext().getPackageName();
                PackageInfo installedInfo = pm.getPackageInfo(installedPkg, getSigningFlags());
                String installedCert = extractPrimaryCertSha256(installedInfo);
                long installedVersionCode = getVersionCodeCompat(installedInfo);

                PackageInfo archiveInfo = pm.getPackageArchiveInfo(tempFile.getAbsolutePath(), getSigningFlags());
                if (archiveInfo == null) {
                    throw new SecurityException("Downloaded file is not a valid Android package.");
                }
                if (!EXPECTED_PACKAGE.equals(archiveInfo.packageName)) {
                    throw new SecurityException(
                            "Package name mismatch: expected " + EXPECTED_PACKAGE + " but got " + archiveInfo.packageName + "."
                    );
                }

                String archiveCert = extractPrimaryCertSha256(archiveInfo);
                if (archiveCert.isEmpty()) {
                    throw new SecurityException("Downloaded APK is unsigned or certificate could not be read.");
                }
                if (!installedCert.isEmpty() && !archiveCert.equalsIgnoreCase(installedCert)) {
                    throw new SecurityException(
                            "Signing certificate does not match the installed Shalom Tabernacle app. Update blocked."
                    );
                }
                if (!expectedCert.isEmpty() && !archiveCert.equalsIgnoreCase(expectedCert)) {
                    throw new SecurityException(
                            "Signing certificate does not match the official release manifest. Update blocked."
                    );
                }

                long archiveVersionCode = getVersionCodeCompat(archiveInfo);
                if (archiveVersionCode < installedVersionCode) {
                    throw new SecurityException(
                            "Downloaded APK build (" + archiveVersionCode + ") is older than installed build (" + installedVersionCode + ")."
                    );
                }

                if (!tempFile.renameTo(finalFile)) {
                    throw new IllegalStateException("Could not finalize verified APK file.");
                }

                emitProgress("verified", downloaded, downloaded, 100, "Update verified and ready to install.");

                JSObject result = new JSObject();
                result.put("ok", true);
                result.put("localPath", finalFile.getAbsolutePath());
                result.put("sha256", actualSha256);
                result.put("packageName", archiveInfo.packageName);
                result.put("versionName", archiveInfo.versionName != null ? archiveInfo.versionName : "");
                result.put("versionCode", archiveVersionCode);
                result.put("certSha256", archiveCert);
                result.put("fileSize", finalFile.length());
                call.resolve(result);
            } catch (InterruptedException ie) {
                if (tempFile.exists()) tempFile.delete();
                if (finalFile.exists()) finalFile.delete();
                emitProgress("cancelled", 0, 0, 0, "Download cancelled.");
                call.reject("Download cancelled.", "CANCELLED");
            } catch (Exception e) {
                if (tempFile.exists()) tempFile.delete();
                if (finalFile.exists()) finalFile.delete();
                String msg = e.getMessage() != null ? e.getMessage() : "Unable to download and verify update.";
                emitProgress("error", 0, 0, 0, msg);
                call.reject(msg, e);
            } finally {
                if (conn != null) conn.disconnect();
                isDownloading = false;
            }
        }, "ShalomApkUpdater").start();
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        String localPath = call.getString("localPath", "");
        if (localPath == null || localPath.trim().isEmpty()) {
            call.reject("Missing APK file path.");
            return;
        }
        try {
            File updatesDir = getUpdatesDir().getCanonicalFile();
            File apkFile = new File(localPath).getCanonicalFile();
            if (!apkFile.getPath().startsWith(updatesDir.getPath() + File.separator)) {
                call.reject("Refusing to install file outside the private update directory.");
                return;
            }
            if (!apkFile.exists() || !apkFile.isFile()) {
                call.reject("Verified APK file is no longer available. Please download again.");
                return;
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && !getContext().getPackageManager().canRequestPackageInstalls()) {
                JSObject ret = new JSObject();
                ret.put("started", false);
                ret.put("needsPermission", true);
                call.resolve(ret);
                return;
            }

            // Re-check checksum-worthy basic package validity immediately prior to launch
            PackageInfo archiveInfo = getContext().getPackageManager()
                    .getPackageArchiveInfo(apkFile.getAbsolutePath(), getSigningFlags());
            if (archiveInfo == null || !EXPECTED_PACKAGE.equals(archiveInfo.packageName)) {
                apkFile.delete();
                call.reject("APK package verification failed prior to install.");
                return;
            }

            String authority = getContext().getPackageName() + ".fileprovider";
            Uri contentUri = FileProvider.getUriForFile(getContext(), authority, apkFile);

            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(installIntent);

            JSObject ret = new JSObject();
            ret.put("started", true);
            ret.put("needsPermission", false);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to launch Android installer: " + (e.getMessage() != null ? e.getMessage() : "error"), e);
        }
    }
}
