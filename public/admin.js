const statusEl = document.getElementById("adminStatus");
const pendingBody = document.getElementById("pendingBody");
const refreshBtn = document.getElementById("refreshBtn");
const setKeyBtn = document.getElementById("setKeyBtn");

function setStatus(msg, kind) {
  statusEl.textContent = msg || "";
  statusEl.classList.remove("error", "ok");
  if (kind) statusEl.classList.add(kind);
}

function getAdminKey() {
  return localStorage.getItem("ADMIN_KEY") || "";
}

function ensureAdminKey() {
  let key = getAdminKey();
  if (!key) {
    key = window.prompt("Enter ADMIN_KEY (only you should know this):") || "";
    key = key.trim();
    if (!key) {
      setStatus("Admin key is required to manage approvals.", "error");
      return null;
    }
    localStorage.setItem("ADMIN_KEY", key);
  }
  return key;
}

async function loadPending() {
  const key = ensureAdminKey();
  if (!key) return;
  setStatus("Loading pending payments…");
  pendingBody.innerHTML = "";

  try {
    const res = await fetch("/api/admin/pending", {
      headers: { "x-admin-key": key }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatus(data?.error || "Failed to load pending list.", "error");
      if (res.status === 401) {
        localStorage.removeItem("ADMIN_KEY");
      }
      return;
    }

    const list = data.pending || [];
    if (!list.length) {
      pendingBody.innerHTML = '<tr><td colspan="8" class="muted">No pending payments.</td></tr>';
      setStatus("No pending payments.", "ok");
      return;
    }

    const rows = [];
    for (const item of list) {
      const s = item.student || {};
      const created = item.createdAt ? new Date(item.createdAt).toLocaleString() : "-";
      const utrSub = item.utrSubmittedAt ? new Date(item.utrSubmittedAt).toLocaleString() : "-";
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${s.fullName || "-"}</td>
        <td>${s.email || "-"}</td>
        <td>${s.phone || "-"}</td>
        <td>${(s.college || "-")}<br/><span class="muted">${s.department || "-"} • ${s.year || "-"}</span></td>
        <td><code>${item.utr || "-"}</code></td>
        <td>${created}</td>
        <td>${utrSub}</td>
        <td>
          <button class="btn ghost btn-approve" data-session="${item.sessionId}">Approve</button>
        </td>
      `;
      rows.push(tr);
    }
    rows.forEach((r) => pendingBody.appendChild(r));
    setStatus(`Loaded ${rows.length} pending payment(s).`, "ok");
  } catch {
    setStatus("Network error while loading pending payments.", "error");
  }
}

async function approveSession(sessionId, buttonEl) {
  const key = ensureAdminKey();
  if (!key) return;
  const ok = window.confirm("Approve this payment and issue token?");
  if (!ok) return;

  buttonEl.disabled = true;
  buttonEl.textContent = "Approving…";

  try {
    const res = await fetch("/api/admin/approve", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-key": key
      },
      body: JSON.stringify({ sessionId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatus(data?.error || "Approve failed.", "error");
      if (res.status === 401) {
        localStorage.removeItem("ADMIN_KEY");
      }
      buttonEl.disabled = false;
      buttonEl.textContent = "Approve";
      return;
    }

    setStatus(`Approved. Token: ${data.token}`, "ok");
    await loadPending();
  } catch {
    setStatus("Network error while approving.", "error");
    buttonEl.disabled = false;
    buttonEl.textContent = "Approve";
  }
}

refreshBtn.addEventListener("click", () => {
  loadPending();
});

setKeyBtn.addEventListener("click", () => {
  localStorage.removeItem("ADMIN_KEY");
  ensureAdminKey();
  loadPending();
});

pendingBody.addEventListener("click", (e) => {
  const target = e.target;
  if (target && target.classList.contains("btn-approve")) {
    const sessionId = target.getAttribute("data-session");
    if (sessionId) approveSession(sessionId, target);
  }
});

// Initial load
loadPending();

