const form = document.getElementById("verifyForm");
const statusEl = document.getElementById("status");
const resultCard = document.getElementById("resultCard");
const resultDl = document.getElementById("resultDl");

function setStatus(msg, kind) {
  statusEl.textContent = msg || "";
  statusEl.classList.remove("error", "ok");
  if (kind) statusEl.classList.add(kind);
}

function renderStudent(student) {
  resultDl.innerHTML = "";
  const entries = [
    ["Full name", student.fullName],
    ["Email", student.email],
    ["Phone", student.phone],
    ["College", student.college],
    ["Department", student.department],
    ["Year", student.year],
    ["Registered at", new Date(student.registeredAt).toLocaleString()]
  ];
  for (const [k, v] of entries) {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v || "-";
    resultDl.appendChild(dt);
    resultDl.appendChild(dd);
  }
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  resultCard.classList.add("hidden");
  setStatus("Verifying…");

  const token = String(new FormData(form).get("token") || "").trim();
  if (!token) {
    setStatus("Token is required.", "error");
    return;
  }

  try {
    const res = await fetch(`/api/verify?token=${encodeURIComponent(token)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatus(data?.error || "Invalid token.", "error");
      return;
    }

    renderStudent(data.student);
    resultCard.classList.remove("hidden");
    setStatus("Valid token.", "ok");
  } catch {
    setStatus("Network error. Please try again.", "error");
  }
});

