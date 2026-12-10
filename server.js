const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const DATA_DIR = path.resolve(ROOT, "data");
const UPLOAD_DIR = path.resolve(ROOT, process.env.UPLOAD_DIR || "uploads");
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new Database(path.resolve(ROOT, process.env.DATABASE_FILE || "data/orphan-knowledge.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT NOT NULL UNIQUE COLLATE NOCASE,
 display_name TEXT NOT NULL,
 email TEXT NOT NULL UNIQUE COLLATE NOCASE,
 password_hash TEXT NOT NULL,
 bio TEXT DEFAULT '',
 avatar TEXT DEFAULT '',
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS active_sessions (
 user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 sid TEXT NOT NULL,
 updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS posts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 body TEXT NOT NULL,
 visibility TEXT NOT NULL DEFAULT 'public',
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS post_likes (
 post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY(post_id,user_id)
);
CREATE TABLE IF NOT EXISTS rooms (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 code TEXT NOT NULL UNIQUE,
 title TEXT NOT NULL,
 created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS room_members (
 room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY(room_id,user_id)
);
CREATE TABLE IF NOT EXISTS messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 body TEXT NOT NULL,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_id,id);
`);

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET must be set to a random value of at least 32 characters.");
  }
  console.warn("WARNING: Set SESSION_SECRET in .env before exposing this server publicly.");
}
const sessionMiddleware = session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: DATA_DIR }),
  secret: process.env.SESSION_SECRET || "development-only-secret-change-this-before-deploying",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 24 * 30
  }
});

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: false, limit: "2mb" }));
app.use(sessionMiddleware);
app.use(express.static(path.join(ROOT, "public")));
app.use("/uploads", express.static(UPLOAD_DIR, {
  setHeaders(res) { res.setHeader("X-Content-Type-Options", "nosniff"); }
}));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const writeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });
const io = new Server(server);
io.engine.use(sessionMiddleware);

function currentUser(req) {
  if (!req.session.userId) return null;
  return db.prepare("SELECT id,username,display_name,email,bio,avatar,created_at FROM users WHERE id=?").get(req.session.userId) || null;
}
function requireAuth(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: "Please sign in." });
  const active = db.prepare("SELECT sid FROM active_sessions WHERE user_id=?").get(user.id);
  if (!active || active.sid !== req.sessionID) {
    req.session.destroy(() => {});
    return res.status(401).json({ error: "This account was signed in on another device. This session has been ended." });
  }
  req.user = user;
  next();
}
function safeUser(row) {
  return { id: row.id, username: row.username, displayName: row.display_name, bio: row.bio || "", avatar: row.avatar || "", createdAt: row.created_at };
}
function roomForMember(code, userId) {
  return db.prepare(`SELECT r.* FROM rooms r JOIN room_members m ON m.room_id=r.id WHERE r.code=? AND m.user_id=?`).get(code, userId);
}

app.get("/api/health", (req, res) => res.json({ ok: true, service: "ORPHAN KNOWLEDGE", time: new Date().toISOString() }));

app.post("/api/auth/signup", authLimiter, async (req, res) => {
  const { username, displayName, email, password } = req.body || {};
  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username || "")) return res.status(400).json({ error: "Username must be 3–24 letters, numbers, or underscores." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || "")) return res.status(400).json({ error: "Enter a valid email address." });
  if (typeof password !== "string" || password.length < 10) return res.status(400).json({ error: "Password must be at least 10 characters." });
  if (typeof displayName !== "string" || displayName.trim().length < 1 || displayName.length > 60) return res.status(400).json({ error: "Display name is required (maximum 60 characters)." });
  try {
    const hash = await bcrypt.hash(password, 12);
    const info = db.prepare("INSERT INTO users(username,display_name,email,password_hash) VALUES(?,?,?,?)")
      .run(username, displayName.trim(), email.trim().toLowerCase(), hash);
    req.session.userId = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO active_sessions(user_id,sid) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET sid=excluded.sid,updated_at=CURRENT_TIMESTAMP")
      .run(req.session.userId, req.sessionID);
    res.json({ user: safeUser(currentUser(req)) });
  } catch (e) {
    if (String(e.message).includes("UNIQUE")) return res.status(409).json({ error: "That username or email is already registered." });
    console.error(e); res.status(500).json({ error: "Could not create account." });
  }
});

app.post("/api/auth/login", authLimiter, async (req, res) => {
  const { identity, password } = req.body || {};
  const row = db.prepare("SELECT * FROM users WHERE username=? COLLATE NOCASE OR email=? COLLATE NOCASE").get(identity || "", identity || "");
  if (!row || !(await bcrypt.compare(password || "", row.password_hash))) return res.status(401).json({ error: "Incorrect username/email or password." });
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "Could not start a secure session." });
    req.session.userId = row.id;
    db.prepare("INSERT INTO active_sessions(user_id,sid) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET sid=excluded.sid,updated_at=CURRENT_TIMESTAMP").run(row.id, req.sessionID);
    req.session.save(() => res.json({ user: safeUser(row) }));
  });
});

app.post("/api/auth/logout", requireAuth, (req, res) => {
  db.prepare("DELETE FROM active_sessions WHERE user_id=? AND sid=?").run(req.user.id, req.sessionID);
  req.session.destroy(() => res.json({ ok: true }));
});
app.get("/api/me", requireAuth, (req, res) => res.json({ user: safeUser(req.user) }));

app.get("/api/users", requireAuth, (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 40);
  if (q.length < 2) return res.json({ users: [] });
  const rows = db.prepare(`SELECT id,username,display_name,bio,avatar,created_at FROM users
    WHERE (username LIKE ? OR display_name LIKE ?) AND id<>? ORDER BY username LIMIT 50`)
    .all(`%${q}%`, `%${q}%`, req.user.id);
  res.json({ users: rows.map(safeUser) });
});

app.patch("/api/profile", requireAuth, writeLimiter, (req, res) => {
  const { displayName, bio } = req.body || {};
  if (typeof displayName !== "string" || displayName.trim().length < 1 || displayName.length > 60) return res.status(400).json({ error: "Display name must be 1–60 characters." });
  if (typeof bio !== "string" || bio.length > 500) return res.status(400).json({ error: "Bio must be 500 characters or fewer." });
  db.prepare("UPDATE users SET display_name=?,bio=? WHERE id=?").run(displayName.trim(), bio, req.user.id);
  res.json({ user: safeUser(currentUser(req)) });
});

app.get("/api/posts", requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT p.id,p.body,p.visibility,p.created_at,u.username,u.display_name,u.avatar,
    (SELECT COUNT(*) FROM post_likes l WHERE l.post_id=p.id) AS likes,
    EXISTS(SELECT 1 FROM post_likes l WHERE l.post_id=p.id AND l.user_id=?) AS liked
    FROM posts p JOIN users u ON u.id=p.user_id
    WHERE p.visibility='public' OR p.user_id=? ORDER BY p.id DESC LIMIT 100`).all(req.user.id, req.user.id);
  res.json({ posts: rows });
});
app.post("/api/posts", requireAuth, writeLimiter, (req, res) => {
  const { body, visibility = "public" } = req.body || {};
  if (typeof body !== "string" || !body.trim() || body.length > 100000) return res.status(400).json({ error: "Post must contain 1–100,000 characters." });
  if (!["public", "private"].includes(visibility)) return res.status(400).json({ error: "Unsupported visibility." });
  const info = db.prepare("INSERT INTO posts(user_id,body,visibility) VALUES(?,?,?)").run(req.user.id, body.trim(), visibility);
  io.emit("feed:changed", { postId: Number(info.lastInsertRowid) });
  res.json({ id: Number(info.lastInsertRowid) });
});
app.post("/api/posts/:id/like", requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const exists = db.prepare("SELECT 1 FROM post_likes WHERE post_id=? AND user_id=?").get(id, req.user.id);
  if (exists) db.prepare("DELETE FROM post_likes WHERE post_id=? AND user_id=?").run(id, req.user.id);
  else db.prepare("INSERT OR IGNORE INTO post_likes(post_id,user_id) VALUES(?,?)").run(id, req.user.id);
  const count = db.prepare("SELECT COUNT(*) n FROM post_likes WHERE post_id=?").get(id).n;
  io.emit("feed:changed", { postId: id });
  res.json({ liked: !exists, likes: count });
});

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).slice(0, 12))
});
const upload = multer({
  storage,
  limits: { fileSize: Math.max(1, Number(process.env.MAX_UPLOAD_MB || 100)) * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const allowed = /^(image\/|video\/|audio\/|text\/|application\/pdf$|application\/zip$|application\/vnd\.|application\/msword$)/i;
    cb(null, allowed.test(file.mimetype));
  }
});
app.post("/api/upload", requireAuth, (req, res) => {
  upload.single("file")(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "File exceeds configured upload limit." : err.message || "Upload failed." });
    if (!req.file) return res.status(400).json({ error: "Choose a supported file." });
    res.json({ url: `/uploads/${req.file.filename}`, name: req.file.originalname, size: req.file.size, type: req.file.mimetype });
  });
});

