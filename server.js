const express = require("express");
const helmet = require("helmet");
const cookieSession = require("cookie-session");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN || "";
const BOT_USERNAME = (process.env.BOT_USERNAME || "").replace(/^@/, "");
const TARGET_USERNAME = (process.env.TARGET_USERNAME || "Aff_ffS").replace(/^@/, "").toLowerCase();
const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || "Zay3n1").replace(/^@/, "").toLowerCase();
const SESSION_SECRET = process.env.SESSION_SECRET || "development-only-change-this-secret";
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "events.json");

if (SESSION_SECRET.length < 32 && process.env.NODE_ENV === "production") {
  throw new Error("SESSION_SECRET must be at least 32 characters in production.");
}
if (process.env.NODE_ENV === "production" && (!BOT_TOKEN || !BOT_USERNAME)) {
  throw new Error("Set BOT_TOKEN and BOT_USERNAME in the production environment.");
}

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, JSON.stringify({ events: [] }, null, 2));

function readData() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); }
  catch { return { events: [] }; }
}
function writeData(data) {
  const temp = DATA_FILE + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(data, null, 2));
  fs.renameSync(temp, DATA_FILE);
}
function addEvent(event) {
  const data = readData();
  data.events.push({ id: crypto.randomUUID(), at: new Date().toISOString(), ...event });
  if (data.events.length > 5000) data.events = data.events.slice(-5000);
  writeData(data);
}

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "https://telegram.org"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "https:"],
      connectSrc: ["'self'"],
      frameSrc: ["https://oauth.telegram.org"]
    }
  }
}));
app.use(express.json({ limit: "20kb" }));
app.use(cookieSession({
  name: "site_session",
  keys: [SESSION_SECRET],
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  maxAge: 7 * 24 * 60 * 60 * 1000
}));

function verifyTelegramAuth(auth) {
  if (!BOT_TOKEN || !auth || typeof auth !== "object" || !auth.hash || !auth.id || !auth.auth_date) return false;
  const authDate = Number(auth.auth_date);
  if (!Number.isFinite(authDate) || Math.abs(Date.now() / 1000 - authDate) > 86400) return false;

  const checkString = Object.keys(auth)
    .filter(key => key !== "hash" && auth[key] !== undefined && auth[key] !== null)
    .sort()
    .map(key => `${key}=${auth[key]}`)
    .join("\n");

  const secretKey = crypto.createHash("sha256").update(BOT_TOKEN).digest();
  const expected = crypto.createHmac("sha256", secretKey).update(checkString).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(String(auth.hash), "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) return res.status(401).json({ error: "Требуется вход через Telegram." });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.session?.user || req.session.user.role !== "admin") {
    return res.status(403).json({ error: "Доступ запрещён." });
  }
  next();
}

app.get("/api/config", (req, res) => {
  res.json({ botUsername: BOT_USERNAME, configured: Boolean(BOT_TOKEN && BOT_USERNAME) });
});

app.post("/api/auth/telegram", (req, res) => {
  const auth = req.body;
  if (!verifyTelegramAuth(auth)) return res.status(401).json({ error: "Не удалось подтвердить аккаунт Telegram." });

  const username = String(auth.username || "").replace(/^@/, "").toLowerCase();
  let role = null;
  if (username && username === ADMIN_USERNAME) role = "admin";
  else if (username && username === TARGET_USERNAME) role = "visitor";
  if (!role) return res.status(403).json({ error: "Для этого аккаунта доступ не предусмотрен." });

  req.session.user = {
    id: String(auth.id),
    username,
    firstName: String(auth.first_name || ""),
    photoUrl: typeof auth.photo_url === "string" ? auth.photo_url : "",
    role
  };
  req.session.consent = false;
  res.json({ ok: true, role, user: req.session.user });
});

app.get("/api/me", (req, res) => {
  res.json({ user: req.session?.user || null, consent: Boolean(req.session?.consent) });
});

app.post("/api/consent", requireAuth, (req, res) => {
  if (req.body?.accepted !== true) {
    req.session.consent = false;
    return res.json({ ok: true, consent: false });
  }
  req.session.consent = true;
  addEvent({ type: "consent_given", actor: req.session.user.username, role: req.session.user.role });
  res.json({ ok: true, consent: true });
});

app.post("/api/event", requireAuth, (req, res) => {
  if (!req.session.consent) return res.status(403).json({ error: "Сначала необходимо дать согласие на запись действий." });
  const allowed = new Set(["page_view", "button_click", "reaction", "reply_submitted"]);
  const { type, detail } = req.body || {};
  if (!allowed.has(type)) return res.status(400).json({ error: "Недопустимое событие." });
  const safeDetail = typeof detail === "string" ? detail.slice(0, 2000) : "";
  addEvent({
    type,
    actor: req.session.user.username,
    role: req.session.user.role,
    detail: safeDetail
  });
  res.json({ ok: true });
});

app.get("/api/admin/events", requireAdmin, (req, res) => {
  const events = readData().events.slice().reverse();
  res.json({ events });
});

app.post("/api/logout", (req, res) => {
  req.session = null;
  res.json({ ok: true });
});

app.use(express.static(path.join(__dirname, "public")));
app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

app.listen(PORT, () => console.log(`Secret site listening on ${PORT}`));