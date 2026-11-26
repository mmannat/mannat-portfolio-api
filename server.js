import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import mongoSanitize from "express-mongo-sanitize";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import dotenv from "dotenv";
import crypto from "crypto";
import { Resend } from "resend";

dotenv.config();

const app = express();
app.set("trust proxy", 1);

const PORT = process.env.PORT || 3001;
const MONGODB_URI = process.env.MONGODB_URI;
// Prefer ALLOWED_ORIGIN; also accept legacy CORS_ORIGINS (comma-separated).
const ALLOWED_ORIGIN = [process.env.ALLOWED_ORIGIN, process.env.CORS_ORIGINS]
  .filter((v) => typeof v === "string" && v.trim())
  .join(",");
const ADMIN_TOKEN = (process.env.ADMIN_TOKEN || "").trim();
const SALT = (process.env.SALT || "").trim();
const RESEND_API_KEY = (process.env.RESEND_API_KEY || "").trim();
const NOTIFY_EMAIL = (process.env.NOTIFY_EMAIL || "").trim();

const resend = RESEND_API_KEY ? new Resend(RESEND_API_KEY) : null;

/** Normalize to scheme://host[:port] (strip quotes, paths, trailing slash). */
function normalizeOrigin(part) {
  const cleaned = String(part || "")
    .trim()
    .replace(/^['"]|['"]$/g, "");
  if (!cleaned) return "";
  try {
    return new URL(cleaned).origin;
  } catch {
    try {
      return new URL(`https://${cleaned}`).origin;
    } catch {
      return cleaned;
    }
  }
}

/** Comma-separated origins. Localhost ↔ 127.0.0.1 aliases share the same port. */
function buildAllowedOrigins(raw) {
  const set = new Set();
  for (const part of String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const origin = normalizeOrigin(part);
    if (!origin) continue;
    set.add(origin);
    try {
      const u = new URL(origin);
      if (u.hostname === "localhost") {
        const alt = new URL(origin);
        alt.hostname = "127.0.0.1";
        set.add(alt.origin);
      } else if (u.hostname === "127.0.0.1") {
        const alt = new URL(origin);
        alt.hostname = "localhost";
        set.add(alt.origin);
      }
    } catch {
      /* ignore */
    }
  }
  return set;
}

const allowedOrigins = buildAllowedOrigins(ALLOWED_ORIGIN);

if (!MONGODB_URI || !String(MONGODB_URI).trim()) {
  console.error("MONGODB_URI is not set.");
  process.exit(1);
}
if (!SALT) {
  console.error("SALT is not set.");
  process.exit(1);
}
if (allowedOrigins.size === 0) {
  console.error("ALLOWED_ORIGIN (or CORS_ORIGINS) is not set.");
  process.exit(1);
}

// Public JSON API consumed by GitHub Pages — allow cross-origin reads.
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

app.use(
  cors({
    origin(origin, cb) {
      // Non-browser clients (no Origin) are allowed; browsers must match an allowed origin.
      if (!origin) return cb(null, true);
      if (allowedOrigins.has(origin)) return cb(null, true);
      return cb(null, false);
    },
    credentials: true,
  })
);

app.use(express.json({ limit: "200kb" }));
app.use(cookieParser());

// Sanitize operator injection. Avoid reassigning Express 5's read-only req.query.
app.use((req, _res, next) => {
  if (req.body) mongoSanitize.sanitize(req.body);
  if (req.params) mongoSanitize.sanitize(req.params);
  if (req.query) mongoSanitize.sanitize(req.query);
  next();
});

const genericLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests" },
});

/** Strict limit for guestbook POSTs. */
const postLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests" },
});

/** Contact form: 3 submissions per hour per IP. */
const contactLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests" },
});

const visitPostLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests" },
});

/** Strict limiter for admin login attempts (failed tries only). */
const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests" },
  skipSuccessfulRequests: true,
});

/** Authenticated admin API usage. */
const adminApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests" },
});

app.use(genericLimiter);

if (ADMIN_TOKEN && ADMIN_TOKEN.length < 32) {
  console.warn(
    "ADMIN_TOKEN is shorter than 32 characters. Use a long random secret in production."
  );
}

// ------------------
// Mongo Schemas
// ------------------
const MessageSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, trim: true, maxlength: 120 },
    message: { type: String, required: true, trim: true, maxlength: 2000 },
  },
  { timestamps: true }
);

