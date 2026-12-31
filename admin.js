let adminToken = null;
let cachedAdminLibrary = { videos: [], sections: [] };
let selectedSectionVideoIds = new Set();

const setupPanel = document.getElementById("setupPanel");
const loginPanel = document.getElementById("loginPanel");
const dashboard = document.getElementById("dashboard");
const statusText = document.getElementById("status");
const videoSection = document.getElementById("videoSection");
const customSectionPanel = document.getElementById("customSectionPanel");
const liveSection = document.getElementById("liveSection");
const tabVideosBtn = document.getElementById("tabVideosBtn");
const tabSectionsBtn = document.getElementById("tabSectionsBtn");
const tabLiveBtn = document.getElementById("tabLiveBtn");

function setPanel(mode) {
  setupPanel.classList.toggle("hidden", mode !== "setup");
  loginPanel.classList.toggle("hidden", mode !== "login");
  dashboard.classList.toggle("hidden", mode !== "dashboard");
}

function showAdminTab(tab) {
  const activeTab = tab === "sections" ? "sections" : (tab === "live" ? "live" : "videos");
  if (videoSection) videoSection.classList.toggle("hidden", activeTab !== "videos");
  if (customSectionPanel) customSectionPanel.classList.toggle("hidden", activeTab !== "sections");
  if (liveSection) liveSection.classList.toggle("hidden", activeTab !== "live");
  if (tabVideosBtn) tabVideosBtn.classList.toggle("secondary", activeTab !== "videos");
  if (tabSectionsBtn) tabSectionsBtn.classList.toggle("secondary", activeTab !== "sections");
  if (tabLiveBtn) tabLiveBtn.classList.toggle("secondary", activeTab !== "live");
  if (activeTab === "live") {
    loadLiveSettings();
  } else if (activeTab === "sections") {
    populateSectionCategorySelect();
    renderSecVideoPicker();
    renderSectionsList();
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

    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.className = "secondary";
    upBtn.textContent = "↑";
    upBtn.disabled = idx === 0;
    upBtn.title = "Move section up";
    upBtn.addEventListener("click", async () => {
      if (idx === 0) return;
      const orderIds = sections.map((s) => s.ID);
      [orderIds[idx - 1], orderIds[idx]] = [orderIds[idx], orderIds[idx - 1]];
      const { ok, data } = await apiRequest("./api/admin/sections/reorder", {
        method: "POST",
        body: JSON.stringify({ orderIds })
      });
      statusText.textContent = ok ? "Section order updated." : (data.message || "Reorder failed.");
      if (ok && Array.isArray(data.sections)) {
        cachedAdminLibrary.sections = data.sections;
        renderSectionsList();
      }
    });

    const downBtn = document.createElement("button");
    downBtn.type = "button";
    downBtn.className = "secondary";
    downBtn.textContent = "↓";
    downBtn.disabled = idx === sections.length - 1;
    downBtn.title = "Move section down";
    downBtn.addEventListener("click", async () => {
      if (idx >= sections.length - 1) return;
      const orderIds = sections.map((s) => s.ID);
      [orderIds[idx], orderIds[idx + 1]] = [orderIds[idx + 1], orderIds[idx]];
      const { ok, data } = await apiRequest("./api/admin/sections/reorder", {
        method: "POST",
        body: JSON.stringify({ orderIds })
      });
      statusText.textContent = ok ? "Section order updated." : (data.message || "Reorder failed.");
      if (ok && Array.isArray(data.sections)) {
        cachedAdminLibrary.sections = data.sections;
        renderSectionsList();
      }
    });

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

async function loadAdminItems(forceRefresh = false) {
  const { ok, data } = await apiRequest(forceRefresh ? "./api/admin/library?refresh=1" : "./api/admin/library");
  if (!ok || !data.success) return;
  cachedAdminLibrary = {
    videos: Array.isArray(data.videos) ? data.videos : [],
    sections: Array.isArray(data.sections) ? data.sections : []
  };
  renderLists();
  populateSectionCategorySelect();
  renderSecVideoPicker();
  renderSectionsList();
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

document.getElementById("tabVideosBtn")?.addEventListener("click", () => showAdminTab("videos"));
document.getElementById("tabSectionsBtn")?.addEventListener("click", () => showAdminTab("sections"));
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
