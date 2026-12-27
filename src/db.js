"use strict";
/**
 * JSON-file storage (no native modules needed).
 * Everything is kept in memory and saved to DATA_DIR/shop.json after every change
 * using an atomic write (temp file → rename) so the file can’t be half-written.
 */
const fs = require("fs");
const path = require("path");
const { DEFAULT_ORDER_TYPES, DEFAULT_VOUCH_REACTIONS } = require("./theme");

// If a Railway Volume is attached, Railway tells us its real path — use it so a wrong DATA_DIR can’t cause data loss.
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.DATA_DIR || path.join(__dirname, "..", "data");
fs.mkdirSync(DATA_DIR, { recursive: true });
const FILE = path.join(DATA_DIR, "shop.json");
const EXISTED_AT_BOOT = fs.existsSync(FILE);

let store = { kv: {}, counters: {}, templates: {}, orders: [], vouches: [], giveaways: [], invites: [], seq: { orders: 0, vouches: 0, giveaways: 0 } };
try {
  if (fs.existsSync(FILE)) store = { ...store, ...JSON.parse(fs.readFileSync(FILE, "utf8")) };
} catch (e) {
  console.error("⚠️ shop.json could not be read, keeping a copy and starting fresh:", e.message);
  try { fs.copyFileSync(FILE, `${FILE}.corrupt-${Date.now()}`); } catch {}
}

store.giveaways = store.giveaways || [];
store.invites = store.invites || [];
store.seq = { orders: 0, vouches: 0, giveaways: 0, ...store.seq };

function save() {
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store));
  fs.renameSync(tmp, FILE);
}
const clone = (x) => (x == null ? null : structuredClone(x));

/* ───────────── key/value + config ───────────── */
const getKV = (k, d = null) => (k in store.kv ? clone(store.kv[k]) : d);
const setKV = (k, v) => { store.kv[k] = clone(v); save(); };
const delKV = (k) => { delete store.kv[k]; save(); };