const Message = mongoose.model("Message", MessageSchema);

const GuestbookSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 24 },
    message: { type: String, trim: true, maxlength: 140, default: "" },
    drawing: { type: String, required: true },
    color: { type: String, default: "", maxlength: 16 },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    // Legacy soft-hide flag (migrated on boot).
    hidden: { type: Boolean, default: false },
    ipHash: { type: String, default: "" },
  },
  { timestamps: true }
);

GuestbookSchema.index({ status: 1, createdAt: -1 });

const Guestbook = mongoose.model("Guestbook", GuestbookSchema);

const VisitorSchema = new mongoose.Schema({
  visitorId: { type: String, required: true, unique: true, index: true },
  createdAt: { type: Date, default: Date.now },
});

const Visitor = mongoose.model("Visitor", VisitorSchema);

const CounterSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  total: { type: Number, default: 0 },
});

const Counter = mongoose.model("Counter", CounterSchema);

// ------------------
// Helpers
// ------------------
function clientIp(req) {
  const fwd = (req.headers["x-forwarded-for"] || "").toString().split(",")[0].trim();
  return fwd || req.ip || "";
}

function hashIp(ip) {
  if (!ip) return "";
  return crypto.createHmac("sha256", SALT).update(String(ip)).digest("hex");
}

/** Constant-time string compare via fixed-length digests (no length oracle). */
function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a ?? "")).digest();
  const hb = crypto.createHash("sha256").update(String(b ?? "")).digest();
  return crypto.timingSafeEqual(ha, hb);
}

const ADMIN_COOKIE = "gw_admin"; // legacy cookie name — cleared on login/logout, never trusted
const ADMIN_SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const cookieSecure =
  process.env.COOKIE_SECURE === "1" ||
  process.env.RENDER === "true" ||
  process.env.NODE_ENV === "production";

/** Active admin sessions (nonce → expiry). Logout revokes; process restart clears all. */
const activeAdminSessions = new Map();

function pruneAdminSessions(now = Date.now()) {
  for (const [nonce, exp] of activeAdminSessions) {
    if (exp <= now) activeAdminSessions.delete(nonce);
  }
}

function adminSessionSecret() {
  return `${ADMIN_TOKEN}|${SALT}|gw-admin-v1`;
}

function makeAdminSession() {
  pruneAdminSessions();
  const exp = Date.now() + ADMIN_SESSION_TTL_MS;
  const nonce = crypto.randomBytes(16).toString("hex");
  const payload = `${exp}.${nonce}`;
  const sig = crypto.createHmac("sha256", adminSessionSecret()).update(payload).digest("hex");
  activeAdminSessions.set(nonce, exp);
  return `${payload}.${sig}`;
}

function verifyAdminSession(session) {
  if (typeof session !== "string" || session.length < 40 || session.length > 200) return false;
  const parts = session.split(".");
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) {
    activeAdminSessions.delete(nonce);
    return false;
  }
  if (!/^[a-f0-9]{32}$/i.test(nonce) || !/^[a-f0-9]{64}$/i.test(sig)) return false;
  if (!activeAdminSessions.has(nonce)) return false;
  const payload = `${expStr}.${nonce}`;
  const expected = crypto.createHmac("sha256", adminSessionSecret()).update(payload).digest("hex");
  if (!safeEqual(sig, expected)) return false;
  return true;
}

function revokeAdminSession(session) {
  if (typeof session !== "string") return;
  const parts = session.split(".");
  if (parts.length === 3 && parts[1]) activeAdminSessions.delete(parts[1]);
}

/** Bearer-only — cookies are not accepted (blocks CSRF via SameSite=None cookies). */
function readAdminSession(req) {
  const auth = (req.headers.authorization || "").toString();
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return "";
}

function clearAdminCookie(res) {
  res.clearCookie(ADMIN_COOKIE, {
    httpOnly: true,
    secure: cookieSecure,
    sameSite: cookieSecure ? "none" : "lax",
    path: "/",
  });
}

/** Reject browser calls from disallowed Origins; allow non-browser (no Origin). */
function requireAllowedOrigin(req, res) {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (allowedOrigins.has(origin)) return true;
  res.status(403).json({ error: "Forbidden" });
  return false;
}

function requireAdmin(req, res) {
  if (!ADMIN_TOKEN) {
    res.status(503).json({ error: "Unavailable" });
    return false;
  }
  if (!requireAllowedOrigin(req, res)) return false;
  const session = readAdminSession(req);
  if (session && verifyAdminSession(session)) return true;
  res.status(401).json({ error: "Unauthorized" });
  return false;
}

