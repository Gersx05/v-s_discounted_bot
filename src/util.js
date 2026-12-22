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
const D = require("discord.js");
const { SHOP, DEFAULT_TEXTS, DEFAULT_BUTTONS } = require("./theme");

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
  // an empty footer (set with /settings theme footer:none) means "no footer at all"
  if (t.footer !== "") e.setFooter({ text: t.footer ?? SHOP, iconURL: isUrl(t.footerIcon) ? t.footerIcon : undefined });
  if (thumb && isUrl(t.thumbnail)) e.setThumbnail(t.thumbnail);
  if (banner && isUrl(t.banner)) e.setImage(t.banner);
  return e;
}
/** The raw (un-substituted) template for an embed: saved edit, or the default. Old-style saved texts are upgraded. */
function templateOf(key) {
  const base = DEFAULT_TEXTS[key];
  const o = getCfg().texts[key] || {};
  let desc = o.description ?? base.description;
  // Texts saved before these embeds became templates: keep their wording and add the info lines back.
  const NEW_VARS = /\{(customer|item|robux|paid|feedback|accountname|accountnumber|total|orderid)\}/;
  if (o.description != null && !NEW_VARS.test(o.description)) {
    const parts = base.description.split("\n\n");
    if (key === "payment" || key === "paymentSubmitted") desc = `${o.description}\n\n${parts.slice(1).join("\n\n")}`;
    if (key === "vouchPost") desc = `${parts.slice(0, 1)[0]}\n\n**Transaction Proof:**\n${o.description}`;
  }
  // "{amount} RBX" would stamp RBX on payouts and typed vouches ("4500rs RBX"). {purchased} adds RBX only for Robux orders.
  if (key === "vouchPost") desc = desc.replace(/\{amount\}\s*RBX/gi, "{purchased}");
  return { title: o.title ?? base.title, description: desc };
}
function getText(key, vars = {}) {
  const t = templateOf(key);
  // A line whose placeholder has no value (null) is dropped, e.g. "Game Name: {game}" on a Plus order.
  const sub = (s) =>
    String(s)
      .split("\n")
      .filter((line) => ![...line.matchAll(/\{(\w+)\}/g)].some((m) => vars[m[1]] === null))
      .join("\n")
      .replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : k === "shop" ? SHOP : m));
  return { title: sub(t.title), description: sub(t.description) };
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


/* ───────────── customizable buttons ───────────── */
const EMOJI_RE = /^(?:<a?:\w{2,32}:\d{15,25}>|(?:\p{Extended_Pictographic}|\p{Regional_Indicator})[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D\u20E3\p{Regional_Indicator}]*)$/u;
const validEmoji = (s) => EMOJI_RE.test(String(s || "").trim());
const parseEmoji = (s) => {
  const m = /^<(a?):(\w+):(\d+)>$/.exec(String(s).trim());
  return m ? { animated: !!m[1], name: m[2], id: m[3] } : String(s).trim();
};
const BSTYLE = { primary: ButtonStyle.Primary, secondary: ButtonStyle.Secondary, success: ButtonStyle.Success, danger: ButtonStyle.Danger };
/** A button whose label / emoji / color can be changed from Discord with /settings button. */
function ubtn(key, customId, disabled = false, fb = {}) {
  const d = { ...DEFAULT_BUTTONS[key], ...fb, ...(getCfg().buttons?.[key] || {}) };
  const b = new ButtonBuilder().setCustomId(customId).setStyle(BSTYLE[d.style] || ButtonStyle.Secondary).setDisabled(disabled);
  const em = d.emoji && validEmoji(d.emoji) ? parseEmoji(d.emoji) : null;
  if (d.label) b.setLabel(String(d.label).slice(0, 80));
  if (em) b.setEmoji(em);
  if (!d.label && !em) b.setLabel("Button");
  return b;
}

/* ───────────── message layout: classic embeds OR container cards (Components V2) ───────────── */
const supportsV2 = () =>
  ["ContainerBuilder", "TextDisplayBuilder", "SeparatorBuilder", "MediaGalleryBuilder", "MediaGalleryItemBuilder", "SectionBuilder", "ThumbnailBuilder"].every((k) => typeof D[k] === "function") &&
  !!MessageFlags.IsComponentsV2;
const useV2 = () => supportsV2() && getCfg().ui?.mode === "container";

function toContainer(e, rows) {
  const j = e.toJSON ? e.toJSON() : e;
  const c = new D.ContainerBuilder();
  if (j.color != null) c.setAccentColor(j.color);
  const gallery = (url) => new D.MediaGalleryBuilder().addItems(new D.MediaGalleryItemBuilder().setURL(url));
  const img = j.image?.url;
  const attached = img && img.startsWith("attachment://");
  if (img && !attached) c.addMediaGalleryComponents(gallery(img)); // banners sit on top
  const lines = [];
  if (j.title) lines.push(`## ${j.title}`);
  if (j.description) lines.push(j.description);
  for (const f of j.fields || []) lines.push(`**${f.name}**\n${f.value}`);
  const td = new D.TextDisplayBuilder().setContent(lines.join("\n\n").slice(0, 3500) || "\u200b");
  if (j.thumbnail?.url)
    c.addSectionComponents(new D.SectionBuilder().addTextDisplayComponents(td).setThumbnailAccessory(new D.ThumbnailBuilder().setURL(j.thumbnail.url)));
  else c.addTextDisplayComponents(td);
  if (attached) c.addMediaGalleryComponents(gallery(img)); // QR / receipts sit below the text
  if (j.footer?.text) c.addTextDisplayComponents(new D.TextDisplayBuilder().setContent(`-# ${j.footer.text}`));
  if (rows.length) {
    c.addSeparatorComponents(new D.SeparatorBuilder().setDivider(true).setSpacing(D.SeparatorSpacingSize.Small));
    c.addActionRowComponents(...rows);
  }
  return c;
}

/** Turns embeds + button rows into a send/edit payload in the active layout mode. */
function pack(embeds, rows = [], o = {}) {
  const out = {};
  if (o.files?.length) out.files = o.files;
  const eph = o.ephemeral ? EPH : 0;
  if (!useV2()) {
    out.embeds = embeds;
    out.components = rows;
    if (o.content) out.content = o.content;
    if (eph) out.flags = eph;
    return out;
  }
  const comps = [];
  if (o.content) comps.push(new D.TextDisplayBuilder().setContent(o.content));
  embeds.forEach((e, idx) => comps.push(toContainer(e, idx === embeds.length - 1 ? rows : [])));
  if (!embeds.length) comps.push(...rows);
  out.components = comps;
  out.flags = eph | MessageFlags.IsComponentsV2;
  return out;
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
  isAdmin, isStaff, themed, getText, templateOf, textEmbed, applyStyle, errEmbed, okEmbed, notify, deny, success,
  btn, linkBtn, row, modal, withLock, ButtonStyle, ubtn, pack, validEmoji, supportsV2, useV2,
};