const DEFAULTS = {
  categories: { opened: null, claimed: null, paid: null, done: null, reports: null },
  channels: { logs: null, vouch: null, tips: null, inviteLog: null },
  roles: { staff: [], admin: [], vouched: null, novouch: null },
  payment: { method: "GCash", name: null, number: null, qr: null },
  naming: {
    opened: "order-{user}-{num}",
    claimed: "processing-{user}-{num}",
    paid: "paid-{user}-{num}",
    done: "done-{user}-{num}",
    report: "report-{user}-{num}",
    refunded: "refunded-{user}-{num}",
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
  migrations: {},
  vouchGate: { enabled: true, since: null },
  manualVouch: { enabled: true },
  vouchReactions: DEFAULT_VOUCH_REACTIONS,
  closeDM: { enabled: true },
  communities: [], // Roblox communities for /eligible check: { id, name, days }
  texts: {},
  buttons: {},
  ui: { mode: "embed" },
};

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
function getCfg() {
  const stored = getKV("config", {});
  const out = structuredClone(DEFAULTS);
  for (const k of Object.keys(stored)) {
    const v = stored[k];
    if (isObj(v) && isObj(out[k])) {
      for (const kk of Object.keys(v)) {
        if (isObj(v[kk]) && isObj(out[k][kk])) Object.assign(out[k][kk], v[kk]);
        else out[k][kk] = v[kk];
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
const peek = (name) => (store.counters[name] || 0) + 1;
const bump = (name) => (store.counters[name] = peek(name));

/* ───────────── orders / tickets ───────────── */
const Orders = {
  byChannel: (id) => clone(store.orders.find((o) => o.channel_id === id)),
  byId: (id) => clone(store.orders.find((o) => o.id === id)),
  byNumber: (kind, n) => clone(store.orders.find((o) => o.kind === kind && o.number === n)),
  active: (userId, kind) =>
    clone([...store.orders].reverse().find((o) => o.user_id === userId && o.kind === kind && !o.closed && o.status !== "done" && o.status !== "refunded")),
  peek: (kind) => peek(kind),
  all: () => clone(store.orders),
  create(o) {
    const row = {
      id: ++store.seq.orders,
      kind: o.kind,
      number: bump(o.kind),
      channel_id: o.channel_id,
      user_id: o.user_id,
      username: o.username,
      type_id: o.type_id || null,
      type_label: o.type_label || null,
      header: o.header || null,
      form: clone(o.form || []),
      fields: [],
      robux: null,
      price: null,
      status: "open",
      closed: 0,
      claimed_by: null,
      claimed_at: null,
      verified_by: null,
      payment_ref: null,
      payment_msg_id: null,
      details_msg_id: null,
      confirm_msg_id: null,
      created_at: Date.now(),
      paid_at: null,
      done_at: null,
      vouched: 0,
    };
    store.orders.push(row);
    save();
    return clone(row);
  },
  update(id, patch) {
    const r = store.orders.find((o) => o.id === id);
    if (!r) return null;
    Object.assign(r, clone(patch));
    save();
    return clone(r);
  },
};

/* ───────────── embed templates ───────────── */
const Templates = {
  names: () => Object.keys(store.templates).sort(),
  get: (name) => clone(store.templates[name]),
  set: (name, data) => { store.templates[name] = clone(data); save(); },
  del: (name) => { const had = name in store.templates; delete store.templates[name]; save(); return had; },
};

/* ───────────── vouches ───────────── */
const Vouches = {
  count: () => store.vouches.length,
  byUser: (userId) => store.vouches.filter((v) => v.user_id === userId),
  has: (orderId) => store.vouches.some((v) => v.order_id === orderId),
  add(v) {
    if (Vouches.has(v.order_id)) throw new Error("duplicate vouch");
    const row = { id: ++store.seq.vouches, ...clone(v), message_id: null, created_at: Date.now() };
    store.vouches.push(row);
    save();
    return row.id;
  },
  byMessage: (messageId) => clone(store.vouches.find((v) => v.message_id === messageId)),
  update(id, patch) {
    const v = store.vouches.find((x) => x.id === id);
    if (!v) return null;
    Object.assign(v, clone(patch));
    save();
    return clone(v);
  },
  setMessage(id, messageId) {
    const v = store.vouches.find((x) => x.id === id);
    if (v) { v.message_id = messageId; save(); }
  },
  remove(id) {
    store.vouches = store.vouches.filter((v) => v.id !== id);
    save();
  },
};

/* ───────────── giveaways ───────────── */
const Giveaways = {
  create(g) {
    const row = { id: ++store.seq.giveaways, status: "running", entries: [], winner_ids: [], started_at: Date.now(), ...clone(g) };
    store.giveaways.push(row);
    save();
    return clone(row);
  },
  byId: (id) => clone(store.giveaways.find((g) => g.id === id)),
  all: () => clone(store.giveaways),
  running: () => clone(store.giveaways.filter((g) => g.status === "running")),
  update(id, patch) {
    const g = store.giveaways.find((x) => x.id === id);
    if (!g) return null;
    Object.assign(g, clone(patch));
    save();
    return clone(g);
  },
};

/* ───────────── invite tracker ───────────── */
const Invites = {
  upsertJoin({ user_id, tag, inviter_id, code }) {
    let r = store.invites.find((x) => x.user_id === user_id);
    if (r) Object.assign(r, { tag, inviter_id, code, joined_at: Date.now(), left_at: null });
    else store.invites.push((r = { user_id, tag, inviter_id, code, joined_at: Date.now(), left_at: null }));
    save();
    return clone(r);
  },
  markLeft(user_id) {
    const r = store.invites.find((x) => x.user_id === user_id);
    if (r && !r.left_at) { r.left_at = Date.now(); save(); }
    return clone(r);
  },
  legacy: () => store.kv.invite_legacy || {},
  setLegacy(map) { store.kv.invite_legacy = clone(map); save(); },
  rows: (inviterId) => clone(store.invites.filter((r) => r.inviter_id === inviterId)),
  codeCount: (code) => store.invites.filter((r) => r.code === code).length,
  /** total = tracked joins + joins from before tracking started; joined/left are tracked joins only */
  stats(inviterId) {
    const rows = store.invites.filter((r) => r.inviter_id === inviterId);
    const legacy = Invites.legacy()[inviterId] || 0;
    const left = rows.filter((r) => r.left_at).length;
    return { rows: clone(rows), legacy, total: rows.length + legacy, joined: rows.length - left, left };
  },
  leaderboard(limit = 10) {
    const ids = new Set([...store.invites.map((r) => r.inviter_id).filter(Boolean), ...Object.keys(Invites.legacy())]);
    return [...ids]
      .map((id) => ({ inviter_id: id, ...Invites.stats(id) }))
      .map(({ rows, ...x }) => x)
      .sort((a, b) => b.joined + b.legacy - (a.joined + a.legacy) || b.total - a.total)
      .slice(0, limit);
  },
};

/* ───────────── backup / restore / storage check ───────────── */
function exportData() {
  const out = structuredClone(store);
  const qr = out.kv?.config?.payment?.qr;
  if (qr && fs.existsSync(qr)) out._qr = { ext: path.extname(qr), b64: fs.readFileSync(qr).toString("base64") };
  return JSON.stringify(out);
}
function importData(obj) {
  if (!obj || typeof obj !== "object" || !obj.kv || !Array.isArray(obj.orders)) throw new Error("this doesn’t look like a shop backup");
  const qr = obj._qr;
  delete obj._qr;
  store = { kv: {}, counters: {}, templates: {}, orders: [], vouches: [], giveaways: [], invites: [], seq: { orders: 0, vouches: 0, giveaways: 0 }, ...obj };
  store.seq = { orders: 0, vouches: 0, giveaways: 0, ...store.seq };
  if (qr?.b64 && store.kv.config?.payment) {
    const p = path.join(DATA_DIR, `payment-qr${qr.ext || ".png"}`);
    fs.writeFileSync(p, Buffer.from(qr.b64, "base64"));
    store.kv.config.payment.qr = p;
  }
  save();
}
function storageInfo() {
  let mounted = null; // is DATA_DIR a real mounted volume? (Linux only)
  try {
    mounted = fs.readFileSync("/proc/mounts", "utf8").split("\n").some((l) => l.split(" ")[1] === path.resolve(DATA_DIR));
  } catch {}
  return { dir: path.resolve(DATA_DIR), fromEnv: !!process.env.DATA_DIR, volumeAttached: !!process.env.RAILWAY_VOLUME_MOUNT_PATH, mounted, existed: EXISTED_AT_BOOT, orders: store.orders.length, vouches: store.vouches.length };
}

module.exports = { Giveaways, Invites, exportData, importData, storageInfo, DATA_DIR, getKV, setKV, delKV, getCfg, setCfg, Orders, Templates, Vouches };
