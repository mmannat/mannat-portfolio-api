import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import dotenv from "dotenv";

dotenv.config();

const app = express();

const DEFAULT_CORS_ORIGINS =
  "http://localhost:5173,http://127.0.0.1:5173,https://mmannat.github.io";

const allowedOrigins = (process.env.CORS_ORIGINS || DEFAULT_CORS_ORIGINS)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

function isLocalDevOrigin(origin) {
  try {
    const u = new URL(origin);
    return u.hostname === "localhost" || u.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      if (allowedOrigins.includes("*")) return cb(null, true);
      if (allowedOrigins.includes(origin)) return cb(null, true);
      if (isLocalDevOrigin(origin)) return cb(null, true);
      return cb(null, false);
    },
  })
);

app.use(express.json());

// ------------------
// Mongo Schemas
// ------------------
const MessageSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
  },
  { timestamps: true }
);

const Message = mongoose.model("Message", MessageSchema);

const TypingScoreSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 32 },
    duration: { type: Number, required: true },
    netWpm: { type: Number, required: true },
    grossWpm: { type: Number, required: true },
    accuracy: { type: Number, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

TypingScoreSchema.index({ duration: 1, netWpm: -1, accuracy: -1 });

const TypingScore = mongoose.model("TypingScore", TypingScoreSchema);

// ------------------
// Routes
// ------------------
app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "portfolio-api" });
});

app.post("/api/messages", async (req, res) => {
  try {
    const { name, email, message } = req.body;

    if (!name || !email || !message) {
      return res.status(400).json({ error: "All fields required" });
    }

    const saved = await Message.create({ name, email, message });

    res.status(201).json({ ok: true, id: saved._id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

/** Public leaderboard: top 5 for duration (30s), sorted netWpm desc, accuracy desc */
app.get("/api/typing-scores", async (req, res) => {
  try {
    const duration = Number(req.query.duration) || 30;
    if (duration !== 30) {
      return res.status(400).json({ error: "Only duration=30 is supported" });
    }

    const top = await TypingScore.find({ duration })
      .sort({ netWpm: -1, accuracy: -1 })
      .limit(5)
      .select("name netWpm grossWpm accuracy duration createdAt")
      .lean();

    const shaped = top.map((row, i) => ({
      rank: i + 1,
      _id: row._id,
      name: row.name,
      netWpm: row.netWpm,
      grossWpm: row.grossWpm,
      accuracy: row.accuracy,
      duration: row.duration,
      createdAt: row.createdAt,
    }));

    res.json({ top: shaped });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

/** Save a typing run; rejects invalid / zero scores */
app.post("/api/typing-scores", async (req, res) => {
  try {
    const { name, duration, netWpm, grossWpm, accuracy } = req.body;

    const n = typeof name === "string" ? name.trim() : "";
    if (!n || n.length > 32) {
      return res.status(400).json({ error: "Valid name required" });
    }

    const d = Number(duration);
    if (d !== 30) {
      return res.status(400).json({ error: "Only 30 second runs are accepted" });
    }

    const net = Number(netWpm);
    const gross = Number(grossWpm);
    const acc = Number(accuracy);

    if (!Number.isFinite(net) || !Number.isFinite(gross) || !Number.isFinite(acc)) {
      return res.status(400).json({ error: "Invalid numeric fields" });
    }

    if (net <= 0 || gross <= 0 || acc <= 0) {
      return res.status(400).json({ error: "Zero or negative scores are not saved" });
    }

    if (acc > 100 || gross > 400 || net > 400) {
      return res.status(400).json({ error: "Score out of plausible range" });
    }

    const doc = await TypingScore.create({
      name: n,
      duration: d,
      netWpm: Math.round(net),
      grossWpm: Math.round(gross),
      accuracy: Math.round(acc),
    });

    const top5 = await TypingScore.find({ duration: d })
      .sort({ netWpm: -1, accuracy: -1 })
      .limit(5)
      .select("_id")
      .lean();

    const inTop5 = top5.some((row) => String(row._id) === String(doc._id));

    res.status(201).json({ ok: true, id: doc._id, inTop5 });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// ------------------
// Start Server
// ------------------
const PORT = process.env.PORT || 3001;
const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI || !String(MONGODB_URI).trim()) {
  console.error("❌ MONGODB_URI is not set.");
  console.error("   Copy .env.example → .env and paste your Atlas connection string (see README).");
  process.exit(1);
}

mongoose
  .connect(MONGODB_URI)
  .then(() => {
    console.log("✅ Connected to MongoDB");
    const host = process.env.LISTEN_HOST || "0.0.0.0";
    app.listen(PORT, host, () => {
      console.log(`🚀 Server listening on ${host}:${PORT}`);
    });
  })
  .catch((err) => {
    console.error("❌ MongoDB connection failed:", err.message);
    process.exit(1);
  });