app.post("/api/rooms", requireAuth, (req, res) => {
  const title = String(req.body.title || "Open room").trim().slice(0, 80);
  const code = crypto.randomBytes(5).toString("base64url").toUpperCase();
  const info = db.prepare("INSERT INTO rooms(code,title,created_by) VALUES(?,?,?)").run(code, title, req.user.id);
  db.prepare("INSERT INTO room_members(room_id,user_id) VALUES(?,?)").run(info.lastInsertRowid, req.user.id);
  res.json({ code, title });
});
app.post("/api/rooms/join", requireAuth, (req, res) => {
  const code = String(req.body.code || "").trim().toUpperCase();
  const room = db.prepare("SELECT * FROM rooms WHERE code=?").get(code);
  if (!room) return res.status(404).json({ error: "Invitation code not found." });
  db.prepare("INSERT OR IGNORE INTO room_members(room_id,user_id) VALUES(?,?)").run(room.id, req.user.id);
  res.json({ code: room.code, title: room.title });
});
app.get("/api/rooms/:code/messages", requireAuth, (req, res) => {
  const room = roomForMember(req.params.code.toUpperCase(), req.user.id);
  if (!room) return res.status(403).json({ error: "Join this room with its invitation code first." });
  const messages = db.prepare(`SELECT m.id,m.body,m.created_at,u.username,u.display_name
    FROM messages m JOIN users u ON u.id=m.user_id WHERE m.room_id=? ORDER BY m.id DESC LIMIT 100`).all(room.id).reverse();
  res.json({ room: { code: room.code, title: room.title }, messages });
});

