let adminToken = null;
let cachedAdminLibrary = {
  videos: [],
  sections: [],
  photos: [],
  members: [],
  memberStats: { total: 0, pending: 0, approved: 0, rejected: 0 }
};
let pendingAdminPhotoUpload = null;
let selectedSectionVideoIds = new Set();
const STANDALONE_ADMIN_SESSION_KEY = "shalomDeviceAuth";
const qrState = {
  qrToken: "",
  createdAt: null,
  active: false
};

const setupPanel = document.getElementById("setupPanel");
const loginPanel = document.getElementById("loginPanel");
const dashboard = document.getElementById("dashboard");
const statusText = document.getElementById("status");
const videoSection = document.getElementById("videoSection");
const photoSection = document.getElementById("photoSection");
const customSectionPanel = document.getElementById("customSectionPanel");
const qrPanel = document.getElementById("qrPanel");
const liveSection = document.getElementById("liveSection");
const tabVideosBtn = document.getElementById("tabVideosBtn");
const tabPhotosBtn = document.getElementById("tabPhotosBtn");
const tabSectionsBtn = document.getElementById("tabSectionsBtn");
const tabQrBtn = document.getElementById("tabQrBtn");
const tabLiveBtn = document.getElementById("tabLiveBtn");

function getUnifiedApiUrl() {
  const raw = typeof window.SHALOM_UNIFIED_API_URL === "string"
    ? window.SHALOM_UNIFIED_API_URL.trim()
    : "";
  return /^https:\/\/script\.google\.com\/macros\/s\//i.test(raw) ? raw : "";
}

function hasUnifiedApi() {
  return getUnifiedApiUrl().length > 0;
}

