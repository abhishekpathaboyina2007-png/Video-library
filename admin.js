let adminToken = null;
let cachedAdminLibrary = { videos: [] };

const setupPanel = document.getElementById("setupPanel");
const loginPanel = document.getElementById("loginPanel");
const dashboard = document.getElementById("dashboard");
const statusText = document.getElementById("status");
const videoSection = document.getElementById("videoSection");

function setPanel(mode) {
  setupPanel.classList.toggle("hidden", mode !== "setup");
  loginPanel.classList.toggle("hidden", mode !== "login");
  dashboard.classList.toggle("hidden", mode !== "dashboard");
}

async function apiRequest(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };
  if (adminToken) {
    headers.Authorization = `Bearer ${adminToken}`;
  }
  const res = await fetch(path, { ...options, headers, cache: "no-store" });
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

document.getElementById("tabVideosBtn").addEventListener("click", () => {});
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