io.use((socket, next) => {
  const sess = socket.request.session;
  if (!sess || !sess.userId) return next(new Error("Sign in required"));
  const active = db.prepare("SELECT sid FROM active_sessions WHERE user_id=?").get(sess.userId);
  if (!active || active.sid !== socket.request.sessionID) return next(new Error("Session replaced on another device"));
  socket.userId = sess.userId;
  next();
});
io.on("connection", socket => {
  socket.on("room:join", code => {
    const room = roomForMember(String(code || "").toUpperCase(), socket.userId);
    if (room) socket.join(room.code);
  });
  socket.on("room:message", payload => {
    const code = String(payload?.code || "").toUpperCase();
    const body = String(payload?.body || "").trim();
    const room = roomForMember(code, socket.userId);
    if (!room || !body || body.length > 5000) return;
    const info = db.prepare("INSERT INTO messages(room_id,user_id,body) VALUES(?,?,?)").run(room.id, socket.userId, body);
    const user = db.prepare("SELECT username,display_name FROM users WHERE id=?").get(socket.userId);
    io.to(code).emit("room:message", { id: Number(info.lastInsertRowid), body, username: user.username, displayName: user.display_name, createdAt: new Date().toISOString() });
  });
});

app.use("/api", (err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Unexpected server error." });
});
app.get("*", (req, res) => res.sendFile(path.join(ROOT, "public", "index.html")));

server.listen(PORT, () => console.log(`ORPHAN KNOWLEDGE running on port ${PORT}`));