const BANNED = ["fuck", "shit", "bitch", "asshole", "nigger", "faggot", "cunt", "retard"];
function hasBannedWords(text) {
  const t = (text || "").toLowerCase();
  return BANNED.some((w) => t.includes(w));
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COLOR_RE = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/;
const DRAWING_RE = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i;
const MAX_DRAWING_BYTES = 100 * 1024;

function looksLikeImage(buf, mime) {
  if (!buf || buf.length < 12) return false;
  if (mime === "png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mime === "jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "webp") {
    return (
      buf[0] === 0x52 &&
      buf[1] === 0x49 &&
      buf[2] === 0x46 &&
      buf[3] === 0x46 &&
      buf[8] === 0x57 &&
      buf[9] === 0x45 &&
      buf[10] === 0x42 &&
      buf[11] === 0x50
    );
  }
  return false;
}

/** Validate data-URL drawing; returns normalized data URL or null. */
function parseDrawing(dataUrl) {
  if (typeof dataUrl !== "string" || dataUrl.length > 200_000) return null;
  const m = dataUrl.match(DRAWING_RE);
  if (!m) return null;
  let mime = m[1].toLowerCase();
  if (mime === "jpg") mime = "jpeg";
  const b64 = m[2].replace(/\s/g, "");
  let buf;
  try {
    buf = Buffer.from(b64, "base64");
  } catch {
    return null;
  }
  if (!buf.length || buf.length > MAX_DRAWING_BYTES) return null;
  if (!looksLikeImage(buf, mime)) return null;
  return `data:image/${mime};base64,${b64}`;
}

function publicEntry(doc) {
  return {
    _id: doc._id,
    name: doc.name,
    message: doc.message,
    drawing: doc.drawing,
    color: doc.color,
    createdAt: doc.createdAt,
  };
}

function isLocalhostIp(ip) {
  const s = String(ip || "").replace("::ffff:", "").trim();
  return (
    !s ||
    s === "127.0.0.1" ||
    s === "::1" ||
    s === "localhost" ||
    s === "0:0:0:0:0:0:0:1"
  );
}

function isBotUa(ua) {
  return /bot|crawl|spider|slurp|facebookexternalhit|preview|curl|wget|python-requests|httpclient|headless|lighthouse|pingdom|uptimerobot|scrapy|axios\//i.test(
    String(ua || "")
  );
}

async function visitCounts() {
  const counter = await Counter.findOne({ key: "visits" }).lean();
  const uniqueVisitors = await Visitor.estimatedDocumentCount();
  return { totalVisits: counter?.total || 0, uniqueVisitors };
}

async function migrateLegacyGuestbook() {
  await Guestbook.updateMany(
    { status: { $exists: false }, hidden: { $ne: true } },
    { $set: { status: "approved" } }
  );
  await Guestbook.updateMany(
    { status: { $exists: false }, hidden: true },
    { $set: { status: "rejected" } }
  );
}

// ------------------
// Routes
// ------------------
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "portfolio-api" });
});

const CONTACT_NAME_MAX = 80;
const CONTACT_EMAIL_MAX = 120;
const CONTACT_MESSAGE_MAX = 2000;

/** Notify inbox via Resend. Never throws — save succeeds even if email fails. */
async function notifyContactMessage({ name, email, message }) {
  if (!resend || !NOTIFY_EMAIL) return;
  const replyTo = String(email).replace(/[\r\n]+/g, "");
  try {
    await resend.emails.send({
      from: "Portfolio <onboarding@resend.dev>",
      to: NOTIFY_EMAIL,
      replyTo,
      subject: "New message from your portfolio",
      text: `Name: ${name}\nEmail: ${email}\n\nMessage:\n${message}`,
    });
  } catch {
    // Email is best-effort; do not fail the request or log secrets.
  }
}

app.post("/api/messages", contactLimiter, async (req, res) => {
  try {
    const { website } = req.body || {};
    // Honeypot: bots that fill the hidden field are silently accepted (no write / no email).
    if (website) return res.status(201).json({ ok: true });

    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";

    if (
      !name ||
      name.length > CONTACT_NAME_MAX ||
      !email ||
      email.length > CONTACT_EMAIL_MAX ||
      !EMAIL_RE.test(email) ||
      !message ||
      message.length > CONTACT_MESSAGE_MAX
    ) {
      return res.status(400).json({ error: "Invalid request" });
    }

    const saved = await Message.create({ name, email, message });

    // After save — email failures must not crash or undo the save.
    await notifyContactMessage({ name, email, message });

    res.status(201).json({ ok: true, id: saved._id });
  } catch {
    res.status(500).json({ error: "Server error" });
  }
});

