const statusEl = document.getElementById("status");
const paidCheck = document.getElementById("paidCheck");
const confirmBtn = document.getElementById("confirmBtn");
const tokenCard = document.getElementById("tokenCard");
const tokenValue = document.getElementById("tokenValue");
const copyBtn = document.getElementById("copyBtn");
const qrEl = document.getElementById("qr");
const upiMetaEl = document.getElementById("upiMeta");
const upiLinkBtn = document.getElementById("upiLinkBtn");
const utrInput = document.getElementById("utrInput");

let upiLink = "";

function setStatus(msg, kind) {
  statusEl.textContent = msg || "";
  statusEl.classList.remove("error", "ok");
  if (kind) statusEl.classList.add(kind);
}

function getSessionId() {
  const url = new URL(window.location.href);
  return url.searchParams.get("sessionId") || "";
}

paidCheck.addEventListener("change", () => {
  confirmBtn.disabled = !paidCheck.checked || !(utrInput.value || "").trim();
});

utrInput.addEventListener("input", () => {
  confirmBtn.disabled = !paidCheck.checked || !(utrInput.value || "").trim();
});

async function loadUpiIntent() {
  const sessionId = getSessionId();
  if (!sessionId) {
    setStatus("Missing sessionId. Please start from the registration page.", "error");
    return;
  }

  setStatus("Loading UPI QR…");
  try {
    const res = await fetch(`/api/upi/intent?sessionId=${encodeURIComponent(sessionId)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatus(data?.error || "Failed to load UPI details.", "error");
      return;
    }

    upiLink = data.upiLink;
    upiMetaEl.textContent = `Pay to ${data.payee.name} (${data.payee.vpa}) • Amount ₹${data.amount}`;
    upiLinkBtn.href = upiLink;

    // Render QR from server-generated data URL (no external internet needed)
    qrEl.innerHTML = "";
    const img = document.createElement("img");
    img.src = data.qrDataUrl || "";
    img.alt = "UPI QR for payment";
    img.width = 220;
    img.height = 220;
    img.onerror = () => {
      qrEl.innerHTML = "";
      const txt = document.createElement("div");
      txt.className = "muted";
      txt.textContent = "QR image could not be loaded. Use the UPI link below:";
      const code = document.createElement("code");
      code.style.wordBreak = "break-all";
      code.textContent = upiLink;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn ghost";
      btn.textContent = "Copy UPI link";
      btn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(upiLink);
          btn.textContent = "Copied";
          setTimeout(() => (btn.textContent = "Copy UPI link"), 900);
        } catch {
          const ta = document.createElement("textarea");
          ta.value = upiLink;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
        }
      };
      qrEl.appendChild(txt);
      qrEl.appendChild(code);
      qrEl.appendChild(btn);
      setStatus("QR image failed to load. Use/copy the UPI link instead.", "error");
    };
    if (data.qrDataUrl) {
      qrEl.appendChild(img);
    } else {
      img.onerror();
    }

    setStatus("Scan QR and pay. Then enter UTR to get token.");
  } catch {
    setStatus("Network error while loading UPI QR.", "error");
  }
}

confirmBtn.addEventListener("click", async () => {
  const sessionId = getSessionId();
  if (!sessionId) {
    setStatus("Missing sessionId. Please start from the registration page.", "error");
    return;
  }
  const utr = (utrInput.value || "").trim();
  if (!utr) {
    setStatus("Please enter UTR / Reference No.", "error");
    return;
  }

  confirmBtn.disabled = true;
  setStatus("Submitting UTR for verification…");

  try {
    const res = await fetch("/api/payment/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, utr })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      confirmBtn.disabled = false;
      setStatus(data?.error || "Payment confirmation failed.", "error");
      return;
    }

    setStatus("UTR submitted. Redirecting to thank you page…", "ok");
    setTimeout(() => {
      window.location.href = "/thankyou.html";
    }, 800);
  } catch {
    confirmBtn.disabled = false;
    setStatus("Network error. Please try again.", "error");
  }
});

loadUpiIntent();

copyBtn.addEventListener("click", async () => {
  const t = tokenValue.textContent || "";
  if (!t) return;
  try {
    await navigator.clipboard.writeText(t);
    copyBtn.textContent = "Copied";
    setTimeout(() => (copyBtn.textContent = "Copy"), 900);
  } catch {
    // fallback
    const ta = document.createElement("textarea");
    ta.value = t;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }
});

