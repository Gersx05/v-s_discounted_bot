"use strict";
const Database = require("better-sqlite3");
const fs = require("fs");
const path = require("path");
const { DEFAULT_ORDER_TYPES } = require("./theme");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, "shop.db"));
db.pragma("journal_mode = WAL");

db.exec(`
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS templates (name TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'order',
  number INTEGER NOT NULL,
  channel_id TEXT UNIQUE,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  type_id TEXT,
  type_label TEXT,
  header TEXT,
  form TEXT NOT NULL DEFAULT '[]',
  fields TEXT NOT NULL DEFAULT '[]',
  robux INTEGER,
  price REAL,
  status TEXT NOT NULL DEFAULT 'open',
  closed INTEGER NOT NULL DEFAULT 0,
  claimed_by TEXT,
  claimed_at INTEGER,
  verified_by TEXT,
  payment_ref TEXT,
  payment_msg_id TEXT,
  details_msg_id TEXT,
  confirm_msg_id TEXT,
  created_at INTEGER,
  paid_at INTEGER,
  done_at INTEGER,
  vouched INTEGER NOT NULL DEFAULT 0,
  UNIQUE(kind, number)
);
CREATE TABLE IF NOT EXISTS vouches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER UNIQUE NOT NULL,
  user_id TEXT NOT NULL,
  rating INTEGER,
  feedback TEXT,
  message_id TEXT,
  created_at INTEGER
);
`);

/* ───────────── key/value + config ───────────── */
const getKV = (k, d = null) => {
  const r = db.prepare("SELECT value FROM kv WHERE key=?").get(k);
  return r ? JSON.parse(r.value) : d;
};
const setKV = (k, v) =>
  db
    .prepare("INSERT INTO kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(k, JSON.stringify(v));
const delKV = (k) => db.prepare("DELETE FROM kv WHERE key=?").run(k);

const DEFAULTS = {
  categories: { opened: null, claimed: null, paid: null, done: null, reports: null },
  channels: { logs: null, vouch: null },
  roles: { staff: [], admin: [] },
  payment: { method: "GCash", name: null, number: null, qr: null },
  naming: {
    opened: "order-{user}-{num}",
    claimed: "processing-{user}-{num}",
    paid: "paid-{user}-{num}",
    done: "done-{user}-{num}",
    report: "report-{user}-{num}",
  },
  theme: {
    color: "#0B1739",
    accent: "#87CEFA",
    footer: "☾ V’s Discounted ・ ♐ Sagittarius",
    footerIcon: "",
    thumbnail: "",
    banner: "",
  },
  panel: {
    orders: { label: "Orders", emoji: "🛒" },
    reports: { label: "Reports", emoji: "📋" },
  },
  orderTypes: DEFAULT_ORDER_TYPES,
  vouchOffset: 0,
  texts: {},
};

function getCfg() {
  const stored = getKV("config", {});
  const out = structuredClone(DEFAULTS);
  for (const k of Object.keys(stored)) {
    const v = stored[k];
    if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) {
      for (const kk of Object.keys(v)) {
        const vv = v[kk];
        if (vv && typeof vv === "object" && !Array.isArray(vv) && out[k][kk] && typeof out[k][kk] === "object" && !Array.isArray(out[k][kk]))
          Object.assign(out[k][kk], vv);
        else out[k][kk] = vv;
      }
    } else out[k] = v;
  }
  return out;
}
function setCfg(mutator) {
  const cfg = getCfg();
  mutator(cfg);
  setKV("config", cfg);
  return cfg;
}

/* ───────────── counters (permanent, gap-free numbering) ───────────── */
const peek = (name) => (db.prepare("SELECT value FROM counters WHERE name=?").get(name)?.value || 0) + 1;
const bump = db.transaction((name) => {
  const n = peek(name);
  db.prepare("INSERT INTO counters(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value").run(name, n);
  return n;
});

/* ───────────── orders / tickets ───────────── */
const hyd = (r) => (r ? { ...r, fields: JSON.parse(r.fields || "[]"), form: JSON.parse(r.form || "[]") } : null);

const Orders = {
  byChannel: (id) => hyd(db.prepare("SELECT * FROM orders WHERE channel_id=?").get(id)),
  byId: (id) => hyd(db.prepare("SELECT * FROM orders WHERE id=?").get(id)),
  byNumber: (kind, n) => hyd(db.prepare("SELECT * FROM orders WHERE kind=? AND number=?").get(kind, n)),
  active: (userId, kind) =>
    hyd(
      db
        .prepare("SELECT * FROM orders WHERE user_id=? AND kind=? AND closed=0 AND status!='done' ORDER BY id DESC LIMIT 1")
        .get(userId, kind)
    ),
  peek: (kind) => peek(kind),
  create(o) {
    const tx = db.transaction(() => {
      const number = bump(o.kind);
      const info = db
        .prepare(
          `INSERT INTO orders(kind,number,channel_id,user_id,username,type_id,type_label,header,form,status,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,'open',?)`
        )
        .run(o.kind, number, o.channel_id, o.user_id, o.username, o.type_id || null, o.type_label || null, o.header || null, JSON.stringify(o.form || []), Date.now());
      return info.lastInsertRowid;
    });
    return Orders.byId(tx());
  },
  update(id, patch) {
    const keys = Object.keys(patch);
    if (!keys.length) return Orders.byId(id);
    const vals = keys.map((k) => (k === "fields" || k === "form" ? JSON.stringify(patch[k]) : patch[k]));
    db.prepare(`UPDATE orders SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`).run(...vals, id);
    return Orders.byId(id);
  },
};

module.exports = { db, DATA_DIR, getKV, setKV, delKV, getCfg, setCfg, Orders };