/** Public Guest Wall: approved entries only. */
app.get("/api/guestbook", async (req, res) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 120));
    if (!Number.isFinite(limit)) {
      return res.status(400).json({ error: "Invalid request" });
    }
    const entries = await Guestbook.find({ status: "approved" })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select("name message drawing color createdAt")
      .lean();
    res.json({ entries });
  } catch {
    res.status(500).json({ error: "Server error" });
  }
});

/** Admin auth: exchange ADMIN_TOKEN for a short-lived Bearer session (not ADMIN_TOKEN). */
app.post("/api/admin/login", adminLoginLimiter, (req, res) => {
  try {
    if (!requireAllowedOrigin(req, res)) return;
    if (!ADMIN_TOKEN) return res.status(503).json({ error: "Unavailable" });
    const token = typeof req.body?.token === "string" ? req.body.token : "";
    if (!token || token.length > 200 || !safeEqual(token, ADMIN_TOKEN)) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    const session = makeAdminSession();
    // Clear any legacy cookie — auth is Bearer-only to avoid cross-origin CSRF.
    clearAdminCookie(res);
    res.json({ ok: true, session, expiresInMs: ADMIN_SESSION_TTL_MS });
  } catch {
    res.status(500).json({ error: "Server error" });
  }
});

app.post("/api/admin/logout", adminApiLimiter, (req, res) => {
  revokeAdminSession(readAdminSession(req));
  clearAdminCookie(res);
  res.json({ ok: true });
});

app.get("/api/admin/session", adminApiLimiter, (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json({ ok: true });
});

/** Admin: list pending entries. */
app.get("/api/guestbook/pending", adminApiLimiter, async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const entries = await Guestbook.find({ status: "pending" })
      .sort({ createdAt: -1 })
      .limit(200)
      .select("name message drawing color createdAt status")
      .lean();
    res.json({ entries });
  } catch {
    res.status(500).json({ error: "Server error" });
  }
});

/** Admin: list approved entries (for moderation dashboard). */
app.get("/api/guestbook/approved", adminApiLimiter, async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    const entries = await Guestbook.find({ status: "approved" })
      .sort({ createdAt: -1 })
      .limit(200)
      .select("name message drawing color createdAt status")
      .lean();
    res.json({ entries });
  } catch {
    res.status(500).json({ error: "Server error" });
  }
});

/** Save a new doodle — starts as pending. */
app.post("/api/guestbook", postLimiter, async (req, res) => {
  try {
    const { name, message, drawing, color, website } = req.body || {};

    // Honeypot: bots that fill the hidden field are silently accepted (no write).
    if (website) return res.status(201).json({ ok: true });

    const n = typeof name === "string" ? name.trim() : "";
    if (!n || n.length > 24) {
      return res.status(400).json({ error: "Invalid request" });
    }

    const m = typeof message === "string" ? message.trim() : "";
    if (m.length > 140) {
      return res.status(400).json({ error: "Invalid request" });
    }

    if (hasBannedWords(n) || hasBannedWords(m)) {
      return res.status(400).json({ error: "Invalid request" });
    }

    const parsedDrawing = parseDrawing(drawing);
    if (!parsedDrawing) {
      return res.status(400).json({ error: "Invalid request" });
    }

    let safeColor = "";
    if (typeof color === "string" && color.trim()) {
      const c = color.trim().slice(0, 16);
      if (!COLOR_RE.test(c)) {
        return res.status(400).json({ error: "Invalid request" });
      }
      safeColor = c;
    }

    await Guestbook.create({
      name: n,
      message: m,
      drawing: parsedDrawing,
      color: safeColor,
      status: "pending",
      ipHash: hashIp(clientIp(req)),
    });

    // Do not return the drawing — pending until approved.
    res.status(201).json({ ok: true });
  } catch {
    res.status(500).json({ error: "Server error" });
  }
});

