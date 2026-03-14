const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const QRCode = require("qrcode");
const nodemailer = require("nodemailer");

const app = express();
const PORT = process.env.PORT ? Number(process.env.PORT) : 3001;

app.use(express.json({ limit: "256kb" }));
app.use(express.static(path.join(__dirname, "public")));

const UPI_VPA = String(process.env.UPI_VPA || "6202218621@airtel").trim(); // e.g. name@okicici
const UPI_PAYEE_NAME = String(process.env.UPI_PAYEE_NAME || "Abhisek Munda").trim();
const ADMIN_KEY = String(process.env.ADMIN_KEY || "Admin@123").trim();

// Default Gmail SMTP for local use.
// If you ever publish this code, REMOVE these hard-coded credentials
// and use environment variables instead.
const SMTP_HOST = String(process.env.SMTP_HOST || "smtp.gmail.com").trim();
const SMTP_PORT = process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : 587;
const SMTP_USER = String(process.env.SMTP_USER || "abhishekmunda221@gmail.com").trim();
const SMTP_PASS = String(process.env.SMTP_PASS || "ddsgzjzlbxzxnbgs").trim();
const SMTP_FROM = String(process.env.SMTP_FROM || SMTP_USER || "").trim();

const DATA_DIR = path.join(__dirname, "data");
const REG_FILE = path.join(DATA_DIR, "registrations.json");
const SESS_FILE = path.join(DATA_DIR, "payment-sessions.json");

function ensureDataFiles() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(REG_FILE)) fs.writeFileSync(REG_FILE, JSON.stringify({ registrations: [] }, null, 2));
  if (!fs.existsSync(SESS_FILE)) fs.writeFileSync(SESS_FILE, JSON.stringify({ sessions: [] }, null, 2));
}

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

function writeJsonAtomic(filePath, data) {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, filePath);
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function isValidPhone(phone) {
  const p = String(phone || "").replace(/\s+/g, "");
  return /^[0-9]{10}$/.test(p);
}

function requiredString(value, maxLen) {
  const v = String(value || "").trim();
  if (!v) return null;
  if (typeof maxLen === "number" && v.length > maxLen) return null;
  return v;
}

function isValidUtr(utr) {
  // UTR / reference numbers vary by bank/app; commonly 12+ digits.
  // Keep it strict enough to block garbage, but flexible enough for real UTRs.
  const u = String(utr || "").trim();
  return /^[0-9]{12,18}$/.test(u);
}

function generateToken() {
  // Short, human-friendly token with strong randomness.
  // Example: EVT-8F3K-2NQ7-6PDM
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // avoid O/0/I/1
  const bytes = crypto.randomBytes(12);
  let raw = "";
  for (let i = 0; i < bytes.length; i++) raw += alphabet[bytes[i] % alphabet.length];
  const a = raw.slice(0, 4);
  const b = raw.slice(4, 8);
  const c = raw.slice(8, 12);
  return `EVT-${a}-${b}-${c}`;
}

function createSessionId() {
  return crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString("hex");
}

function buildUpiLink({ vpa, payeeName, amountRupees, note, tr }) {
  // UPI deep link format used by most apps:
  // upi://pay?pa=<vpa>&pn=<name>&am=<amount>&cu=INR&tn=<note>&tr=<ref>
  const params = new URLSearchParams();
  params.set("pa", vpa);
  params.set("pn", payeeName);
  params.set("am", amountRupees.toFixed(2));
  params.set("cu", "INR");
  if (note) params.set("tn", note);
  if (tr) params.set("tr", tr);
  return `upi://pay?${params.toString()}`;
}

let mailer = null;
function getMailer() {
  if (mailer) return mailer;
  if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASS || !SMTP_FROM) {
    console.warn("SMTP not fully configured; emails will NOT be sent.");
    return null;
  }
  mailer = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS
    }
  });
  return mailer;
}

async function sendTokenEmail(student, token) {
  const transport = getMailer();
  if (!transport) return;
  const to = student.email;
  if (!to) return;

  const subject = "Your Event Registration Token";
  const lines = [
    `Hi ${student.fullName || "student"},`,
    "",
    "Thank you for registering. Your payment has been approved.",
    "",
    `Your unique token is: ${token}`,
    "",
    "Please keep this token safe – it will be used to verify your identity for the event.",
    "",
    "Regards,",
    "Event Team"
  ];

  try {
    await transport.sendMail({
      from: SMTP_FROM,
      to,
      subject,
      text: lines.join("\n")
    });
  } catch (err) {
    console.error("Failed to send token email:", err);
  }
}

ensureDataFiles();

app.get("/api/health", (_req, res) => res.json({ ok: true }));

