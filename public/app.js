const statusEl = document.getElementById("status");
const form = document.getElementById("regForm");

function setStatus(msg, kind) {
  statusEl.textContent = msg || "";
  statusEl.classList.remove("error", "ok");
  if (kind) statusEl.classList.add(kind);
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  setStatus("Creating payment session…");

  const fd = new FormData(form);
  const payload = Object.fromEntries(fd.entries());
  payload.phone = String(payload.phone || "").replace(/\s+/g, "");

  try {
    const res = await fetch("/api/payment/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      if (res.status === 409 && data?.token) {
        setStatus(`Already registered. Token: ${data.token}`, "ok");
        return;
      }
      setStatus(data?.error || "Failed to create payment session.", "error");
      return;
    }

    setStatus("Redirecting to payment…", "ok");
    window.location.href = data?.next?.url || `/payment.html?sessionId=${encodeURIComponent(data.sessionId)}`;
  } catch {
    setStatus("Network error. Please try again.", "error");
  }
});