/** Admin: approve a pending entry. */
app.post("/api/guestbook/:id/approve", adminApiLimiter, async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: "Invalid request" });
    }
    const doc = await Guestbook.findOneAndUpdate(
      { _id: req.params.id, status: "pending" },
      { $set: { status: "approved", hidden: false } },
      { new: true }
    );
    if (!doc) return res.status(404).json({ error: "Invalid request" });
    res.json({ ok: true, entry: publicEntry(doc) });
  } catch {
    res.status(500).json({ error: "Server error" });
  }
});

/** Admin: edit name (and optional message) — API only, no public UI. */
app.patch("/api/guestbook/:id", adminApiLimiter, async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: "Invalid request" });
    }

    const updates = {};
    if (Object.prototype.hasOwnProperty.call(req.body || {}, "name")) {
      const n = typeof req.body.name === "string" ? req.body.name.trim() : "";
      if (!n || n.length > 24 || hasBannedWords(n)) {
        return res.status(400).json({ error: "Invalid request" });
      }
      updates.name = n;
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, "message")) {
      const m = typeof req.body.message === "string" ? req.body.message.trim() : "";
      if (m.length > 140 || hasBannedWords(m)) {
        return res.status(400).json({ error: "Invalid request" });
      }
      updates.message = m;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "Invalid request" });
    }

    const doc = await Guestbook.findOneAndUpdate(
      { _id: req.params.id, status: { $in: ["pending", "approved"] } },
      { $set: updates },
      { new: true }
    );
    if (!doc) return res.status(404).json({ error: "Invalid request" });
    res.json({
      ok: true,
      entry: {
        _id: doc._id,
        name: doc.name,
        message: doc.message,
        drawing: doc.drawing,
        color: doc.color,
        createdAt: doc.createdAt,
        status: doc.status,
      },
    });
  } catch {
    res.status(500).json({ error: "Server error" });
  }
});

/** Admin: hard-delete an entry. */
app.delete("/api/guestbook/:id", adminApiLimiter, async (req, res) => {
  try {
    if (!requireAdmin(req, res)) return;
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: "Invalid request" });
    }
    const doc = await Guestbook.findByIdAndDelete(req.params.id);
    if (!doc) return res.status(404).json({ error: "Invalid request" });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "Server error" });
  }
});

// ---- Visitor counter ----

app.post("/api/visits", visitPostLimiter, async (req, res) => {
  try {
    const ip = clientIp(req);
    const ua = req.headers["user-agent"] || "";
    const skip = isLocalhostIp(ip) || isBotUa(ua);

    if (skip) {
      return res.json({ ...(await visitCounts()), counted: false });
    }

    const visitorId =
      typeof req.body?.visitorId === "string" ? req.body.visitorId.trim().slice(0, 64) : "";
    if (visitorId && !/^[A-Za-z0-9_-]+$/.test(visitorId)) {
      return res.status(400).json({ error: "Invalid request" });
    }

    const counter = await Counter.findOneAndUpdate(
      { key: "visits" },
      { $inc: { total: 1 } },
      { new: true, upsert: true }
    );

    if (visitorId) {
      try {
        await Visitor.create({ visitorId });
      } catch {
        // duplicate visitorId -> already counted as unique
      }
    }

    const uniqueVisitors = await Visitor.estimatedDocumentCount();
    res.json({ totalVisits: counter.total, uniqueVisitors, counted: true });
  } catch {
    res.status(500).json({ error: "Server error" });
  }
});

app.get("/api/visits", async (_req, res) => {
  try {
    res.json(await visitCounts());
  } catch {
    res.status(500).json({ error: "Server error" });
  }
});

// Generic errors for body parser / unexpected failures (no stack traces to clients).
app.use((err, _req, res, _next) => {
  if (err?.type === "entity.too.large" || err?.status === 413 || err?.statusCode === 413) {
    return res.status(413).json({ error: "Invalid request" });
  }
  if (err?.status === 400 || err?.statusCode === 400) {
    return res.status(400).json({ error: "Invalid request" });
  }
  res.status(500).json({ error: "Server error" });
});

// ------------------
// Start
// ------------------
mongoose
  .connect(MONGODB_URI)
  .then(async () => {
    console.log("Connected to MongoDB");
    await migrateLegacyGuestbook();
    const host = process.env.LISTEN_HOST || "0.0.0.0";
    app.listen(PORT, host, () => {
      console.log(`Server listening on ${host}:${PORT}`);
    });
  })
  .catch(() => {
    console.error("MongoDB connection failed.");
    process.exit(1);
  });