function requireAdmin(req, res) {
  if (!ADMIN_KEY) {
    res.status(500).json({ error: "ADMIN_KEY is not configured on the server." });
    return false;
  }
  const key = String(req.header("x-admin-key") || "").trim();
  if (!key || key !== ADMIN_KEY) {
    res.status(401).json({ error: "Unauthorized." });
    return false;
  }
  return true;
}

// Generate UPI intent link for a session (used to render QR on payment page)
app.get("/api/upi/intent", (req, res) => {
  const sessionId = requiredString(req.query?.sessionId, 128);
  if (!sessionId) return res.status(400).json({ error: "sessionId is required." });
  if (!UPI_VPA) return res.status(500).json({ error: "UPI_VPA is not configured on the server." });

  const sessionsDb = readJson(SESS_FILE);
  const session = sessionsDb.sessions.find((s) => s.sessionId === sessionId);
  if (!session) return res.status(404).json({ error: "Payment session not found." });

  const amountRupees = 29;
  const tr = sessionId.replace(/-/g, "").slice(0, 18); // short reference
  const note = `Event fee ₹29 (${session.student.email})`;

  const upiLink = buildUpiLink({
    vpa: UPI_VPA,
    payeeName: UPI_PAYEE_NAME,
    amountRupees,
    note,
    tr
  });

  QRCode.toDataURL(upiLink, { errorCorrectionLevel: "M", margin: 1, width: 320 })
    .then((qrDataUrl) => {
      res.json({
        ok: true,
        sessionId,
        amount: amountRupees,
        currency: "INR",
        payee: { vpa: UPI_VPA, name: UPI_PAYEE_NAME },
        upiLink,
        qrDataUrl
      });
    })
    .catch(() => {
      // Even if QR generation fails, still return the link so payment can proceed.
      res.json({
        ok: true,
        sessionId,
        amount: amountRupees,
        currency: "INR",
        payee: { vpa: UPI_VPA, name: UPI_PAYEE_NAME },
        upiLink,
        qrDataUrl: null
      });
    });
});

// Step 1: create a payment session for a registration.
app.post("/api/payment/create", (req, res) => {
  const fullName = requiredString(req.body?.fullName, 80);
  const email = normalizeEmail(req.body?.email);
  const phone = String(req.body?.phone || "").trim();
  const college = requiredString(req.body?.college, 120);
  const department = requiredString(req.body?.department, 80);
  const year = requiredString(req.body?.year, 20);

  if (!fullName) return res.status(400).json({ error: "Full name is required." });
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Valid email is required." });
  if (!isValidPhone(phone)) return res.status(400).json({ error: "Valid 10-digit phone is required." });
  if (!college) return res.status(400).json({ error: "College is required." });
  if (!department) return res.status(400).json({ error: "Department is required." });
  if (!year) return res.status(400).json({ error: "Year is required." });

  const sessionsDb = readJson(SESS_FILE);
  const registrationsDb = readJson(REG_FILE);

  // Prevent duplicate issued tokens for the same email.
  const existing = registrationsDb.registrations.find((r) => r.email === email);
  if (existing) {
    return res.status(409).json({
      error: "This email is already registered.",
      token: existing.token,
      registeredAt: existing.registeredAt
    });
  }

  const sessionId = createSessionId();
  const now = new Date().toISOString();
  sessionsDb.sessions.push({
    sessionId,
    createdAt: now,
    amountPaise: 2900, // ₹29.00
    currency: "INR",
    status: "created",
    student: { fullName, email, phone, college, department, year }
  });
  writeJsonAtomic(SESS_FILE, sessionsDb);

  res.json({
    sessionId,
    amount: 29,
    currency: "INR",
    mode: "upi_qr",
    next: { type: "redirect", url: `/payment.html?sessionId=${encodeURIComponent(sessionId)}` }
  });
});

// Step 2: student submits UTR (does NOT issue token; waits for admin approval)
app.post("/api/payment/confirm", (req, res) => {
  const sessionId = requiredString(req.body?.sessionId, 128);
  if (!sessionId) return res.status(400).json({ error: "sessionId is required." });
  const utr = requiredString(req.body?.utr, 64);
  if (!utr) return res.status(400).json({ error: "UTR/reference number is required." });
  if (!isValidUtr(utr)) return res.status(400).json({ error: "UTR/reference number must be 12–18 digits." });

  const sessionsDb = readJson(SESS_FILE);
  const session = sessionsDb.sessions.find((s) => s.sessionId === sessionId);
  if (!session) return res.status(404).json({ error: "Payment session not found." });
  if (session.status === "paid") return res.json({ ok: true, status: "paid", token: session.token });

  // Block reusing the same UTR across sessions
  const utrUsed = sessionsDb.sessions.some((s) => s.utr === utr && s.sessionId !== sessionId);
  if (utrUsed) return res.status(409).json({ error: "This UTR is already used for another registration." });

  session.status = "utr_submitted";
  session.utr = utr;
  session.utrSubmittedAt = new Date().toISOString();
  writeJsonAtomic(SESS_FILE, sessionsDb);

  res.json({ ok: true, status: "pending" });
});

