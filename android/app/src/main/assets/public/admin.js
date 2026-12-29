let adminToken = null;
let cachedAdminLibrary = { videos: [] };

const setupPanel = document.getElementById("setupPanel");
const loginPanel = document.getElementById("loginPanel");
const dashboard = document.getElementById("dashboard");
const statusText = document.getElementById("status");
const videoSection = document.getElementById("videoSection");
const liveSection = document.getElementById("liveSection");
const tabVideosBtn = document.getElementById("tabVideosBtn");
const tabLiveBtn = document.getElementById("tabLiveBtn");

function setPanel(mode) {
  setupPanel.classList.toggle("hidden", mode !== "setup");
  loginPanel.classList.toggle("hidden", mode !== "login");
  dashboard.classList.toggle("hidden", mode !== "dashboard");
}

function showAdminTab(tab) {
  const isVideos = tab === "videos";
  if (videoSection) videoSection.classList.toggle("hidden", !isVideos);
  if (liveSection) liveSection.classList.toggle("hidden", isVideos);
  if (tabVideosBtn) tabVideosBtn.classList.toggle("secondary", !isVideos);
  if (tabLiveBtn) tabLiveBtn.classList.toggle("secondary", isVideos);
  if (!isVideos) {
    loadLiveSettings();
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

async function loadAdminItems(forceRefresh = false) {
  const { ok, data } = await apiRequest(forceRefresh ? "./api/admin/library?refresh=1" : "./api/admin/library");
  if (!ok || !data.success) return;
  cachedAdminLibrary = {
    videos: Array.isArray(data.videos) ? data.videos : []
  };
  renderLists();
}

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
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function resetVideoForm() {
  document.getElementById("videoForm").reset();
  document.getElementById("videoEditId").value = "";
  document.getElementById("videoVisible").checked = true;
  document.getElementById("videoFeatured").checked = false;
  document.getElementById("videoFormHeading").textContent = "Add New Video";
  document.getElementById("videoCancelBtn").classList.add("hidden");
}

async function initAdminPage() {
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
  const pwInput = document.getElementById("password");
  const { ok, data } = await apiRequest("./api/admin/login", {
    method: "POST",
    body: JSON.stringify({ password: pwInput.value })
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

document.getElementById("tabVideosBtn")?.addEventListener("click", () => showAdminTab("videos"));
document.getElementById("tabLiveBtn")?.addEventListener("click", () => showAdminTab("live"));
document.getElementById("videoCancelBtn").addEventListener("click", resetVideoForm);
document.getElementById("refreshBtn").addEventListener("click", () => loadAdminItems(true));
document.getElementById("logoutButton").addEventListener("click", async () => {
  if (adminToken) {
    await apiRequest("./api/admin/logout", { method: "POST" }).catch(() => {});
  }
  adminToken = null;
  setPanel("login");
  statusText.textContent = "Logged out.";
});

initAdminPage();
