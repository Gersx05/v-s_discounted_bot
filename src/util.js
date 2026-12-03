"use strict";
const {
  EmbedBuilder,
  PermissionFlagsBits,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require("discord.js");
const { getCfg } = require("./db");
const { SHOP, DEFAULT_TEXTS } = require("./theme");

const EPH = MessageFlags.Ephemeral;

/* ───────────── formatting ───────────── */
const pad = (n) => String(n).padStart(3, "0");
const php = (n) =>
  n == null || isNaN(n) ? "—" : `₱${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const rbx = (n) => (n == null || isNaN(n) ? "—" : `${Number(n).toLocaleString("en-US")} RBX`);
const sanitize = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20) || "user";
const isUrl = (s) => /^https?:\/\/\S+$/i.test(s || "");
const parseInt0 = (v) => {
  const n = parseInt(String(v).replace(/[^\d]/g, ""), 10);
  return Number.isFinite(n) ? n : null;
};
const parsePrice = (v) => {
  const n = parseFloat(String(v).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};
const validHex = (s) => /^#?[0-9a-f]{6}$/i.test(String(s || "").trim());
const parseColor = (s, fallback = 0x0b1739) =>
  validHex(s) ? parseInt(String(s).trim().replace("#", ""), 16) : fallback;
const hexOf = (n) => "#" + Number(n).toString(16).padStart(6, "0").toUpperCase();
const nl = (s) => String(s).replace(/\\n/g, "\n");
const logErr = (where, e) => console.error(`[${where}]`, e?.message || e);

/* ───────────── permissions ───────────── */
function isAdmin(member, cfg = getCfg()) {
  if (!member) return false;
  return (
    member.permissions.has(PermissionFlagsBits.Administrator) || member.roles.cache.some((r) => cfg.roles.admin.includes(r.id))
  );
}
function isStaff(member, cfg = getCfg()) {
  if (!member) return false;
  return isAdmin(member, cfg) || member.roles.cache.some((r) => cfg.roles.staff.includes(r.id));
}

/* ───────────── embeds ───────────── */
function themed({ accent = false, banner = false, thumb = true } = {}) {
  const t = getCfg().theme;
  const e = new EmbedBuilder().setColor(parseColor(accent ? t.accent : t.color));
  e.setFooter({ text: t.footer || SHOP, iconURL: isUrl(t.footerIcon) ? t.footerIcon : undefined });
  if (thumb && isUrl(t.thumbnail)) e.setThumbnail(t.thumbnail);
  if (banner && isUrl(t.banner)) e.setImage(t.banner);
  return e;
}
function getText(key, vars = {}) {
  const base = DEFAULT_TEXTS[key];
  const o = getCfg().texts[key] || {};
  // A line whose placeholder has no value (null) is dropped, e.g. "Game Name: {game}" on a Plus order.
  const sub = (s) =>
    String(s)
      .split("\n")
      .filter((line) => ![...line.matchAll(/\{(\w+)\}/g)].some((m) => vars[m[1]] === null))
      .join("\n")
      .replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : k === "shop" ? SHOP : m));
  return { title: sub(o.title ?? base.title), description: sub(o.description ?? base.description) };
}
function textEmbed(key, vars = {}, opts = {}) {
  const t = getText(key, vars);
  const e = themed(opts).setDescription(t.description || "\u200b");
  if (t.title) e.setTitle(t.title);
  return applyStyle(key, e);
}
/** Per-embed design overrides saved from /settings edit (color, thumbnail, banner, footer). */
function applyStyle(key, e) {
  const o = getCfg().texts[key] || {};
  if (validHex(o.color)) e.setColor(parseColor(o.color));
  if (o.thumbnail) e.setThumbnail(o.thumbnail.toLowerCase() === "none" ? null : o.thumbnail);
  if (o.image) e.setImage(o.image.toLowerCase() === "none" ? null : o.image);
  if (o.footer) e.setFooter(o.footer.toLowerCase() === "none" ? null : { text: o.footer, iconURL: isUrl(o.footerIcon) ? o.footerIcon : undefined });
  return e;
}
const errEmbed = (msg) => themed({ thumb: false }).setDescription(`⚠️ ${msg}`);
const okEmbed = (msg) => themed({ accent: true, thumb: false }).setDescription(`✦ ${msg}`);

/* ───────────── replies ───────────── */
async function notify(i, embed, extra = {}) {
  const payload = { embeds: [embed], flags: EPH, ...extra };
  if (i.deferred || i.replied) return i.followUp(payload);
  return i.reply(payload);
}
const deny = (i, msg) => notify(i, errEmbed(msg));
const success = (i, msg, extra) => notify(i, okEmbed(msg), extra);

/* ───────────── components ───────────── */
const btn = (id, label, style = ButtonStyle.Secondary, emoji, disabled = false) => {
  const b = new ButtonBuilder().setCustomId(id).setStyle(style).setDisabled(disabled);
  if (label) b.setLabel(label);
  if (emoji) b.setEmoji(emoji);
  return b;
};
const linkBtn = (label, url, emoji) => {
  const b = new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url);
  if (emoji) b.setEmoji(emoji);
  return b;
};
const row = (...c) => new ActionRowBuilder().addComponents(...c);

function modal(id, title, inputs) {
  const m = new ModalBuilder().setCustomId(id).setTitle(title.slice(0, 45));
  for (const x of inputs) {
    const t = new TextInputBuilder()
      .setCustomId(x.id)
      .setLabel(x.label.slice(0, 45))
      .setStyle(x.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(x.required !== false);
    if (x.ph) t.setPlaceholder(x.ph.slice(0, 100));
    if (x.max) t.setMaxLength(x.max);
    if (x.min) t.setMinLength(x.min);
    if (x.value) t.setValue(String(x.value).slice(0, x.max || 4000));
    m.addComponents(new ActionRowBuilder().addComponents(t));
  }
  return m;
}

/* One-at-a-time queue so ticket numbers are gap-free even when two people click at once */
let chain = Promise.resolve();
const withLock = (fn) => {
  const run = chain.then(() => fn());
  chain = run.catch(() => {});
  return run;
};

module.exports = {
  SHOP, EPH, pad, php, rbx, sanitize, isUrl, parseInt0, parsePrice, validHex, parseColor, hexOf, nl, logErr,
  isAdmin, isStaff, themed, getText, textEmbed, applyStyle, errEmbed, okEmbed, notify, deny, success,
  btn, linkBtn, row, modal, withLock, ButtonStyle,
};