// Check payment status (student can poll until approved)
app.get("/api/payment/status", (req, res) => {
  const sessionId = requiredString(req.query?.sessionId, 128);
  if (!sessionId) return res.status(400).json({ error: "sessionId is required." });

  const sessionsDb = readJson(SESS_FILE);
  const session = sessionsDb.sessions.find((s) => s.sessionId === sessionId);
  if (!session) return res.status(404).json({ error: "Payment session not found." });

  if (session.status === "paid") return res.json({ ok: true, status: "paid", token: session.token });
  if (session.status === "utr_submitted") return res.json({ ok: true, status: "pending" });
  return res.json({ ok: true, status: "created" });
});

function issueTokenForSession(session, sessionsDb) {
  const registrationsDb = readJson(REG_FILE);
  const email = session.student.email;
  const existing = registrationsDb.registrations.find((r) => r.email === email);
  if (existing) {
    session.status = "paid";
    session.token = existing.token;
    session.paidAt = new Date().toISOString();
    writeJsonAtomic(SESS_FILE, sessionsDb);
    return existing.token;
  }

  let token = generateToken();
  const tokenSet = new Set(registrationsDb.registrations.map((r) => r.token));
  while (tokenSet.has(token)) token = generateToken();

  const now = new Date().toISOString();
  const record = {
    token,
    registeredAt: now,
    utr: session.utr,
    ...session.student
  };
  registrationsDb.registrations.push(record);
  writeJsonAtomic(REG_FILE, registrationsDb);

  session.status = "paid";
  session.token = token;
  session.paidAt = now;
  writeJsonAtomic(SESS_FILE, sessionsDb);

  // Fire-and-forget email (do not block approval or crash on error)
  sendTokenEmail(record, token).catch(() => {});

  return token;
}

// Admin: list pending UTR submissions
app.get("/api/admin/pending", (req, res) => {
  if (!requireAdmin(req, res)) return;
  const sessionsDb = readJson(SESS_FILE);
  const pending = sessionsDb.sessions
    .filter((s) => s.status === "utr_submitted")
    .map((s) => ({
      sessionId: s.sessionId,
      createdAt: s.createdAt,
      utr: s.utr,
      utrSubmittedAt: s.utrSubmittedAt,
      student: s.student
    }));
  res.json({ ok: true, pending });
});

// Admin: approve a payment session (after checking UTR in your UPI app/bank statement)
app.post("/api/admin/approve", (req, res) => {
  if (!requireAdmin(req, res)) return;
  const sessionId = requiredString(req.body?.sessionId, 128);
  if (!sessionId) return res.status(400).json({ error: "sessionId is required." });

  const sessionsDb = readJson(SESS_FILE);
  const session = sessionsDb.sessions.find((s) => s.sessionId === sessionId);
  if (!session) return res.status(404).json({ error: "Payment session not found." });
  if (session.status === "paid") return res.json({ ok: true, status: "paid", token: session.token });
  if (session.status !== "utr_submitted") return res.status(400).json({ error: "Session is not pending approval." });

  const token = issueTokenForSession(session, sessionsDb);
  res.json({ ok: true, status: "paid", token });
});

// Verify token (for identity/auth check)
app.get("/api/verify", (req, res) => {
  const token = requiredString(req.query?.token, 128);
  if (!token) return res.status(400).json({ error: "token is required" });

  const registrationsDb = readJson(REG_FILE);
  const student = registrationsDb.registrations.find((r) => r.token === token);
  if (!student) return res.status(404).json({ ok: false, error: "Invalid token." });

  res.json({
    ok: true,
    student: {
      fullName: student.fullName,
      email: student.email,
      phone: student.phone,
      college: student.college,
      department: student.department,
      year: student.year,
      registeredAt: student.registeredAt
    }
  });
});

// Export all registrations as CSV (for Excel)
app.get("/api/admin/registrations.csv", (_req, res) => {
  const db = readJson(REG_FILE);
  const rows = db.registrations || [];

  const headers = [
    "fullName",
    "email",
    "phone",
    "college",
    "department",
    "year",
    "utr",
    "token",
    "registeredAt"
  ];

  const escape = (value) => {
    const v = value == null ? "" : String(value);
    if (v.includes('"') || v.includes(",") || v.includes("\n")) {
      return `"${v.replace(/"/g, '""')}"`;
    }
    return v;
  };

  const lines = [];
  lines.push(headers.join(","));
  for (const r of rows) {
    lines.push(
      headers
        .map((h) => escape(r[h]))
        .join(",")
    );
  }

  const csv = lines.join("\r\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="registrations.csv"');
  res.send(csv);
});

// Fallback to the app
app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