function readSavedAdminSession() {
  try {
    const raw = localStorage.getItem(STANDALONE_ADMIN_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const exp = Date.parse(String(parsed?.expiresAt || ""));
    if (!parsed?.token || !parsed?.user || parsed.user.role !== "admin" || !Number.isFinite(exp) || exp <= Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveAdminSession(token, expiresAt, user) {
  try {
    localStorage.setItem(
      STANDALONE_ADMIN_SESSION_KEY,
      JSON.stringify({ token, expiresAt, user, savedAt: new Date().toISOString() })
    );
  } catch {}
}

function clearAdminSession() {
  try {
    localStorage.removeItem(STANDALONE_ADMIN_SESSION_KEY);
  } catch {}
}

function isStaticAdminHost() {
  const host = String(window.location.hostname || "").toLowerCase();
  return (
    host.endsWith(".github.io") ||
    window.location.protocol === "file:" ||
    window.location.protocol === "capacitor:" ||
    (host === "localhost" && window.location.port === "")
  );
}

async function gasPost(action, payload = {}, options = {}) {
  const url = getUnifiedApiUrl();
  if (!url) {
    return { ok: false, data: { success: false, message: "Unified API URL is not configured." } };
  }
  const bodyObj = { ...payload, action };
  if (!options.omitToken && !bodyObj.token && adminToken) {
    bodyObj.token = adminToken;
  }
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 18000;
  const fetchWithTimeout = async (target, init) => {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      return await fetch(target, { ...init, signal: controller ? controller.signal : undefined });
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  try {
    let res;
    let text = "";
    if (!isStaticAdminHost()) {
      try {
        res = await fetchWithTimeout(resolveAdminApiUrl("/api/gas-proxy"), {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Requested-With": "ShalomTabernacle" },
          body: JSON.stringify(bodyObj),
          credentials: "same-origin"
        });
        text = await res.text();
        let shouldFallback = res.status === 404 || res.status === 405;
        if (!shouldFallback && res.status === 400) {
          try {
            const parsedProxyErr = JSON.parse(text);
            shouldFallback = String(parsedProxyErr?.code || "").trim() === "INVALID_ACTION";
          } catch {
            shouldFallback = /Unsupported API action/i.test(text);
          }
        }
        if (shouldFallback) {
          res = await fetchWithTimeout(url, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify(bodyObj),
            mode: "cors",
            credentials: "omit",
            redirect: "follow"
          });
          text = await res.text();
        }
      } catch (proxyErr) {
        if (proxyErr && proxyErr.name === "AbortError") throw proxyErr;
        res = await fetchWithTimeout(url, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(bodyObj),
          mode: "cors",
          credentials: "omit",
          redirect: "follow"
        });
        text = await res.text();
      }
    } else {
      res = await fetchWithTimeout(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(bodyObj),
        mode: "cors",
        credentials: "omit",
        redirect: "follow"
      });
      text = await res.text();
    }
    let data = {};
    try { data = JSON.parse(text); } catch {}
    if (data && data.success === false && String(data.code || "") === "UNKNOWN_ACTION") {
      data = {
        ...data,
        code: "BACKEND_UPDATE_REQUIRED",
        message: "Your Google Apps Script Web App needs the latest Code.gs. Open script.google.com, paste google-apps-script/Code.gs, and deploy a New version."
      };
    }
    if (
      !options.skipAutoLogout &&
      bodyObj.token &&
      data &&
      data.success === false &&
      ["UNAUTHORIZED", "SESSION_EXPIRED", "ACCOUNT_INACTIVE", "DEVICE_REVOKED"].includes(String(data.code || ""))
    ) {
      adminToken = null;
      clearAdminSession();
      setPanel("login");
      statusText.textContent = data.message || "Session expired. Please sign in again.";
    }
    return { ok: res.ok && Boolean(data && data.success), data };
  } catch (err) {
    const timedOut = err && err.name === "AbortError";
    return {
      ok: false,
      data: {
        success: false,
        code: timedOut ? "TIMEOUT" : "NETWORK_ERROR",
        message: timedOut
          ? "The church server took too long to respond. Please try again."
          : "Could not reach Google Apps Script API."
      }
    };
  }
}

function extractYouTubeVideoIdLocal(url) {
  const s = String(url || "").trim();
  const match = s.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|live\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
  return match ? match[1] : (/^[A-Za-z0-9_-]{11}$/.test(s) ? s : "");
}

function setPanel(mode) {
  setupPanel.classList.toggle("hidden", mode !== "setup");
  loginPanel.classList.toggle("hidden", mode !== "login");
  dashboard.classList.toggle("hidden", mode !== "dashboard");
}

function showAdminTab(tab) {
  const activeTab =
    tab === "qr" ? "qr" :
    tab === "photos" ? "photos" :
    tab === "sections" ? "sections" :
    tab === "live" ? "live" : "videos";
  if (videoSection) videoSection.classList.toggle("hidden", activeTab !== "videos");
  if (photoSection) photoSection.classList.toggle("hidden", activeTab !== "photos");
  if (customSectionPanel) customSectionPanel.classList.toggle("hidden", activeTab !== "sections");
  if (qrPanel) qrPanel.classList.toggle("hidden", activeTab !== "qr");
  if (liveSection) liveSection.classList.toggle("hidden", activeTab !== "live");
  if (tabVideosBtn) tabVideosBtn.classList.toggle("secondary", activeTab !== "videos");
  if (tabPhotosBtn) tabPhotosBtn.classList.toggle("secondary", activeTab !== "photos");
  if (tabSectionsBtn) tabSectionsBtn.classList.toggle("secondary", activeTab !== "sections");
  if (tabQrBtn) tabQrBtn.classList.toggle("secondary", activeTab !== "qr");
  if (tabLiveBtn) tabLiveBtn.classList.toggle("secondary", activeTab !== "live");
  if (activeTab === "live") {
    loadLiveSettings();
  } else if (activeTab === "photos") {
    renderPhotosList();
  } else if (activeTab === "sections") {
    populateSectionCategorySelect();
    renderSecVideoPicker();
    renderSectionsList();
  } else if (activeTab === "qr") {
    loadQrAndDevices();
  }
}

function resolveAdminApiUrl(path) {
  const base = typeof window.SHALOM_API_BASE === "string" ? window.SHALOM_API_BASE.trim().replace(/\/+$/, "") : "";
  const cleanRel = String(path || "").replace(/^\.\//, "");
  const normalized = cleanRel.startsWith("/") ? cleanRel : `/${cleanRel}`;
  return base ? `${base}${normalized}` : `.${normalized}`;
}

async function apiRequest(path, options = {}) {
  const url = resolveAdminApiUrl(path);
  let crossOrigin = false;
  try {
    crossOrigin = new URL(url, window.location.href).origin !== window.location.origin;
  } catch {}
  const headers = {
    "Content-Type": "application/json",
    "X-Requested-With": "ShalomTabernacle",
    ...(options.headers || {})
  };
  if (adminToken) {
    headers.Authorization = `Bearer ${adminToken}`;
  }
  const res = await fetch(url, {
    ...options,
    credentials: crossOrigin ? "include" : "same-origin",
    headers,
    cache: "no-store"
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && adminToken) {
    adminToken = null;
    setPanel("login");
  }
  return { ok: res.ok, data };
}

function createActionRow(item, type) {
  const row = document.createElement("div");
  row.className = "item-row";

  const meta = document.createElement("div");
  meta.className = "item-meta";

  const titleEl = document.createElement("div");
  titleEl.className = "item-title";
  titleEl.textContent = item.Title || "Untitled";

  const subEl = document.createElement("div");
  subEl.className = "item-sub";
  const parts = [
    item.Visible === false ? "Hidden" : "Visible",
    item.Featured ? "Featured" : "",
    item.Category || "",
    item.Preacher || ""
  ].filter(Boolean);
  subEl.textContent = parts.join(" · ");

  meta.appendChild(titleEl);
  meta.appendChild(subEl);

  const actions = document.createElement("div");
  actions.className = "item-actions";

  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "secondary";
  editBtn.textContent = "Edit";
  editBtn.addEventListener("click", () => {
    startVideoEdit(item);
  });

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "secondary";
  toggleBtn.textContent = item.Visible === false ? "Show" : "Hide";
  toggleBtn.addEventListener("click", async () => {
    if (hasUnifiedApi()) {
      const { ok, data } = await gasPost("upsertVideo", {
        id: item.ID,
        item: { ...item, Visible: item.Visible === false }
      });
      statusText.textContent = ok ? "Updated visibility & synced." : (data.message || "Update failed.");
      if (ok) await loadAdminItems();
      return;
    }
    const endpoint = `./api/admin/videos/${encodeURIComponent(item.ID)}`;
    const { ok, data } = await apiRequest(endpoint, {
      method: "PUT",
      body: JSON.stringify({ Visible: item.Visible === false })
    });
    statusText.textContent = ok ? "Updated visibility." : (data.message || "Update failed.");
    if (ok) await loadAdminItems();
  });

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "danger";
  deleteBtn.textContent = "Delete";
  deleteBtn.addEventListener("click", async () => {
    if (deleteBtn.dataset.armed !== "1") {
      deleteBtn.dataset.armed = "1";
      deleteBtn.textContent = "Confirm Delete";
      return;
    }
    if (hasUnifiedApi()) {
      const { ok, data } = await gasPost("deleteVideo", { id: item.ID });
      statusText.textContent = ok ? "Deleted & synced." : (data.message || "Delete failed.");
      if (ok) await loadAdminItems();
      return;
    }
    const endpoint = `./api/admin/videos/${encodeURIComponent(item.ID)}`;
    const { ok, data } = await apiRequest(endpoint, { method: "DELETE" });
    statusText.textContent = ok ? "Deleted successfully." : (data.message || "Delete failed.");
    if (ok) await loadAdminItems();
  });

  actions.appendChild(editBtn);
  actions.appendChild(toggleBtn);
  actions.appendChild(deleteBtn);

  row.appendChild(meta);
  row.appendChild(actions);
  return row;
}

function renderLists() {
  const videoList = document.getElementById("videoList");
  videoList.innerHTML = "";

  cachedAdminLibrary.videos.forEach(video => {
    videoList.appendChild(createActionRow(video, "video"));
  });
}

function formatBytesAdmin(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

async function compressImageForAdmin(file, maxDim = 1600) {
  if (!file || !String(file.type || "").startsWith("image/")) {
    throw new Error("Please select an image file (JPG, PNG, or WebP).");
  }
  let bitmap = null;
  let fallbackImg = null;
  let objUrl = "";
  try {
    if (typeof window.createImageBitmap === "function") bitmap = await window.createImageBitmap(file);
  } catch {
    bitmap = null;
  }
  let w = bitmap ? bitmap.width : 0;
  let h = bitmap ? bitmap.height : 0;
  if (!bitmap) {
    objUrl = URL.createObjectURL(file);
    fallbackImg = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not load selected image."));
      img.src = objUrl;
    });
    w = fallbackImg.naturalWidth || fallbackImg.width || 1;
    h = fallbackImg.naturalHeight || fallbackImg.height || 1;
  }
  const scale = Math.min(1, maxDim / Math.max(w, h, 1));
  const outW = Math.max(1, Math.round(w * scale));
  const outH = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable.");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap || fallbackImg, 0, 0, outW, outH);
  if (bitmap && typeof bitmap.close === "function") bitmap.close();
  if (objUrl) URL.revokeObjectURL(objUrl);

  const encodeTarget = (canvasEl, maxChars = 480000) => {
    let mime = "image/webp";
    let url = "";
    try {
      url = canvasEl.toDataURL("image/webp", 0.8);
    } catch {}
    if (!url || !url.startsWith("data:image/webp")) {
      mime = "image/jpeg";
      url = canvasEl.toDataURL("image/jpeg", 0.8);
    }
    const qualities = [0.78, 0.68, 0.56, 0.46];
    let qIdx = 0;
    while (url.length > maxChars && qIdx < qualities.length) {
      url = canvasEl.toDataURL(mime, qualities[qIdx++]);
    }
    return { mimeType: mime, dataUrl: url };
  };

  let { mimeType, dataUrl } = encodeTarget(canvas, 480000);
  if (dataUrl.length > 520000 && Math.max(outW, outH) > 960) {
    const scale2 = 960 / Math.max(outW, outH);
    const c2 = document.createElement("canvas");
    c2.width = Math.max(1, Math.round(outW * scale2));
    c2.height = Math.max(1, Math.round(outH * scale2));
    const ctx2 = c2.getContext("2d");
    if (ctx2) {
      ctx2.imageSmoothingEnabled = true;
      ctx2.imageSmoothingQuality = "high";
      ctx2.drawImage(canvas, 0, 0, c2.width, c2.height);
      const retry = encodeTarget(c2, 480000);
      mimeType = retry.mimeType;
      dataUrl = retry.dataUrl;
    }
  }
  const base64Data = dataUrl.split(",")[1] || "";
  return {
    mimeType,
    base64Data,
    dataUrl,
    width: outW,
    height: outH,
    originalBytes: file.size || base64Data.length,
    compressedBytes: Math.round((base64Data.length * 3) / 4),
    formatLabel: mimeType === "image/webp" ? "WebP" : "JPEG"
  };
}

function safeAdminImageURL(value, driveFileId = "") {
  const raw = String(value || "").trim();
  if (raw && /^data:image\/(webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=\s]+$/i.test(raw)) {
    return raw.replace(/\s+/g, "");
  }
  if (raw) {
    try {
      const url = new URL(raw);
      if (url.protocol === "https:") {
        if (url.hostname.toLowerCase() === "drive.google.com" && url.pathname !== "/thumbnail") {
          const fileMatch = url.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/);
          const idParam = url.searchParams.get("id");
          const fid = (fileMatch && fileMatch[1]) || (idParam && /^[A-Za-z0-9_-]{10,}$/.test(idParam) ? idParam : "");
          if (fid) return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fid)}&sz=w1600`;
        }
        return url.href;
      }
    } catch {}
  }
  const fid = String(driveFileId || "").trim();
  if (/^[A-Za-z0-9_-]{10,}$/.test(fid)) {
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fid)}&sz=w1600`;
  }
  return "";
}

function startPhotoEdit(photo) {
  pendingAdminPhotoUpload = null;
  document.getElementById("photoEditId").value = photo.ID || "";
  document.getElementById("photoTitle").value = photo.Title || "";
  document.getElementById("photoCategory").value = photo.Category || "Church Life";
  document.getElementById("photoOrder").value = photo.Order !== undefined && photo.Order !== "" ? String(photo.Order) : "";
  document.getElementById("photoUrl").value = photo.Full_URL || photo.Thumbnail_URL || "";
  document.getElementById("photoDescription").value = photo.Description || "";
  document.getElementById("photoVisible").checked = photo.Visible !== false;
  document.getElementById("photoFeatured").checked = Boolean(photo.Featured);
  document.getElementById("photoFileInput").value = "";
  document.getElementById("photoFormHeading").textContent = "Edit Church Photo";
  document.getElementById("photoCancelBtn").classList.remove("hidden");
  const wrap = document.getElementById("photoThumbPreview");
  const img = document.getElementById("photoThumbPreviewImg");
  const txt = document.getElementById("photoThumbPreviewText");
  const previewSrc = safeAdminImageURL(photo.Thumbnail_URL || photo.Full_URL, photo.Drive_File_ID);
  if (wrap && img && txt && previewSrc) {
    img.referrerPolicy = "no-referrer";
    img.src = previewSrc;
    txt.textContent = "Current photo loaded. Pick a new file to replace.";
    wrap.style.display = "flex";
  } else if (wrap) {
    wrap.style.display = "none";
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function resetPhotoForm() {
  pendingAdminPhotoUpload = null;
  document.getElementById("photoForm")?.reset();
  document.getElementById("photoEditId").value = "";
  document.getElementById("photoCategory").value = "Church Life";
  document.getElementById("photoVisible").checked = true;
  document.getElementById("photoFeatured").checked = true;
  document.getElementById("photoFormHeading").textContent = "Upload Church Photo";
  document.getElementById("photoCancelBtn")?.classList.add("hidden");
  const wrap = document.getElementById("photoThumbPreview");
  if (wrap) wrap.style.display = "none";
}

function renderPhotosList() {
  const listEl = document.getElementById("photosList");
  if (!listEl) return;
  listEl.innerHTML = "";
  const photos = Array.isArray(cachedAdminLibrary.photos) ? cachedAdminLibrary.photos : [];
  if (!photos.length) {
    const empty = document.createElement("p");
    empty.className = "item-sub";
    empty.textContent = "No church photos uploaded yet. Choose a photo above to upload to Google Drive.";
    listEl.appendChild(empty);
    return;
  }

  photos.forEach((ph) => {
    const row = document.createElement("div");
    row.className = "item-row";

    const thumb = document.createElement("img");
    thumb.style.cssText = "width:64px;height:48px;object-fit:cover;border-radius:6px;flex:0 0 auto;background:#0B1218;";
    thumb.loading = "lazy";
    thumb.referrerPolicy = "no-referrer";
    thumb.alt = "";
    const src = safeAdminImageURL(ph.Thumbnail_URL || ph.Full_URL, ph.Drive_File_ID);
    thumb.src = src || "./logo.png";

    const meta = document.createElement("div");
    meta.className = "item-meta";

    const titleEl = document.createElement("div");
    titleEl.className = "item-title";
    titleEl.textContent = ph.Title || "Church Photo";

    const subEl = document.createElement("div");
    subEl.className = "item-sub";
    subEl.textContent = [
      ph.Visible === false ? "Hidden" : "Visible",
      ph.Featured ? "Home Showcase" : "",
      ph.Category || "",
      ph.Order !== undefined && ph.Order !== "" ? `Order #${ph.Order}` : "",
      ph.Date_Added || ""
    ].filter(Boolean).join(" · ");

    meta.appendChild(titleEl);
    meta.appendChild(subEl);

    const actions = document.createElement("div");
    actions.className = "item-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "secondary";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => startPhotoEdit(ph));

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "secondary";
    toggleBtn.textContent = ph.Visible === false ? "Show" : "Hide";
    toggleBtn.addEventListener("click", async () => {
      if (!hasUnifiedApi()) return;
      const { ok, data } = await gasPost("upsertPhoto", {
        id: ph.ID,
        item: { ...ph, Visible: ph.Visible === false }
      });
      statusText.textContent = ok ? "Updated photo visibility & synced." : (data.message || "Update failed.");
      if (ok) await loadAdminItems();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "danger";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", async () => {
      if (delBtn.dataset.armed !== "1") {
        delBtn.dataset.armed = "1";
        delBtn.textContent = "Confirm Delete";
        return;
      }
      if (!hasUnifiedApi()) return;
      const { ok, data } = await gasPost("deletePhoto", { id: ph.ID });
      statusText.textContent = ok ? "Photo deleted & synced." : (data.message || "Delete failed.");
      if (ok) await loadAdminItems();
    });

    actions.appendChild(editBtn);
    actions.appendChild(toggleBtn);
    actions.appendChild(delBtn);
    row.appendChild(thumb);
    row.appendChild(meta);
    row.appendChild(actions);
    listEl.appendChild(row);
  });
}

function getSelectedVideoCountText() {
  const count = selectedSectionVideoIds.size;
  return `(${count} selected)`;
}

function updateSelectedCountDisplay() {
  const el = document.getElementById("secSelectedCount");
  if (el) el.textContent = getSelectedVideoCountText();
}

function populateSectionCategorySelect(preserveVal = null) {
  const sel = document.getElementById("secCategoryFilter");
  if (!sel) return;
  const current = preserveVal !== null ? preserveVal : sel.value;
  const cats = Array.from(new Set(
    cachedAdminLibrary.videos
      .map((v) => String(v.Category || "").trim())
      .filter(Boolean)
  )).sort((a, b) => a.localeCompare(b));
  sel.innerHTML = "";
  const noneOpt = document.createElement("option");
  noneOpt.value = "";
  noneOpt.textContent = "None (only manually selected videos)";
  sel.appendChild(noneOpt);
  cats.forEach((cat) => {
    const opt = document.createElement("option");
    opt.value = cat;
    opt.textContent = cat;
    sel.appendChild(opt);
  });
  if (current && !cats.includes(current)) {
    const extraOpt = document.createElement("option");
    extraOpt.value = current;
    extraOpt.textContent = current;
    sel.appendChild(extraOpt);
  }
  sel.value = current || "";
}

function renderSecVideoPicker() {
  const pickerEl = document.getElementById("secVideoPicker");
  if (!pickerEl) return;
  const q = String(document.getElementById("secVideoSearch")?.value || "").trim().toLowerCase();
  const list = cachedAdminLibrary.videos.filter((v) => {
    if (!q) return true;
    const hay = `${v.Title || ""} ${v.Category || ""} ${v.Preacher || ""}`.toLowerCase();
    return hay.includes(q);
  });

  pickerEl.innerHTML = "";
  if (!list.length) {
    const empty = document.createElement("div");
    empty.className = "item-sub";
    empty.style.padding = "10px";
    empty.textContent = cachedAdminLibrary.videos.length
      ? "No videos match your search."
      : "No videos available yet. Add videos first.";
    pickerEl.appendChild(empty);
    updateSelectedCountDisplay();
    return;
  }

  list.forEach((video) => {
    const vidKey = String(video.ID || video.YouTube_ID || "").trim();
    if (!vidKey) return;
    const label = document.createElement("label");
    label.className = "picker-item";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = selectedSectionVideoIds.has(vidKey) || (video.YouTube_ID && selectedSectionVideoIds.has(String(video.YouTube_ID)));
    cb.addEventListener("change", () => {
      if (cb.checked) {
        selectedSectionVideoIds.add(vidKey);
      } else {
        selectedSectionVideoIds.delete(vidKey);
        if (video.YouTube_ID) selectedSectionVideoIds.delete(String(video.YouTube_ID));
      }
      updateSelectedCountDisplay();
    });

    const thumb = document.createElement("img");
    thumb.className = "picker-thumb";
    thumb.loading = "lazy";
    thumb.alt = "";
    thumb.src = video.Thumbnail || (video.YouTube_ID ? `https://i.ytimg.com/vi/${encodeURIComponent(video.YouTube_ID)}/mqdefault.jpg` : "");

    const meta = document.createElement("div");
    meta.className = "picker-meta";

    const title = document.createElement("div");
    title.className = "picker-title";
    title.textContent = video.Title || "Untitled";

    const sub = document.createElement("div");
    sub.className = "picker-sub";
    sub.textContent = [video.Category || "Message", video.Preacher || "", video.Visible === false ? "Hidden" : ""].filter(Boolean).join(" · ");

    meta.appendChild(title);
    meta.appendChild(sub);
    label.appendChild(cb);
    label.appendChild(thumb);
    label.appendChild(meta);
    pickerEl.appendChild(label);
  });
  updateSelectedCountDisplay();
}

function resolveAdminSectionMatchCount(sec) {
  const idSet = new Set((Array.isArray(sec.Video_IDs) ? sec.Video_IDs : []).map((id) => String(id).trim()).filter(Boolean));
  const catFilter = String(sec.Category_Filter || "").trim().toLowerCase();
  return cachedAdminLibrary.videos.filter((v) => {
    if (v.Visible === false) return false;
    const vid = String(v.ID || "").trim();
    const ytId = String(v.YouTube_ID || "").trim();
    if ((vid && idSet.has(vid)) || (ytId && idSet.has(ytId))) return true;
    if (catFilter && String(v.Category || "").trim().toLowerCase() === catFilter) return true;
    return false;
  }).length;
}

function startSectionEdit(sec) {
  document.getElementById("secEditId").value = sec.ID || "";
  document.getElementById("secTitle").value = sec.Title || "";
  document.getElementById("secSubtitle").value = sec.Subtitle || "";
  document.getElementById("secLayout").value = sec.Layout === "grid" ? "grid" : "row";
  document.getElementById("secOrder").value = String(Number.isFinite(Number(sec.Order)) ? Number(sec.Order) : 1);
  document.getElementById("secDescription").value = sec.Description || "";
  document.getElementById("secVisible").checked = sec.Visible !== false;
  selectedSectionVideoIds = new Set(Array.isArray(sec.Video_IDs) ? sec.Video_IDs.map((x) => String(x).trim()).filter(Boolean) : []);
  populateSectionCategorySelect(sec.Category_Filter || "");
  renderSecVideoPicker();
  document.getElementById("sectionFormHeading").textContent = "Edit Custom Section";
  document.getElementById("secCancelBtn").classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function resetSectionForm() {
  document.getElementById("customSectionForm")?.reset();
  document.getElementById("secEditId").value = "";
  document.getElementById("secLayout").value = "row";
  document.getElementById("secOrder").value = String((cachedAdminLibrary.sections?.length || 0) + 1);
  document.getElementById("secVisible").checked = true;
  selectedSectionVideoIds = new Set();
  populateSectionCategorySelect("");
  renderSecVideoPicker();
  document.getElementById("sectionFormHeading").textContent = "Add New Custom Section";
  document.getElementById("secCancelBtn").classList.add("hidden");
}

function renderSectionsList() {
  const listEl = document.getElementById("sectionsList");
  if (!listEl) return;
  listEl.innerHTML = "";
  const sections = [...(cachedAdminLibrary.sections || [])].sort((a, b) => (Number(a.Order) || 999) - (Number(b.Order) || 999));
  if (!sections.length) {
    const empty = document.createElement("p");
    empty.className = "item-sub";
    empty.textContent = "No custom sections created yet. Use the form above to add one to the Home screen.";
    listEl.appendChild(empty);
    return;
  }

  sections.forEach((sec, idx) => {
    const row = document.createElement("div");
    row.className = "item-row";

    const meta = document.createElement("div");
    meta.className = "item-meta";

    const titleEl = document.createElement("div");
    titleEl.className = "item-title";
    titleEl.textContent = sec.Title || "Untitled Section";

    const subEl = document.createElement("div");
    subEl.className = "item-sub";
    const matchCount = resolveAdminSectionMatchCount(sec);
    const parts = [
      sec.Visible === false ? "Hidden" : "Visible on Home",
      sec.Layout === "grid" ? "Grid" : "Row",
      `Order #${sec.Order ?? idx + 1}`,
      `${matchCount} video${matchCount === 1 ? "" : "s"}`,
      sec.Category_Filter ? `Category: ${sec.Category_Filter}` : ""
    ].filter(Boolean);
    subEl.textContent = parts.join(" · ");

    meta.appendChild(titleEl);
    meta.appendChild(subEl);

    const actions = document.createElement("div");
    actions.className = "item-actions";

    const triggerSectionMove = (direction) => {
      const sorted = [...(cachedAdminLibrary.sections || [])]
        .sort((a, b) => (Number(a.Order) || 999) - (Number(b.Order) || 999));
      const curIdx = sorted.findIndex((s) => s.ID === sec.ID);
      const swapIdx = direction === "up" ? curIdx - 1 : curIdx + 1;
      if (curIdx === -1 || swapIdx < 0 || swapIdx >= sorted.length) return;

      if (!window.__adminSecBaseline) {
        window.__adminSecBaseline = new Map(
          sorted.map((s, i) => [s.ID, Number(s.Order) || (i + 1)])
        );
        window.__adminSecBackup = sorted.map((s) => ({ ...s }));
      }

      [sorted[curIdx], sorted[swapIdx]] = [sorted[swapIdx], sorted[curIdx]];
      sorted.forEach((s, i) => { s.Order = i + 1; });
      cachedAdminLibrary.sections = sorted;
      renderSectionsList();
      statusText.textContent = "Saving order...";

      if (window.__adminSecReorderTimer) clearTimeout(window.__adminSecReorderTimer);

      if (hasUnifiedApi()) {
        window.__adminSecReorderTimer = setTimeout(async () => {
          const baseline = window.__adminSecBaseline || new Map();
          const backup = window.__adminSecBackup || null;
          const current = [...(cachedAdminLibrary.sections || [])]
            .sort((a, b) => (Number(a.Order) || 999) - (Number(b.Order) || 999));
          const changed = current.filter((s, i) => (baseline.get(s.ID) ?? -1) !== (i + 1));
          window.__adminSecBaseline = null;
          window.__adminSecBackup = null;
          if (!changed.length) {
            statusText.textContent = "Section order updated.";
            return;
          }
          const results = await Promise.all(
            changed.map((s) =>
              gasPost("upsertSection", {
                id: s.ID,
                item: { ...s, Video_IDs: JSON.stringify(Array.isArray(s.Video_IDs) ? s.Video_IDs : []), Order: Number(s.Order) || 1 }
              })
            )
          );
          const failed = results.find((r) => !r.ok);
          if (failed) {
            if (backup && !window.__adminSecBaseline) {
              cachedAdminLibrary.sections = backup;
              renderSectionsList();
            }
            statusText.textContent = failed.data?.message || "Reorder failed.";
            return;
          }
          statusText.textContent = "Section order saved.";
        }, 400);
        return;
      }

      window.__adminSecReorderTimer = setTimeout(async () => {
        const backup = window.__adminSecBackup || null;
        const orderIds = [...(cachedAdminLibrary.sections || [])]
          .sort((a, b) => (Number(a.Order) || 999) - (Number(b.Order) || 999))
          .map((s) => s.ID);
        window.__adminSecBaseline = null;
        window.__adminSecBackup = null;
        const { ok, data } = await apiRequest("./api/admin/sections/reorder", {
          method: "POST",
          body: JSON.stringify({ orderIds })
        });
        if (!ok && backup) {
          cachedAdminLibrary.sections = backup;
          renderSectionsList();
        }
        statusText.textContent = ok ? "Section order updated." : (data.message || "Reorder failed.");
      }, 300);
    };

    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.className = "secondary";
    upBtn.textContent = "↑";
    upBtn.disabled = idx === 0;
    upBtn.title = "Move section up";
    upBtn.addEventListener("click", () => triggerSectionMove("up"));

    const downBtn = document.createElement("button");
    downBtn.type = "button";
    downBtn.className = "secondary";
    downBtn.textContent = "↓";
    downBtn.disabled = idx === sections.length - 1;
    downBtn.title = "Move section down";
    downBtn.addEventListener("click", () => triggerSectionMove("down"));

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "secondary";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => startSectionEdit(sec));

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "secondary";
    toggleBtn.textContent = sec.Visible === false ? "Show" : "Hide";
    toggleBtn.addEventListener("click", async () => {
      if (hasUnifiedApi()) {
        const { ok, data } = await gasPost("upsertSection", {
          id: sec.ID,
          item: { ...sec, Video_IDs: JSON.stringify(Array.isArray(sec.Video_IDs) ? sec.Video_IDs : []), Visible: sec.Visible === false }
        });
        statusText.textContent = ok ? "Updated section visibility & synced." : (data.message || "Update failed.");
        if (ok) await loadAdminItems();
        return;
      }
      const { ok, data } = await apiRequest(`./api/admin/sections/${encodeURIComponent(sec.ID)}`, {
        method: "PUT",
        body: JSON.stringify({ Visible: sec.Visible === false })
      });
      statusText.textContent = ok ? "Updated section visibility." : (data.message || "Update failed.");
      if (ok) await loadAdminItems();
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "danger";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", async () => {
      if (deleteBtn.dataset.armed !== "1") {
        deleteBtn.dataset.armed = "1";
        deleteBtn.textContent = "Confirm Delete";
        return;
      }
      if (hasUnifiedApi()) {
        const { ok, data } = await gasPost("deleteSection", { id: sec.ID });
        statusText.textContent = ok ? "Custom section deleted & synced." : (data.message || "Delete failed.");
        if (ok) {
          if (document.getElementById("secEditId").value === sec.ID) resetSectionForm();
          await loadAdminItems();
        }
        return;
      }
      const { ok, data } = await apiRequest(`./api/admin/sections/${encodeURIComponent(sec.ID)}`, { method: "DELETE" });
      statusText.textContent = ok ? "Custom section deleted." : (data.message || "Delete failed.");
      if (ok) {
        if (document.getElementById("secEditId").value === sec.ID) resetSectionForm();
        await loadAdminItems();
      }
    });

    actions.appendChild(upBtn);
    actions.appendChild(downBtn);
    actions.appendChild(editBtn);
    actions.appendChild(toggleBtn);
    actions.appendChild(deleteBtn);

    row.appendChild(meta);
    row.appendChild(actions);
    listEl.appendChild(row);
  });
}

function clearQrState() {
  qrState.qrToken = "";
  qrState.createdAt = null;
  qrState.active = false;
  document.getElementById("downloadQrBtn")?.classList.add("hidden");
}

function renderLocalQr(container, text) {
  if (!container) return false;
  if (typeof window.qrcode !== "function" || !text) {
    container.textContent = "QR generator unavailable. Reload the page.";
    return false;
  }
  try {
    const qr = window.qrcode(0, "M");
    qr.addData(String(text));
    qr.make();
    container.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    return true;
  } catch {
    container.textContent = "Could not render QR image.";
    return false;
  }
}

function updateQrCountdown() {
  const badge = document.getElementById("qrCountdown");
  const dlBtn = document.getElementById("downloadQrBtn");
  if (!badge) return;
  if (!qrState.active) {
    badge.textContent = "No Shared QR Configured";
    badge.classList.add("is-expired");
    dlBtn?.classList.add("hidden");
    return;
  }
  badge.textContent = qrState.createdAt
    ? `Active Shared QR · Set ${new Date(qrState.createdAt).toLocaleString()}`
    : "Shared Church QR Active (Permanent for all members)";
  badge.classList.remove("is-expired");
  dlBtn?.classList.toggle("hidden", !qrState.qrToken);
}

function computeMemberStatsLocal(members) {
  const list = Array.isArray(members) ? members : [];
  let pending = 0;
  let approved = 0;
  let rejected = 0;
  list.forEach((m) => {
    const st = String(m.Approval_Status || "PENDING").toUpperCase();
    if (st === "APPROVED") approved++;
    else if (st === "REJECTED") rejected++;
    else pending++;
  });
  return { total: list.length, pending, approved, rejected };
}

let memberDirPage = 1;
let pendingPage = 1;
const MEMBER_PAGE_SIZE = 10;
let confirmDeleteMemberId = "";
let confirmDeleteMemberTimer = null;

function resetConfirmDeleteMember() {
  confirmDeleteMemberId = "";
  if (confirmDeleteMemberTimer) {
    clearTimeout(confirmDeleteMemberTimer);
    confirmDeleteMemberTimer = null;
  }
}

function formatAdminDateShort(val) {
  if (!val) return "";
  try {
    return new Date(val).toLocaleString();
  } catch {
    return String(val);
  }
}

function buildMemberTableRowElement(m) {
  const id = String(m.Member_ID || "");
  const fullName = String(m.Full_Name || "Member").trim();
  const st = String(m.Approval_Status || "PENDING").toUpperCase();
  const method = String(m.Registration_Method || "Request Access");
  const isQr = method.toUpperCase() === "QR";

  const tr = document.createElement("tr");
  if (st === "REJECTED") tr.className = "is-rejected";

  // Member cell
  const tdMember = document.createElement("td");
  const nameDiv = document.createElement("div");
  nameDiv.className = "member-name-cell";
  nameDiv.textContent = fullName;
  const idDiv = document.createElement("div");
  idDiv.className = "member-id-cell";
  idDiv.textContent = id;
  tdMember.appendChild(nameDiv);
  tdMember.appendChild(idDiv);

  // Method cell
  const tdMethod = document.createElement("td");
  const methodPill = document.createElement("span");
  methodPill.className = `method-pill${isQr ? " is-qr" : ""}`;
  methodPill.textContent = method;
  tdMethod.appendChild(methodPill);

  // Status cell
  const tdStatus = document.createElement("td");
  const pill = document.createElement("span");
  pill.className = `status-pill ${st === "APPROVED" ? "approved" : st === "REJECTED" ? "rejected" : "pending"}`;
  pill.style.marginRight = "0";
  pill.textContent = st;
  tdStatus.appendChild(pill);

  // Date / Last Login cell
  const tdDates = document.createElement("td");
  tdDates.className = "member-dates-cell";
  const dateLines = [];
  if (m.Registration_Date) dateLines.push(`Reg: ${formatAdminDateShort(m.Registration_Date)}`);
  if (m.Approval_Date) dateLines.push(`${st === "REJECTED" ? "Decl" : "Appr"}: ${formatAdminDateShort(m.Approval_Date)}`);
  if (m.Last_Login) dateLines.push(`Login: ${formatAdminDateShort(m.Last_Login)}`);
  if (!dateLines.length) {
    tdDates.textContent = "—";
  } else {
    dateLines.forEach((line, idx) => {
      if (idx > 0) tdDates.appendChild(document.createElement("br"));
      tdDates.appendChild(document.createTextNode(line));
    });
  }

  // Device cell
  const tdDevice = document.createElement("td");
  tdDevice.className = "member-device-cell";
  const devStr = String(m.Device_Info || "").trim();
  tdDevice.textContent = devStr || "—";
  if (devStr) tdDevice.title = devStr;

  // Actions cell
  const tdActions = document.createElement("td");
  const actionsWrap = document.createElement("div");
  actionsWrap.className = "member-actions-cell";

  if (st === "PENDING" || st === "REJECTED") {
    const approveBtn = document.createElement("button");
    approveBtn.type = "button";
    approveBtn.className = "btn-approve";
    approveBtn.textContent = st === "REJECTED" ? "Re-Approve" : "Approve";
    approveBtn.addEventListener("click", async () => {
      resetConfirmDeleteMember();
      approveBtn.disabled = true;
      approveBtn.textContent = "Approving...";
      const { ok, data } = await gasPost("approveMember", { memberId: m.Member_ID });
      statusText.textContent = ok ? `Approved ${fullName}!` : (data?.message || "Approve failed.");
      if (ok) await loadQrAndDevices();
      else {
        approveBtn.disabled = false;
        approveBtn.textContent = st === "REJECTED" ? "Re-Approve" : "Approve";
      }
    });
    actionsWrap.appendChild(approveBtn);
  }

  if (st === "PENDING" || st === "APPROVED") {
    const rejectBtn = document.createElement("button");
    rejectBtn.type = "button";
    rejectBtn.className = "danger";
    rejectBtn.textContent = st === "APPROVED" ? "Revoke" : "Reject";
    rejectBtn.addEventListener("click", async () => {
      resetConfirmDeleteMember();
      rejectBtn.disabled = true;
      rejectBtn.textContent = "Updating...";
      const { ok, data } = await gasPost("rejectMember", { memberId: m.Member_ID });
      statusText.textContent = ok ? `Updated ${fullName} to REJECTED.` : (data?.message || "Update failed.");
      if (ok) await loadQrAndDevices();
      else {
        rejectBtn.disabled = false;
        rejectBtn.textContent = st === "APPROVED" ? "Revoke" : "Reject";
      }
    });
    actionsWrap.appendChild(rejectBtn);
  }

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  const isConfirming = confirmDeleteMemberId === id && id !== "";
  deleteBtn.className = isConfirming ? "danger btn-delete-confirm" : "danger";
  deleteBtn.textContent = isConfirming ? "Confirm?" : "Delete";
  deleteBtn.addEventListener("click", async () => {
    if (!id) return;
    if (confirmDeleteMemberId !== id) {
      resetConfirmDeleteMember();
      confirmDeleteMemberId = id;
      confirmDeleteMemberTimer = setTimeout(() => {
        confirmDeleteMemberId = "";
        confirmDeleteMemberTimer = null;
        renderDevicesList();
      }, 4000);
      renderDevicesList();
      return;
    }
    resetConfirmDeleteMember();
    deleteBtn.disabled = true;
    deleteBtn.textContent = "Deleting...";
    const { ok, data } = await gasPost("deleteMember", { memberId: id });
    statusText.textContent = ok && data?.success
      ? `Deleted ${fullName}.`
      : (data?.message || "Delete failed (deploy updated Code.gs if needed).");
    if (ok && data?.success) await loadQrAndDevices();
    else {
      deleteBtn.disabled = false;
      deleteBtn.textContent = "Delete";
    }
  });
  actionsWrap.appendChild(deleteBtn);

  tdActions.appendChild(actionsWrap);

  tr.appendChild(tdMember);
  tr.appendChild(tdMethod);
  tr.appendChild(tdStatus);
  tr.appendChild(tdDates);
  tr.appendChild(tdDevice);
  tr.appendChild(tdActions);
  return tr;
}

function buildMemberTableElement(list, currentPage, onPageChange) {
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / MEMBER_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (safePage - 1) * MEMBER_PAGE_SIZE;
  const pageItems = list.slice(startIdx, startIdx + MEMBER_PAGE_SIZE);

  const wrap = document.createElement("div");
  wrap.className = "member-table-wrap";

  const table = document.createElement("table");
  table.className = "member-table";

  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  ["Member", "Method", "Status", "Date / Last Login", "Device", "Actions"].forEach((label) => {
    const th = document.createElement("th");
    th.textContent = label;
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  pageItems.forEach((m) => tbody.appendChild(buildMemberTableRowElement(m)));
  table.appendChild(tbody);
  wrap.appendChild(table);

  const pager = document.createElement("div");
  pager.className = "member-pagination";

  const info = document.createElement("span");
  info.textContent = `Showing ${startIdx + 1}–${startIdx + pageItems.length} of ${total}`;

  const btns = document.createElement("div");
  btns.className = "member-pagination-btns";

  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "secondary";
  prevBtn.textContent = "Prev";
  prevBtn.disabled = safePage <= 1;
  prevBtn.addEventListener("click", () => {
    resetConfirmDeleteMember();
    onPageChange(safePage - 1);
  });

  const pageLbl = document.createElement("span");
  pageLbl.className = "member-page-label";
  pageLbl.textContent = `Page ${safePage} / ${totalPages}`;

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "secondary";
  nextBtn.textContent = "Next";
  nextBtn.disabled = safePage >= totalPages;
  nextBtn.addEventListener("click", () => {
    resetConfirmDeleteMember();
    onPageChange(safePage + 1);
  });

  btns.appendChild(prevBtn);
  btns.appendChild(pageLbl);
  btns.appendChild(nextBtn);
  pager.appendChild(info);
  pager.appendChild(btns);
  wrap.appendChild(pager);

  return { safePage, el: wrap };
}

function renderDevicesList() {
  const pendingEl = document.getElementById("pendingMembersList");
  const pendingCountEl = document.getElementById("pendingMembersCount");
  const listEl = document.getElementById("devicesList");
  const countEl = document.getElementById("devicesCount");

  const members = Array.isArray(cachedAdminLibrary.members) ? cachedAdminLibrary.members : [];
  const stats = computeMemberStatsLocal(members);

  const setStat = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setStat("statTotalMembers", stats.total);
  setStat("statPendingMembers", stats.pending);
  setStat("statApprovedMembers", stats.approved);
  setStat("statRejectedMembers", stats.rejected);
  if (tabQrBtn) {
    tabQrBtn.textContent = stats.pending > 0 ? `Members & Shared QR (${stats.pending} Pending)` : "Members & Shared QR";
  }

  const pendingMembers = members.filter((m) => String(m.Approval_Status || "PENDING").toUpperCase() === "PENDING");
  if (pendingCountEl) pendingCountEl.textContent = String(pendingMembers.length);
  if (pendingEl) {
    pendingEl.innerHTML = "";
    if (!hasUnifiedApi()) {
      const msg = document.createElement("p");
      msg.className = "item-sub";
      msg.textContent = "Unified Apps Script API is not configured.";
      pendingEl.appendChild(msg);
    } else if (!pendingMembers.length) {
      const msg = document.createElement("p");
      msg.className = "item-sub";
      msg.textContent = "No pending registration requests right now.";
      pendingEl.appendChild(msg);
    } else {
      const built = buildMemberTableElement(pendingMembers, pendingPage, (p) => {
        pendingPage = p;
        renderDevicesList();
      });
      pendingPage = built.safePage;
      pendingEl.appendChild(built.el);
    }
  }

  const searchQ = String(document.getElementById("memberSearchInput")?.value || "").trim().toLowerCase();
  const statusFilter = String(document.getElementById("memberStatusFilter")?.value || "all").toUpperCase();
  const filtered = members.filter((m) => {
    const st = String(m.Approval_Status || "PENDING").toUpperCase();
    if (statusFilter !== "ALL" && st !== statusFilter) return false;
    if (!searchQ) return true;
    const hay = `${m.Full_Name || ""} ${m.Member_ID || ""} ${m.Registration_Method || ""} ${m.Device_Info || ""}`.toLowerCase();
    return hay.includes(searchQ);
  });

  if (countEl) countEl.textContent = String(filtered.length);
  if (!listEl) return;
  listEl.innerHTML = "";
  if (!members.length) {
    const empty = document.createElement("p");
    empty.className = "item-sub";
    empty.textContent = hasUnifiedApi()
      ? "No registered members yet. Configure the Shared Church QR above or let members tap Request Access."
      : "Unified Apps Script API is not configured.";
    listEl.appendChild(empty);
    return;
  }
  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "item-sub";
    empty.textContent = "No members match your search or status filter.";
    listEl.appendChild(empty);
    return;
  }
  const builtDir = buildMemberTableElement(filtered, memberDirPage, (p) => {
    memberDirPage = p;
    renderDevicesList();
  });
  memberDirPage = builtDir.safePage;
  listEl.appendChild(builtDir.el);
}

async function loadQrAndDevices() {
  if (!hasUnifiedApi()) {
    renderDevicesList();
    return;
  }
  const [qrRes, memRes] = await Promise.all([
    gasPost("getActiveQrStatus"),
    gasPost("listMembers")
  ]);
  if (memRes.ok && Array.isArray(memRes.data?.members)) {
    cachedAdminLibrary.members = memRes.data.members;
    cachedAdminLibrary.memberStats = memRes.data.stats || computeMemberStatsLocal(memRes.data.members);
  }
  if (qrRes.ok && qrRes.data?.success) {
    const preview = document.getElementById("qrPreviewWrap");
    const dlBtn = document.getElementById("downloadQrBtn");
    if (qrRes.data.active && qrRes.data.qr) {
      qrState.active = true;
      qrState.createdAt = qrRes.data.qr.createdAt || qrRes.data.qr.updatedAt || null;
      if (qrState.qrToken) {
        renderLocalQr(preview, qrState.qrToken);
        dlBtn?.classList.remove("hidden");
      } else if (preview) {
        preview.innerHTML = `<div class="qr-empty">The permanent <strong>Shared Church QR</strong> is active on the server. Click <strong>Generate Shared QR</strong> to create &amp; download a printable PNG.</div>`;
        dlBtn?.classList.add("hidden");
      }
      updateQrCountdown();
    } else {
      qrState.active = false;
      qrState.createdAt = null;
      qrState.qrToken = "";
      dlBtn?.classList.add("hidden");
      if (preview) {
        preview.innerHTML = `<div class="qr-empty">No shared church QR set yet. Click <strong>Generate Shared QR</strong> to create the permanent church QR code.</div>`;
      }
      updateQrCountdown();
    }
  }
  renderDevicesList();
}

async function loadAdminItems(forceRefresh = false) {
  if (hasUnifiedApi()) {
    const [libRes, memRes] = await Promise.all([
      gasPost("getLibrary", { includeHidden: true, forceRefresh }),
      gasPost("listMembers")
    ]);
    const members = (memRes.ok && Array.isArray(memRes.data?.members)) ? memRes.data.members : (cachedAdminLibrary.members || []);
    const memberStats = (memRes.ok && memRes.data?.stats) ? memRes.data.stats : computeMemberStatsLocal(members);
    if (libRes.ok && libRes.data?.success) {
      cachedAdminLibrary = {
        videos: Array.isArray(libRes.data.videos) ? libRes.data.videos : [],
        sections: Array.isArray(libRes.data.sections) ? libRes.data.sections : [],
        photos: Array.isArray(libRes.data.photos) ? libRes.data.photos : [],
        members,
        memberStats
      };
    } else {
      cachedAdminLibrary.members = members;
      cachedAdminLibrary.memberStats = memberStats;
    }
    renderLists();
    renderPhotosList();
    populateSectionCategorySelect();
    renderSecVideoPicker();
    renderSectionsList();
    renderDevicesList();
    return;
  }

  const { ok, data } = await apiRequest(forceRefresh ? "./api/admin/library?refresh=1" : "./api/admin/library");
  if (!ok || !data.success) return;
  cachedAdminLibrary = {
    videos: Array.isArray(data.videos) ? data.videos : [],
    sections: Array.isArray(data.sections) ? data.sections : [],
    photos: Array.isArray(data.photos) ? data.photos : [],
    members: [],
    memberStats: { total: 0, pending: 0, approved: 0, rejected: 0 }
  };
  renderLists();
  renderPhotosList();
  populateSectionCategorySelect();
  renderSecVideoPicker();
  renderSectionsList();
  renderDevicesList();
}

let adminStandaloneLastFetchedId = "";
let adminStandaloneAutoFetchTimer = null;
let adminStandaloneFetchSeq = 0;
let adminStandaloneFetchedDate = "";

function formatDurationShortAdmin(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (!s) return "";
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function setVideoFetchStatusAdmin(message, tone = "muted") {
  const el = document.getElementById("videoFetchStatus");
  if (!el) return;
  if (!message) {
    el.style.display = "none";
    el.textContent = "";
    return;
  }
  el.style.display = "block";
  el.textContent = message;
  el.style.color = tone === "error" ? "#ff9b9b" : tone === "success" ? "#8ee6a8" : "#cfcfcf";
}

function guessPreacherFromTitleAdmin(title) {
  const t = String(title || "");
  const match = t.match(/\b((?:Pas(?:tor)?|Bro(?:ther)?|Rev|Evang(?:elist)?|Dr)\.?\s+[A-Z][A-Za-z.\s]{1,35}?)(?=\s*(?:\||-|—|–|,|\(|\[|$))/);
  return match && match[1] ? match[1].trim() : "";
}

function guessCategoryFromTextAdmin(title, description) {
  const hay = `${title || ""} ${description || ""}`.toLowerCase();
  if (/\bbible study\b/.test(hay)) return "Bible Study";
  if (/\byouth\b/.test(hay)) return "Youth";
  if (/\bworship\b|\bsong\b|\bchoir\b|\bpraise\b/.test(hay)) return "Worship";
  if (/\bspecial meeting\b|\bconference\b|\brevival\b|\bconvention\b/.test(hay)) return "Special Meeting";
  if (/\bsunday\b/.test(hay)) return "Sunday Message";
  return "";
}

async function fetchYouTubeMetaAdmin(videoId) {
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  if (!isStaticAdminHost()) {
    try {
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 9000) : null;
      const res = await fetch(resolveAdminApiUrl(`/api/video-metadata?id=${encodeURIComponent(videoId)}`), {
        signal: controller ? controller.signal : undefined
      });
      if (timer) clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (data && data.success) return data;
      }
    } catch {}
  }
  const fallbacks = [
    `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
    `https://noembed.com/embed?url=${encodeURIComponent(canonicalUrl)}`
  ];
  for (const endpoint of fallbacks) {
    try {
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 7000) : null;
      const res = await fetch(endpoint, { mode: "cors", credentials: "omit", signal: controller ? controller.signal : undefined });
      if (timer) clearTimeout(timer);
      if (!res.ok) continue;
      const d = await res.json();
      if (d && (d.title || d.author_name)) {
        return {
          success: true,
          videoId,
          title: String(d.title || "").trim().slice(0, 200),
          author: String(d.author_name || "").trim().slice(0, 120),
          description: "",
          publishDate: "",
          lengthSeconds: 0,
          thumbnailUrl: d.thumbnail_url && /^https:\/\//i.test(String(d.thumbnail_url))
            ? String(d.thumbnail_url)
            : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          source: "youtube-oembed"
        };
      }
    } catch {}
  }
  return { success: false, message: "Could not fetch details for this YouTube video. Make sure it is public or unlisted." };
}

function updateStandaloneVideoPreview() {
  const urlVal = document.getElementById("youtubeUrl")?.value.trim() || "";
  const wrap = document.getElementById("videoThumbPreview");
  const img = document.getElementById("videoThumbPreviewImg");
  const text = document.getElementById("videoThumbPreviewText");
  const vid = extractYouTubeVideoIdLocal(urlVal);
  if (wrap && img && text) {
    if (vid) {
      img.src = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
      text.textContent = `YouTube Video ID: ${vid}`;
      wrap.style.display = "flex";
    } else {
      wrap.style.display = "none";
    }
  }
  const isAddingNew = !String(document.getElementById("videoEditId")?.value || "").trim();
  if (vid && isAddingNew && vid !== adminStandaloneLastFetchedId) {
    if (adminStandaloneAutoFetchTimer) clearTimeout(adminStandaloneAutoFetchTimer);
    adminStandaloneAutoFetchTimer = setTimeout(() => {
      autoFetchStandaloneVideoDetails({ forceOverwrite: false });
    }, 550);
  } else if (!vid) {
    if (adminStandaloneAutoFetchTimer) clearTimeout(adminStandaloneAutoFetchTimer);
    setVideoFetchStatusAdmin("");
  }
}

async function autoFetchStandaloneVideoDetails(options = {}) {
  const forceOverwrite = Boolean(options.forceOverwrite);
  const urlVal = document.getElementById("youtubeUrl")?.value.trim() || "";
  const btn = document.getElementById("fetchVideoDetailsBtn");
  const vid = extractYouTubeVideoIdLocal(urlVal);
  if (!vid) {
    if (forceOverwrite) setVideoFetchStatusAdmin("Please paste a valid YouTube URL first.", "error");
    return;
  }
  const seq = ++adminStandaloneFetchSeq;
  adminStandaloneLastFetchedId = vid;
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Fetching...";
  }
  setVideoFetchStatusAdmin("Fetching video details from YouTube...", "muted");
  try {
    const meta = await fetchYouTubeMetaAdmin(vid);
    if (seq !== adminStandaloneFetchSeq) return;
    if (!meta || !meta.success) {
      setVideoFetchStatusAdmin(meta?.message || "Could not fetch video details.", "error");
      return;
    }
    const titleEl = document.getElementById("title");
    const descEl = document.getElementById("description");
    const preacherEl = document.getElementById("preacher");
    const catEl = document.getElementById("category");
    const filled = [];
    if (titleEl && meta.title && (forceOverwrite || !titleEl.value.trim())) {
      titleEl.value = meta.title;
      filled.push("Title");
    }
    if (descEl && meta.description && (forceOverwrite || !descEl.value.trim())) {
      descEl.value = meta.description;
      filled.push("Description");
    }
    if (meta.publishDate) {
      adminStandaloneFetchedDate = meta.publishDate;
      filled.push("Date");
    }
    const guessedPreacher = guessPreacherFromTitleAdmin(meta.title);
    if (preacherEl && guessedPreacher && (forceOverwrite || !preacherEl.value.trim())) {
      preacherEl.value = guessedPreacher;
      filled.push("Preacher");
    }
    const guessedCat = guessCategoryFromTextAdmin(meta.title, meta.description);
    if (catEl && guessedCat && (forceOverwrite || !catEl.value.trim())) {
      catEl.value = guessedCat;
      filled.push("Category");
    }
    const wrap = document.getElementById("videoThumbPreview");
    const img = document.getElementById("videoThumbPreviewImg");
    const text = document.getElementById("videoThumbPreviewText");
    if (wrap && img && text) {
      img.src = meta.thumbnailUrl || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
      const parts = [`ID: ${vid}`];
      const dur = formatDurationShortAdmin(meta.lengthSeconds);
      if (dur) parts.push(dur);
      if (meta.author) parts.push(meta.author);
      text.textContent = parts.join(" · ");
      wrap.style.display = "flex";
    }
    const note = meta.source === "youtube-oembed" ? " (basic info only)" : "";
    setVideoFetchStatusAdmin(
      (filled.length ? `Auto-filled: ${filled.join(", ")}` : "Video verified (existing fields kept).") + note,
      "success"
    );
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Fetch Details";
    }
  }
}

document.getElementById("youtubeUrl")?.addEventListener("input", updateStandaloneVideoPreview);
document.getElementById("fetchVideoDetailsBtn")?.addEventListener("click", () => {
  autoFetchStandaloneVideoDetails({ forceOverwrite: true });
});

function startVideoEdit(video) {
  document.getElementById("videoEditId").value = video.ID || "";
  document.getElementById("title").value = video.Title || "";
  document.getElementById("youtubeUrl").value = video.YouTube_URL || "";
  const audioEl = document.getElementById("videoAudioUrl");
  if (audioEl) audioEl.value = video.Audio_URL || video.AudioUrl || video.MP3_URL || "";
  document.getElementById("category").value = video.Category || "";
  document.getElementById("preacher").value = video.Preacher || "";
  document.getElementById("description").value = video.Description || "";
  document.getElementById("videoVisible").checked = video.Visible !== false;
  document.getElementById("videoFeatured").checked = Boolean(video.Featured);
  document.getElementById("videoFormHeading").textContent = "Edit Video";
  document.getElementById("videoCancelBtn").classList.remove("hidden");
  adminStandaloneLastFetchedId = extractYouTubeVideoIdLocal(video.YouTube_URL || "");
  adminStandaloneFetchedDate = video.Date_Added ? String(video.Date_Added).slice(0, 10) : "";
  setVideoFetchStatusAdmin("");
  updateStandaloneVideoPreview();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function resetVideoForm() {
  document.getElementById("videoForm").reset();
  document.getElementById("videoEditId").value = "";
  document.getElementById("videoVisible").checked = true;
  document.getElementById("videoFeatured").checked = false;
  document.getElementById("videoFormHeading").textContent = "Add New Video";
  document.getElementById("videoCancelBtn").classList.add("hidden");
  adminStandaloneLastFetchedId = "";
  adminStandaloneFetchedDate = "";
  setVideoFetchStatusAdmin("");
  const wrap = document.getElementById("videoThumbPreview");
  if (wrap) wrap.style.display = "none";
}

async function initAdminPage() {
  if (hasUnifiedApi()) {
    const saved = readSavedAdminSession();
    if (!saved) {
      setPanel("login");
      return;
    }
    adminToken = saved.token;
    const { ok, data } = await gasPost("verifySession", { token: saved.token }, { omitToken: true, skipAutoLogout: true });
    if (ok && data.success && data.user?.role === "admin") {
      saveAdminSession(saved.token, data.expiresAt || saved.expiresAt, data.user);
      setPanel("dashboard");
      await loadAdminItems();
    } else {
      adminToken = null;
      clearAdminSession();
      setPanel("login");
    }
    return;
  }

  const { ok, data } = await apiRequest("./api/admin/status");
  if (!ok || !data.success) {
    setPanel("login");
    statusText.textContent = "Unable to connect to Pastor Admin server.";
    return;
  }
  if (data.needsSetup) {
    setPanel("setup");
  } else if (data.authenticated) {
    setPanel("dashboard");
    await loadAdminItems();
  } else {
    setPanel("login");
  }
}

document.getElementById("setupForm").addEventListener("submit", async event => {
  event.preventDefault();
  const pw = document.getElementById("setupPassword").value;
  const confirmPw = document.getElementById("setupConfirm").value;
  if (pw !== confirmPw) {
    statusText.textContent = "Passwords do not match.";
    return;
  }
  const { ok, data } = await apiRequest("./api/admin/setup", {
    method: "POST",
    body: JSON.stringify({ password: pw })
  });
  if (ok && data.success && data.token) {
    adminToken = data.token;
    setPanel("dashboard");
    statusText.textContent = "Pastor password created.";
    await loadAdminItems();
  } else {
    statusText.textContent = data.message || "Could not complete setup.";
  }
});

document.getElementById("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  statusText.textContent = "Verifying...";
  const usernameInput = document.getElementById("adminUsername");
  const pwInput = document.getElementById("password");
  const username = String(usernameInput?.value || "").trim().toLowerCase();
  const password = String(pwInput?.value || "");

  if (hasUnifiedApi()) {
    const { ok, data } = await gasPost("adminLogin", { username, password }, { omitToken: true, skipAutoLogout: true });
    if (ok && data.success && data.token && data.user) {
      adminToken = data.token;
      saveAdminSession(data.token, data.expiresAt, data.user);
      pwInput.value = "";
      setPanel("dashboard");
      statusText.textContent = "Welcome, Pastor.";
      await loadAdminItems();
    } else {
      statusText.textContent = data.message || "Invalid username or password.";
    }
    return;
  }

  const { ok, data } = await apiRequest("./api/admin/login", {
    method: "POST",
    body: JSON.stringify({ password })
  });
  if (ok && data.success && data.token) {
    adminToken = data.token;
    pwInput.value = "";
    setPanel("dashboard");
    statusText.textContent = "Welcome, Pastor.";
    await loadAdminItems();
  } else {
    statusText.textContent = data.message || "Incorrect password.";
  }
});

document.getElementById("videoForm").addEventListener("submit", async event => {
  event.preventDefault();
  const editId = document.getElementById("videoEditId").value.trim();
  const payload = {
    Title: document.getElementById("title").value.trim(),
    YouTube_URL: document.getElementById("youtubeUrl").value.trim(),
    Audio_URL: document.getElementById("videoAudioUrl")?.value.trim() || "",
    Category: document.getElementById("category").value.trim() || "Message",
    Preacher: document.getElementById("preacher").value.trim(),
    Description: document.getElementById("description").value.trim(),
    Visible: document.getElementById("videoVisible").checked,
    Featured: document.getElementById("videoFeatured").checked
  };
  if (hasUnifiedApi()) {
    const gasItem = {
      ...payload,
      ID: editId || undefined,
      YouTube_ID: extractYouTubeVideoIdLocal(payload.YouTube_URL),
      Date_Added: adminStandaloneFetchedDate || new Date().toISOString().slice(0, 10)
    };
    const { ok, data } = await gasPost("upsertVideo", { id: editId || undefined, item: gasItem });
    if (ok && data.success) {
      statusText.textContent = (editId ? "Video updated" : "Video added") + " & synced to Google Sheet!";
      resetVideoForm();
      await loadAdminItems();
    } else {
      statusText.textContent = data.message || "Could not save video.";
    }
    return;
  }
  const endpoint = editId ? `./api/admin/videos/${encodeURIComponent(editId)}` : "./api/admin/videos";
  const { ok, data } = await apiRequest(endpoint, {
    method: editId ? "PUT" : "POST",
    body: JSON.stringify(payload)
  });
  if (ok && data.success) {
    const syncNote = data.sheetSync?.synced ? " & synced to Google Sheet!" : "";
    statusText.textContent = (editId ? "Video updated!" : "Video added!") + syncNote;
    resetVideoForm();
    await loadAdminItems();
  } else {
    statusText.textContent = data.message || "Could not save video.";
  }
});

const DAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
let cachedServices = [];

function formatTime12hLocal(hour, min) {
  const h = Number(hour) || 0;
  const m = Number(min) || 0;
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${String(h12).padStart(2, "0")}:${String(m).padStart(2, "0")} ${ampm}`;
}

function toggleServiceScheduleInputs() {
  const isDate = document.getElementById("svcScheduleType")?.value === "date";
  document.getElementById("svcDayWrap")?.classList.toggle("hidden", isDate);
  document.getElementById("svcDateWrap")?.classList.toggle("hidden", !isDate);
  const dateInput = document.getElementById("svcDateInput");
  if (dateInput) dateInput.required = Boolean(isDate);
}

function openServiceForm(svc = null) {
  const wrap = document.getElementById("serviceFormWrap");
  if (!wrap) return;
  document.getElementById("serviceFormHeading").textContent = svc ? "Edit Service Option" : "Add New Service Option";
  document.getElementById("serviceEditId").value = svc?.id || "";
  document.getElementById("svcNameEn").value = svc?.nameEn || "";
  document.getElementById("svcNameTe").value = svc?.nameTe && svc.nameTe !== svc.nameEn ? svc.nameTe : "";
  document.getElementById("svcTabLabel").value = svc?.tabLabel || "";
  document.getElementById("svcScheduleType").value = svc?.scheduleType === "date" ? "date" : "weekly";
  document.getElementById("svcDaySelect").value = String(Number.isInteger(svc?.day) ? svc.day : 0);
  document.getElementById("svcDateInput").value = svc?.specificDate || "";
  document.getElementById("svcStartTime").value = svc?.startTime || "09:30";
  document.getElementById("svcEndTime").value = svc?.endTime || "11:30";
  document.getElementById("svcPreacher").value = svc?.preacher || "";
  document.getElementById("svcDescEn").value = svc?.descEn || "";
  document.getElementById("svcVisible").checked = svc ? svc.visible !== false : true;
  toggleServiceScheduleInputs();
  wrap.classList.remove("hidden");
  wrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeServiceForm() {
  document.getElementById("serviceFormWrap")?.classList.add("hidden");
}

function renderServicesList() {
  const listEl = document.getElementById("servicesList");
  if (!listEl) return;
  listEl.innerHTML = "";
  if (!cachedServices.length) {
    const empty = document.createElement("p");
    empty.className = "item-sub";
    empty.textContent = "No services configured yet. Click + Add Service above.";
    listEl.appendChild(empty);
    return;
  }

  cachedServices.forEach((svc) => {
    const row = document.createElement("div");
    row.className = "item-row";

    const meta = document.createElement("div");
    meta.className = "item-meta";

    const titleEl = document.createElement("div");
    titleEl.className = "item-title";
    titleEl.textContent = svc.nameEn || "Service";

    const subEl = document.createElement("div");
    subEl.className = "item-sub";
    const sched = svc.scheduleType === "date" && svc.specificDate
      ? svc.specificDate
      : `Every ${DAYS_EN[svc.day] || "Sunday"}`;
    const timeRange = `${formatTime12hLocal(svc.startHour, svc.startMin)} – ${formatTime12hLocal(svc.endHour, svc.endMin)} IST`;
    subEl.textContent = [
      svc.visible === false ? "Hidden" : "On Home Tab",
      sched,
      timeRange,
      svc.preacher || ""
    ].filter(Boolean).join(" · ");

    meta.appendChild(titleEl);
    meta.appendChild(subEl);

    const actions = document.createElement("div");
    actions.className = "item-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "secondary";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => openServiceForm(svc));

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "secondary";
    toggleBtn.textContent = svc.visible === false ? "Show" : "Hide";
    toggleBtn.addEventListener("click", async () => {
      const { ok, data } = await apiRequest(`./api/admin/services/${encodeURIComponent(svc.id)}`, {
        method: "PUT",
        body: JSON.stringify({ visible: svc.visible === false })
      });
      statusText.textContent = ok ? "Updated service visibility." : (data.message || "Update failed.");
      if (ok && data.services) {
        cachedServices = data.services;
        renderServicesList();
      }
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "danger";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", async () => {
      if (deleteBtn.dataset.armed !== "1") {
        deleteBtn.dataset.armed = "1";
        deleteBtn.textContent = "Confirm Delete";
        return;
      }
      const { ok, data } = await apiRequest(`./api/admin/services/${encodeURIComponent(svc.id)}`, { method: "DELETE" });
      statusText.textContent = ok ? "Service deleted." : (data.message || "Delete failed.");
      if (ok && data.services) {
        cachedServices = data.services;
        renderServicesList();
      }
    });

    actions.appendChild(editBtn);
    actions.appendChild(toggleBtn);
    actions.appendChild(deleteBtn);

    row.appendChild(meta);
    row.appendChild(actions);
    listEl.appendChild(row);
  });
}

async function loadLiveSettings() {
  const { ok, data } = await apiRequest("./api/live-status");
  if (!ok || !data?.settings) return;
  const s = data.settings;
  const modeEl = document.getElementById("liveModeSelect");
  const urlEl = document.getElementById("liveUrlInput");
  const titleEl = document.getElementById("liveTitleInput");
  const preacherEl = document.getElementById("livePreacherInput");
  const locEl = document.getElementById("liveLocationInput");
  if (modeEl) modeEl.value = s.mode || "auto";
  if (urlEl) urlEl.value = s.liveUrl || "";
  if (titleEl) titleEl.value = s.liveTitle || "";
  if (preacherEl) preacherEl.value = s.preacher || "";
  if (locEl) locEl.value = s.location || "";
  cachedServices = Array.isArray(s.services) ? s.services : [];
  renderServicesList();
}

document.getElementById("liveSettingsForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    mode: document.getElementById("liveModeSelect").value,
    liveUrl: document.getElementById("liveUrlInput").value.trim(),
    liveTitle: document.getElementById("liveTitleInput").value.trim(),
    preacher: document.getElementById("livePreacherInput").value.trim(),
    location: document.getElementById("liveLocationInput").value.trim()
  };
  const { ok, data } = await apiRequest("./api/admin/live-status", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  statusText.textContent = ok
    ? (data.message || "Live stream settings saved!")
    : (data.message || "Could not save live settings.");
});

document.getElementById("addServiceBtn")?.addEventListener("click", () => openServiceForm(null));
document.getElementById("cancelServiceBtn")?.addEventListener("click", closeServiceForm);
document.getElementById("svcScheduleType")?.addEventListener("change", toggleServiceScheduleInputs);

document.getElementById("resetServicesBtn")?.addEventListener("click", async () => {
  const { ok, data } = await apiRequest("./api/admin/services/reset", { method: "POST" });
  if (ok && data.success) {
    cachedServices = Array.isArray(data.services) ? data.services : [];
    closeServiceForm();
    renderServicesList();
    statusText.textContent = "Default service options restored.";
  } else {
    statusText.textContent = data.message || "Could not restore defaults.";
  }
});

document.getElementById("serviceForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const editId = document.getElementById("serviceEditId").value.trim();
  const scheduleType = document.getElementById("svcScheduleType").value === "date" ? "date" : "weekly";
  const payload = {
    nameEn: document.getElementById("svcNameEn").value.trim(),
    nameTe: document.getElementById("svcNameTe").value.trim(),
    tabLabel: document.getElementById("svcTabLabel").value.trim(),
    scheduleType,
    day: Number(document.getElementById("svcDaySelect").value || 0),
    specificDate: scheduleType === "date" ? document.getElementById("svcDateInput").value : "",
    startTime: document.getElementById("svcStartTime").value || "09:30",
    endTime: document.getElementById("svcEndTime").value || "11:30",
    preacher: document.getElementById("svcPreacher").value.trim(),
    descEn: document.getElementById("svcDescEn").value.trim(),
    visible: document.getElementById("svcVisible").checked
  };
  const endpoint = editId ? `./api/admin/services/${encodeURIComponent(editId)}` : "./api/admin/services";
  const { ok, data } = await apiRequest(endpoint, {
    method: editId ? "PUT" : "POST",
    body: JSON.stringify(payload)
  });
  if (ok && data.success) {
    cachedServices = Array.isArray(data.services) ? data.services : cachedServices;
    closeServiceForm();
    renderServicesList();
    statusText.textContent = editId ? "Service updated on Home tab!" : "Service added to Home tab!";
  } else {
    statusText.textContent = data.message || "Could not save service option.";
  }
});

document.getElementById("secVideoSearch")?.addEventListener("input", renderSecVideoPicker);
document.getElementById("secClearSelectionBtn")?.addEventListener("click", () => {
  selectedSectionVideoIds.clear();
  renderSecVideoPicker();
});
document.getElementById("secCancelBtn")?.addEventListener("click", resetSectionForm);

document.getElementById("customSectionForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const editId = document.getElementById("secEditId").value.trim();
  const payload = {
    Title: document.getElementById("secTitle").value.trim(),
    Subtitle: document.getElementById("secSubtitle").value.trim(),
    Description: document.getElementById("secDescription").value.trim(),
    Layout: document.getElementById("secLayout").value === "grid" ? "grid" : "row",
    Order: Number(document.getElementById("secOrder").value || 1),
    Category_Filter: document.getElementById("secCategoryFilter").value.trim(),
    Video_IDs: Array.from(selectedSectionVideoIds),
    Visible: document.getElementById("secVisible").checked
  };
  if (hasUnifiedApi()) {
    const existing = editId ? (cachedAdminLibrary.sections || []).find(s => s.ID === editId) : null;
    const gasItem = {
      ...(existing || {}),
      ...payload,
      ID: editId || undefined,
      Video_IDs: JSON.stringify(Array.from(selectedSectionVideoIds)),
      Date_Added: existing?.Date_Added || new Date().toISOString().slice(0, 10)
    };
    const { ok, data } = await gasPost("upsertSection", { id: editId || undefined, item: gasItem });
    if (ok && data.success) {
      statusText.textContent = (editId ? "Custom section updated" : "Custom section added") + " & synced to Google Sheet!";
      resetSectionForm();
      await loadAdminItems();
    } else {
      statusText.textContent = data.message || "Could not save custom section.";
    }
    return;
  }
  const endpoint = editId ? `./api/admin/sections/${encodeURIComponent(editId)}` : "./api/admin/sections";
  const { ok, data } = await apiRequest(endpoint, {
    method: editId ? "PUT" : "POST",
    body: JSON.stringify(payload)
  });
  if (ok && data.success) {
    const syncNote = data.sheetSync?.synced ? " & synced to Google Sheet!" : "";
    statusText.textContent = (editId ? "Custom section updated!" : "Custom section added to Home screen!") + syncNote;
    resetSectionForm();
    await loadAdminItems();
  } else {
    statusText.textContent = data.message || "Could not save custom section.";
  }
});

document.getElementById("generateQrBtn")?.addEventListener("click", async () => {
  if (!hasUnifiedApi()) {
    statusText.textContent = "Unified Apps Script API is not configured.";
    return;
  }
  const customInput = document.getElementById("customQrInput");
  const customQrCode = String(customInput?.value || "").trim();
  if (customQrCode && customQrCode.length < 16) {
    statusText.textContent = "Custom Shared QR value must be at least 16 characters.";
    return;
  }
  const btn = document.getElementById("generateQrBtn");
  if (btn) btn.disabled = true;
  statusText.textContent = "Configuring Shared Church QR...";
  try {
    const { ok, data } = await gasPost("configureSharedQr", customQrCode ? { customQrCode } : {});
    if (ok && data?.success && data.qrToken) {
      qrState.qrToken = String(data.qrToken);
      qrState.createdAt = data.createdAt || new Date().toISOString();
      qrState.active = true;
      if (customInput) customInput.value = "";
      const rendered = renderLocalQr(document.getElementById("qrPreviewWrap"), qrState.qrToken);
      document.getElementById("downloadQrBtn")?.classList.toggle("hidden", !rendered);
      updateQrCountdown();
      statusText.textContent = "Shared Church QR ready! Download PNG to print/share with members.";
    } else {
      statusText.textContent = data?.message || "Could not configure Shared QR.";
    }
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById("qrRefreshBtn")?.addEventListener("click", loadQrAndDevices);

document.getElementById("memberSearchInput")?.addEventListener("input", () => {
  memberDirPage = 1;
  resetConfirmDeleteMember();
  renderDevicesList();
});
document.getElementById("memberStatusFilter")?.addEventListener("change", () => {
  memberDirPage = 1;
  resetConfirmDeleteMember();
  renderDevicesList();
});

document.getElementById("downloadQrBtn")?.addEventListener("click", () => {
  if (!qrState.qrToken || typeof window.qrcode !== "function") return;
  const qr = window.qrcode(0, "M");
  qr.addData(String(qrState.qrToken));
  qr.make();
  const count = qr.getModuleCount();
  const cell = 12;
  const margin = 4;
  const size = (count + margin * 2) * cell;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#0F171E";
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
    }
  }
  const link = document.createElement("a");
  link.download = "shalom-church-shared-qr.png";
  link.href = canvas.toDataURL("image/png");
  link.click();
});

document.getElementById("photoFileInput")?.addEventListener("change", async (e) => {
  const file = e.target?.files?.[0];
  const wrap = document.getElementById("photoThumbPreview");
  const img = document.getElementById("photoThumbPreviewImg");
  const txt = document.getElementById("photoThumbPreviewText");
  if (!file) {
    pendingAdminPhotoUpload = null;
    if (wrap) wrap.style.display = "none";
    return;
  }
  if (wrap && txt) {
    txt.textContent = "Compressing photo...";
    wrap.style.display = "flex";
  }
  try {
    const res = await compressImageForAdmin(file, 1600);
    pendingAdminPhotoUpload = res;
    if (img) img.src = res.dataUrl;
    if (txt) {
      txt.textContent = `Original: ${formatBytesAdmin(res.originalBytes)} → Compressed: ${formatBytesAdmin(res.compressedBytes)} ${res.formatLabel} (${res.width}×${res.height})`;
    }
    const titleEl = document.getElementById("photoTitle");
    if (titleEl && !titleEl.value.trim()) {
      const clean = String(file.name || "").replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim().slice(0, 120);
      if (clean) titleEl.value = clean;
    }
  } catch (err) {
    pendingAdminPhotoUpload = null;
    if (wrap) wrap.style.display = "none";
    statusText.textContent = err?.message || "Could not compress image.";
  }
});

document.getElementById("photoCancelBtn")?.addEventListener("click", resetPhotoForm);

document.getElementById("photoForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!hasUnifiedApi()) {
    statusText.textContent = "Direct Drive photo upload requires Google Apps Script backend.";
    return;
  }
  const editId = document.getElementById("photoEditId").value.trim();
  const title = document.getElementById("photoTitle").value.trim();
  const category = document.getElementById("photoCategory").value.trim() || "Church Life";
  const orderRaw = document.getElementById("photoOrder").value.trim();
  const manualUrl = document.getElementById("photoUrl").value.trim();
  const description = document.getElementById("photoDescription").value.trim();
  const visible = document.getElementById("photoVisible").checked;
  const featured = document.getElementById("photoFeatured").checked;
  const btn = document.getElementById("photoSubmitBtn");

  if (!title) {
    statusText.textContent = "Photo title is required.";
    return;
  }
  if (!pendingAdminPhotoUpload && !manualUrl) {
    statusText.textContent = "Pick a photo file or enter an HTTPS image URL.";
    return;
  }

  const existing = editId ? (cachedAdminLibrary.photos || []).find(p => p.ID === editId) : null;
  const item = {
    ...(existing || {}),
    ID: editId || undefined,
    Title: title,
    Category: category,
    Description: description,
    Order: orderRaw !== "" ? Number(orderRaw) || 0 : "",
    Date_Added: existing?.Date_Added || new Date().toISOString().slice(0, 10),
    Featured: featured,
    Visible: visible
  };

  if (btn) {
    btn.disabled = true;
    btn.textContent = pendingAdminPhotoUpload ? "Uploading to Drive..." : "Saving...";
  }
  statusText.textContent = pendingAdminPhotoUpload ? "Uploading compressed photo to Google Drive..." : "Saving photo...";
  try {
    let ok = false;
    let data = {};
    if (pendingAdminPhotoUpload) {
      ({ ok, data } = await gasPost("uploadPhoto", {
        id: editId || undefined,
        mimeType: pendingAdminPhotoUpload.mimeType,
        base64Data: pendingAdminPhotoUpload.base64Data,
        item
      }, { timeoutMs: 45000 }));
    } else {
      item.Thumbnail_URL = existing?.Thumbnail_URL && existing?.Full_URL === manualUrl ? existing.Thumbnail_URL : manualUrl;
      item.Full_URL = manualUrl;
      ({ ok, data } = await gasPost("upsertPhoto", { id: editId || undefined, item }));
    }
    if (ok && data?.success) {
      statusText.textContent = editId ? "Photo updated & synced!" : "Photo uploaded to Drive & saved!";
      resetPhotoForm();
      await loadAdminItems(true);
    } else {
      statusText.textContent = data?.message || "Could not upload/save photo.";
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Upload & Save Photo";
    }
  }
});

document.getElementById("tabVideosBtn")?.addEventListener("click", () => showAdminTab("videos"));
document.getElementById("tabPhotosBtn")?.addEventListener("click", () => showAdminTab("photos"));
document.getElementById("tabSectionsBtn")?.addEventListener("click", () => showAdminTab("sections"));
document.getElementById("tabQrBtn")?.addEventListener("click", () => showAdminTab("qr"));
document.getElementById("tabLiveBtn")?.addEventListener("click", () => showAdminTab("live"));
document.getElementById("videoCancelBtn").addEventListener("click", resetVideoForm);
document.getElementById("refreshBtn").addEventListener("click", () => loadAdminItems(true));
document.getElementById("logoutButton").addEventListener("click", async () => {
  clearQrState();
  if (adminToken) {
    if (hasUnifiedApi()) {
      await gasPost("logout", { token: adminToken }, { skipAutoLogout: true }).catch(() => {});
    } else {
      await apiRequest("./api/admin/logout", { method: "POST" }).catch(() => {});
    }
  }
  adminToken = null;
  clearAdminSession();
  setPanel("login");
  statusText.textContent = "Logged out.";
});

initAdminPage();
