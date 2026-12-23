"use strict";
const path = require("path");
const D = require("discord.js");
const { AttachmentBuilder } = D;
const { getCfg, Orders, Vouches } = require("../db");
const U = require("../util");
const C = require("../core");
const { EPH, pad, php, rbx, themed, getText, errEmbed, okEmbed, deny, linkBtn, row, modal, logErr, isAdmin } = U;

// Newer discord.js lets one pop-up hold the feedback box AND a photo upload.
const FILE_MODAL =
  typeof D.LabelBuilder === "function" && typeof D.FileUploadBuilder === "function" &&
  typeof D.ModalSubmitFields?.prototype?.getUploadedFiles === "function";

const MAX_PHOTOS = 4;
const isImg = (a) => (a.contentType || "").startsWith("image/");
const collectors = new Map();
const busy = new Set();

const vouchable = (userId) => Orders.all().filter((o) => o.user_id === userId && o.kind === "order" && o.status === "done" && !o.vouched);
const vouchCount = () => Vouches.count() + (getCfg().vouchOffset || 0);

const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Regex for "the number after your VOUCH label" — built from where {n} sits in /settings edit key:vouchPost. */
function numberRegex() {
  const t = U.templateOf("vouchPost");
  const line = `${t.title}\n${t.description}`.split("\n").find((l) => l.includes("{n}"));
  if (!line) return null;
  const prefix = line.slice(0, line.indexOf("{n}"));
  if (!prefix.trim()) return null;
  return new RegExp(escapeRe(prefix).replace(/\\\{\w+\\\}/g, ".*?") + "(\\d+)");
}
const numberIn = (m, re) => {
  for (const e of m.embeds) {
    const hit = re.exec(`${e.title || ""}\n${e.description || ""}`);
    if (hit) return parseInt(hit[1], 10);
  }
  return null;
};
/** The number on the LAST vouch post in the vouch channel (so #004 is followed by #005). null when none is found. */
async function lastVouchNumber(vch, botId) {
  const re = numberRegex();
  if (!re) return null;
  const msgs = await vch.messages.fetch({ limit: 50 }).catch(() => null);
  if (!msgs) return null;
  for (const m of msgs.values()) {
    if (m.author.id !== botId) continue;
    const n = numberIn(m, re);
    if (n != null) return n;
  }
  return null;
}

// one vouch at a time, so two people vouching together can’t get the same number
let vouchChain = Promise.resolve();
const inVouchLock = (fn) => {
  const run = vouchChain.then(fn);
  vouchChain = run.catch(() => {});
  return run;
};
const postVouch = (guild, u) => inVouchLock(() => postVouchNow(guild, u));
const scanCache = { at: 0, rows: null }; // used by /vouch check; cleared whenever a vouch is posted or edited

function vouchVars(u, n) {
  const purchased = u.purchased ?? rbx(u.robux);
  return {
    n, feedback: u.feedback,
    customer: `<@${u.userId}>`,
    username: `<@${u.userId}>`, // a real mention, so the buyer is clickable
    name: u.name, // plain Discord name
    roblox: u.roblox ?? null, // Roblox username(s) from the order (hidden line if none)
    type: u.item, item: u.item, // what was bought, e.g. "RBX Plus" — or exactly what the buyer typed
    // {purchased} / {robux} = "500 RBX" for Plus / Gifting tickets, or EXACTLY what was typed / the Others item
    purchased, robux: purchased,
    // {amount} = just the number ("600" from "600 robux")
    amount:
      u.purchased != null
        ? /^\s*[\d,]+(?:\.\d+)?\s*(?:rbx|robux|r\$)?\s*$/i.test(u.purchased) ? u.purchased.replace(/[^\d.,]/g, "") : u.purchased
        : u.robux != null ? Number(u.robux).toLocaleString("en-US") : null,
    paid: u.price != null ? php(u.price) : null, total: u.price != null ? php(u.price) : null, // line hidden when no price
  };
}
/** The vouch card, plus one picture-embed per extra photo underneath (card first, then pic1, pic2 …). */
function buildVouchEmbeds(u, n, fileNames, avatarUrl, mode = fileNames.length === 1 ? "inside" : "beneath") {
  const e = U.textEmbed("vouchPost", vouchVars(u, n), { accent: true, thumb: false });
  e.setThumbnail(avatarUrl);
  const embeds = [e];
  const pic = (f) => new D.EmbedBuilder().setColor(e.toJSON().color ?? 0x0b1739).setImage(`attachment://${f}`);
  // "inside": photo #1 sits in the card, any others come right after it.  "beneath": the card first, then every photo in order.
  if (mode === "inside" && fileNames.length) {
    e.setImage(`attachment://${fileNames[0]}`);
    for (const f of fileNames.slice(1)) embeds.push(pic(f));
  } else for (const f of fileNames) embeds.push(pic(f));
  return embeds;
}

/** Saves + publishes a vouch (feedback + 1-4 photos). Rolls back the record if posting fails. */
async function postVouchNow(guild, u) {
  const vch = await guild.channels.fetch(getCfg().channels.vouch).catch(() => null);
  if (!vch) throw new Error("vouch channel missing");
  const last = await lastVouchNumber(vch, guild.client.user.id);
  const n = pad(last != null ? last + 1 : vouchCount() + 1); // continue from the last post in the channel
  const data = { item: u.item, purchased: u.purchased ?? null, robux: u.robux ?? null, price: u.price ?? null, roblox: u.roblox ?? null };
  const rowId = Vouches.add({ order_id: u.orderId, user_id: u.user.id, rating: null, feedback: u.feedback, number: n, data });
  try {
    const card = { ...data, userId: u.user.id, name: u.user.globalName || u.user.username, feedback: u.feedback };
    const embeds = buildVouchEmbeds(card, n, u.files.map((f) => f.name), u.user.displayAvatarURL({ size: 256 }));
    const posted = await vch.send({ embeds, files: u.files.map((f) => new AttachmentBuilder(f.buf, { name: f.name })) });
    Vouches.setMessage(rowId, posted.id);
    scanCache.rows = null;
    addReactions(posted).catch(() => {}); // auto-react in the background
    return posted;
  } catch (err) {
    Vouches.remove(rowId);
    throw err;
  }
}

/* ═════════ auto reactions ═════════ */
const emojiKey = (s) => /^<a?:\w+:(\d+)>$/.exec(s)?.[1] ?? s;

/** Adds the configured reactions, in order, skipping ones the bot already added. Returns the emojis that failed. */
async function addReactions(msg) {
  const bad = [];
  for (const em of getCfg().vouchReactions || []) {
    if (msg.reactions.cache.some((r) => r.me && (r.emoji.id ?? r.emoji.name) === emojiKey(em))) continue;
    try {
      await msg.react(em);
    } catch (e) {
      bad.push(em);
      logErr(`react ${em}`, e);
    }
  }
  return bad;
}

/** /vouch react-old — react on vouch posts that are already in the channel. */
async function reactOld(i) {
  const vch = await i.guild.channels.fetch(getCfg().channels.vouch || "0").catch(() => null);
  if (!vch) return deny(i, "Set the vouch channel first with `/vouch setup`.");
  if (!(getCfg().vouchReactions || []).length) return deny(i, "No reactions are set. Use `/vouch reactions` first.");
  const limit = i.options.getInteger("limit") || 200;
  await i.deferReply({ flags: EPH });
  let before, scanned = 0, checked = 0;
  const bad = new Set();
  try {
    while (scanned < limit) {
      const batch = await vch.messages.fetch({ limit: Math.min(100, limit - scanned), before });
      if (!batch.size) break;
      for (const m of batch.values()) {
        scanned++;
        if (m.author.id !== i.client.user.id || !m.embeds.length) continue;
        (await addReactions(m)).forEach((x) => bad.add(x));
        checked++;
      }
      before = batch.last().id;
    }
  } catch (err) {
    logErr("react-old", err);
  }
  const note = bad.size ? `\n⚠️ I couldn’t use: ${[...bad].join(" ")} — the bot must be in the server that owns the emoji, with **Add Reactions** + **Use External Emojis**.` : "";
  await i.editReply({ embeds: [okEmbed(`Done! Checked **${checked}** vouch posts (scanned ${scanned} messages).${note}`)] }).catch(() => {});
}

const downloadAll = (atts) =>
  Promise.all(
    atts.slice(0, MAX_PHOTOS).map(async (a, n) => ({
      buf: Buffer.from(await (await fetch(a.url)).arrayBuffer()),
      name: `vouch-proof-${n + 1}${path.extname(a.name || "") || ".png"}`,
    }))
  );

/** Posts a vouch for a real completed order (item / Robux / price always come from the saved order). */
async function finishVouch(i, o, feedback, atts, user = i.user) {
  const files = await downloadAll(atts);
  const posted = await postVouch(i.guild, { user, orderId: o.id, item: C.vouchItem(o), roblox: C.orderVars(o).username, robux: o.robux, purchased: C.purchasedText(o), price: o.price, feedback, files });
  Orders.update(o.id, { vouched: 1 });
  await C.syncVouchRoles(i.guild, o.user_id); // "buyiesss" role, drop "no vouch"
  return posted;
}
const confirmPayload = (posted) => ({ embeds: [U.textEmbed("vouchConfirm", {}, { accent: true })], components: [row(linkBtn("View My Vouch", posted.url, "💙"))] });

/* ═════════════ /vouch add ═════════════ */
const lastManual = new Map();

async function addVouch(i) {
  const proofs = ["proof", "proof2", "proof3", "proof4"].map((k) => i.options.getAttachment(k)).filter(Boolean);
  if (!proofs.every(isImg)) return deny(i, "Every proof must be an **image** (screenshot).");
  if (!getCfg().channels.vouch) return deny(i, "The vouch channel isn’t configured yet. Please ping staff.");
  const feedback = i.options.getString("feedback").trim();
  const target = i.options.getUser("user");
  const admin = isAdmin(i.member);
  if (target.bot) return deny(i, "Bots can’t vouch.");
  if (target.id !== i.user.id && !admin) return deny(i, "You can only vouch for yourself — pick **your own name** in `user`.");
  const forOther = target.id !== i.user.id;
  const item = i.options.getString("item")?.trim();
  const purchased = i.options.getString("purchased")?.trim();

  /* ── typed by hand: shows EXACTLY what was written ── */
  if (item || purchased) {
    if (!item || !purchased) return deny(i, "Fill in both `item` (e.g. RBX Plus, payout) and `purchased` (e.g. 600 robux) — or leave both empty to use the last order.");
    if (!admin && getCfg().manualVouch?.enabled === false) return deny(i, "Typing your own vouch is turned off. Please use the **Leave a Vouch** button in your ticket.");
    if (!admin) {
      const wait = 60_000 - (Date.now() - (lastManual.get(i.user.id) || 0));
      if (wait > 0) return deny(i, `Please wait ${Math.ceil(wait / 1000)}s before posting another vouch.`);
      lastManual.set(i.user.id, Date.now());
    }
    await i.deferReply({ flags: EPH });
    try {
      const files = await downloadAll(proofs);
      const posted = await postVouch(i.guild, { user: target, orderId: -Math.floor(Date.now() + Math.random() * 1000), item, purchased, robux: null, price: null, feedback, files });
      C.consumeOldestUnvouched(target.id); // covers their oldest unvouched order, if they had one
      await C.syncVouchRoles(i.guild, target.id);
      return i.editReply(forOther ? { embeds: [okEmbed(`Vouch added for ${target} → ${posted.url}`)] } : confirmPayload(posted));
    } catch (err) {
      logErr("vouch add (typed)", err);
      return i.editReply({ embeds: [errEmbed("I couldn’t post that vouch. Please try again or ping staff.")] });
    }
  }

  /* ── nothing typed: details come from that member’s latest completed order ── */
  const o = vouchable(target.id).pop();
  if (!o) return deny(i, `I couldn’t find a completed order of ${forOther ? `${target}’s` : "yours"} to fill in.\n-# Type it yourself: add \`item\` (e.g. RBX Plus) and \`purchased\` (e.g. 600 robux).`);
  if (busy.has(o.id)) return deny(i, "That vouch is already being posted.");
  busy.add(o.id);
  await i.deferReply({ flags: EPH });
  try {
    const posted = await finishVouch(i, o, feedback, proofs, target);
    await i.editReply(forOther ? { embeds: [okEmbed(`Vouch added for ${target} → ${posted.url}`)] } : confirmPayload(posted));
  } catch (err) {
    logErr("vouch add", err);
    await i.editReply({ embeds: [errEmbed("I couldn’t post your vouch. Please try again or ping staff.")] });
  } finally {
    busy.delete(o.id);
  }
}

/* ═════════════ /vouch edit (admin) — change a posted vouch by its message ID ═════════════ */
async function editVouch(i) {
  const vch = await i.guild.channels.fetch(getCfg().channels.vouch || "0").catch(() => null);
  if (!vch) return deny(i, "Set the vouch channel first with `/vouch setup`.");
  const mid = i.options.getString("message_id").trim();
  const msg = await vch.messages.fetch(mid).catch(() => null);
  if (!msg || msg.author.id !== i.client.user.id || !msg.embeds.length) return deny(i, `I can only edit vouch posts I made in ${vch}. Check the message ID.`);
  const proofs = ["proof", "proof2", "proof3", "proof4"].map((k) => i.options.getAttachment(k)).filter(Boolean);
  if (!proofs.every(isImg)) return deny(i, "Every proof must be an **image**.");
  // pictures already on the post stay exactly where they are; new ones are added after them (replace:True swaps them all)
  const existing = [...msg.attachments.values()];
  const mode = msg.embeds[0]?.image ? "inside" : existing.length >= 2 ? "beneath" : "inside";
  const replace = !!i.options.getBoolean("replace");
  if (replace && !proofs.length) return deny(i, "Attach the new picture(s) when you use `replace`.");
  const keep = replace ? [] : existing;
  if (keep.length + proofs.length > MAX_PHOTOS) return deny(i, `A vouch can have up to **${MAX_PHOTOS}** pictures. Use \`replace:True\` to swap them all.`);

  const rec = Vouches.byMessage(mid);
  const order = rec?.order_id > 0 ? Orders.byId(rec.order_id) : null;
  const base = rec?.data ?? {
    item: order ? C.vouchItem(order) : null, purchased: order ? C.purchasedText(order) : null,
    robux: order?.robux ?? null, price: order?.price ?? null, roblox: order ? C.orderVars(order).username : null,
  };
  const typedPurchased = i.options.getString("purchased")?.trim();
  const userId = i.options.getUser("user")?.id || rec?.user_id;
  const re = numberRegex();
  const old = re ? numberIn(msg, re) : null;
  const n = rec?.number ?? (old != null ? pad(old) : null);
  const card = {
    ...base,
    item: i.options.getString("item")?.trim() ?? base.item,
    purchased: typedPurchased ?? base.purchased,
    robux: typedPurchased ? null : base.robux,
    feedback: i.options.getString("feedback")?.trim() ?? rec?.feedback,
  };
  const missing = [!userId && "`user`", !card.feedback && "`feedback`", !card.item && "`item`", n == null && "the vouch number"].filter(Boolean);
  if (missing.length) return deny(i, `I couldn’t read everything from this older vouch. Please also give: ${missing.join(", ")}.`);

  await i.deferReply({ flags: EPH });
  try {
    const user = await i.client.users.fetch(userId);
    card.userId = user.id;
    card.name = user.globalName || user.username;
    // The pictures are re-sent in the same order (old ones first, then any new ones) so the card is drawn exactly like a fresh post.
    const files = await downloadAll([...keep, ...proofs]);
    const payload = {
      embeds: buildVouchEmbeds(card, n, files.map((f) => f.name), user.displayAvatarURL({ size: 256 }), mode),
      files: files.map((f) => new AttachmentBuilder(f.buf, { name: f.name })),
      attachments: [],
    };
    await msg.edit(payload);
    if (rec) Vouches.update(rec.id, { user_id: user.id, feedback: card.feedback, number: n, data: { item: card.item, purchased: card.purchased ?? null, robux: card.robux ?? null, price: card.price ?? null, roblox: card.roblox ?? null } });
    scanCache.rows = null;
    await i.editReply({ embeds: [okEmbed(`Vouch updated → ${msg.url}`)] });
  } catch (err) {
    logErr("vouch edit", err);
    await i.editReply({ embeds: [errEmbed("I couldn’t edit that vouch. Check my permissions in the vouch channel.")] });
  }
}

/* ═════════════ /vouch check — how many times someone vouched in the vouch channel ═════════════ */
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const medals = ["🥇", "🥈", "🥉"];
const nameCache = new Map(); // member id → their names (for joining old name-only posts)

/** Regexes that pull "who vouched" back out of a post, from where {customer}/{username}/{name} sit in your template. */
function whoRegexes() {
  const t = U.templateOf("vouchPost");
  const lines = `${t.title}\n${t.description}`.split("\n");
  const lit = (x) => escapeRe(x).replace(/\\\{\w+\\\}/g, ".*?");
  const out = [];
  for (const ph of ["customer", "username", "name"]) {
    const line = lines.find((l) => l.includes(`{${ph}}`));
    if (!line) continue;
    const at = line.indexOf(`{${ph}}`);
    out.push(new RegExp(`^${lit(line.slice(0, at))}(.+?)${lit(line.slice(at + ph.length + 2))}\\s*$`));
  }
  return out;
}
/** Who a post belongs to — by saved record, @mention, profile picture, or the name written in it (older posts had no mention). */
function describePost(m, res) {
  let userId = Vouches.byMessage(m.id)?.user_id || null;
  let name = null;
  for (const e of m.embeds) {
    for (const line of String(e.description || "").split("\n")) {
      for (const re of res) {
        const h = re.exec(line.trim());
        if (!h) continue;
        const mention = /^<@!?(\d+)>$/.exec(h[1].trim());
        if (mention) userId = userId || mention[1];
        else name = name || h[1].trim();
      }
    }
    if (!userId) userId = /\/avatars\/(\d+)\//.exec(e.thumbnail?.url || "")?.[1] || null;
  }
  return { url: m.url, at: m.createdTimestamp, userId, name };
}
async function scanVouches(guild) {
  if (scanCache.rows && Date.now() - scanCache.at < 120_000) return scanCache.rows;
  const vch = await guild.channels.fetch(getCfg().channels.vouch || "0").catch(() => null);
  if (!vch) return null;
  const res = whoRegexes();
  const rows = [];
  let before, seen = 0;
  while (seen < 3000) {
    const batch = await vch.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch?.size) break;
    for (const m of batch.values()) {
      seen++;
      if (m.author.id === guild.client.user.id && m.embeds.length) rows.push(describePost(m, res));
    }
    before = batch.last().id;
  }
  Object.assign(scanCache, { at: Date.now(), rows });
  return rows;
}

async function checkVouches(i) {
  const all = i.options.getBoolean("all");
  if (all && !isAdmin(i.member)) return deny(i, "Only **admins** can check everyone at once. Pick up to 3 people with `user`.");
  const users = ["user", "user2", "user3"].map((k) => i.options.getUser(k)).filter(Boolean);
  if (!all && !users.length) users.push(i.user);
  const vchId = getCfg().channels.vouch;
  if (!vchId) return deny(i, "The vouch channel isn’t configured yet.");
  await i.deferReply({ flags: EPH });
  const rows = await scanVouches(i.guild);
  if (!rows) return i.editReply({ embeds: [errEmbed("I can’t read the vouch channel.")] });

  if (all) {
    // posts that only have a name are joined to the member who has that name, so nobody is counted twice
    const nameToId = new Map();
    for (const id of [...new Set(rows.map((r) => r.userId).filter(Boolean))].slice(0, 80)) {
      if (!nameCache.has(id)) {
        const m = await i.guild.members.fetch(id).catch(() => null);
        const u = m?.user || (await i.client.users.fetch(id).catch(() => null));
        nameCache.set(id, [u?.username, u?.globalName, m?.displayName].map(norm).filter(Boolean));
      }
      for (const n of nameCache.get(id)) nameToId.set(n, id);
    }
    const by = new Map();
    for (const r0 of rows) {
      const r = { ...r0, userId: r0.userId || (r0.name ? nameToId.get(norm(r0.name)) : null) || null };
      const key = r.userId ? `i${r.userId}` : r.name ? `n${norm(r.name)}` : null;
      if (!key) continue;
      const e = by.get(key) || { n: 0, userId: r.userId, name: r.name };
      e.n++;
      by.set(key, e);
    }
    const top = [...by.values()].sort((a, b) => b.n - a.n).slice(0, 30);
    const list = top.length ? top.map((e, k) => `${medals[k] || `\`#${k + 1}\``} ${e.userId ? `<@${e.userId}>` : `**${e.name}**`} — **${e.n}**`).join("\n") : "*No vouches found.*";
    return i.editReply({ embeds: [U.textEmbed("vouchCheckAll", { list, total: String(rows.length), people: String(by.size), channel: `<#${vchId}>` }, { accent: true, thumb: false })], allowedMentions: { parse: [] } });
  }

  const lines = [];
  let total = 0;
  for (const u of users) {
    const member = await i.guild.members.fetch(u.id).catch(() => null);
    const names = new Set([u.username, u.globalName, member?.displayName, member?.nickname].map(norm).filter(Boolean));
    const mine = rows.filter((r) => r.userId === u.id || (r.name && names.has(norm(r.name))));
    total += mine.length;
    lines.push(mine.length ? `<@${u.id}> — **${mine.length}** vouch${mine.length === 1 ? "" : "es"} • last <t:${Math.floor(mine[0].at / 1000)}:R> • [jump](${mine[0].url})` : `<@${u.id}> — **0** vouches yet`);
  }
  return i.editReply({ embeds: [U.textEmbed("vouchCheck", { list: lines.join("\n"), total: String(total), count: String(users.length), channel: `<#${vchId}>` }, { accent: true, thumb: false })], allowedMentions: { parse: [] } });
}

/* ═════════════ Leave a Vouch button ═════════════ */
async function guard(i) {
  const o = Orders.byChannel(i.channelId);
  if (!o || o.kind !== "order" || i.user.id !== o.user_id || o.status !== "done") {
    await deny(i, "You can’t vouch for this ticket. Only the customer of a completed order can.");
    return null;
  }
  if (o.vouched || Vouches.has(o.id)) {
    await deny(i, "You’ve already vouched for this transaction. Thank you! ♡");
    return null;
  }
  return o;
}

async function start(i) {
  const o = await guard(i);
  if (!o) return;
  const vch = getCfg().channels.vouch;
  if (!vch || !(await i.guild.channels.fetch(vch).catch(() => null))) return deny(i, "The vouch channel isn’t configured yet. Please ping staff.");

  if (FILE_MODAL)
    // everything in ONE pop-up: feedback + photos (1 is enough, up to 4)
    return i.showModal(
      new D.ModalBuilder()
        .setCustomId("vouch:mvouch")
        .setTitle("♡・ Leave a Vouch")
        .addLabelComponents(
          new D.LabelBuilder()
            .setLabel("Feedback")
            .setDescription("Tell us about your experience!")
            .setTextInputComponent(
              new D.TextInputBuilder().setCustomId("feedback").setStyle(D.TextInputStyle.Paragraph).setMinLength(5).setMaxLength(500).setRequired(true).setPlaceholder("Fast and smooth transaction! Highly recommended.")
            ),
          new D.LabelBuilder()
            .setLabel("Photo proof of your transaction")
            .setDescription("Upload 1 to 4 photos. No upload box? Just press Submit, then send them in the ticket.")
            .setFileUploadComponent(new D.FileUploadBuilder().setCustomId("proof").setMinValues(0).setMaxValues(MAX_PHOTOS).setRequired(false))
        )
    );
  return i.showModal(modal("vouch:mtext", "♡・ Leave a Vouch", [{ id: "feedback", label: "Feedback", long: true, min: 5, max: 500, ph: "Fast and smooth transaction! Highly recommended." }]));
}

async function submitFile(i) {
  const o = await guard(i);
  if (!o) return;
  const feedback = i.fields.getTextInputValue("feedback").trim();
  const atts = [...(i.fields.getUploadedFiles("proof")?.values() || [])].filter(isImg);
  if (!atts.length) return collectPhotos(i, o, feedback); // no upload box on this device → send the photos in the ticket
  if (busy.has(o.id)) return deny(i, "Your vouch is already being posted.");
  busy.add(o.id);
  await i.deferReply({ flags: EPH });
  try {
    const posted = await finishVouch(i, o, feedback, atts);
    if (i.message) i.message.edit({ components: [] }).catch(() => {}); // hide the Leave a Vouch button
    await i.editReply(confirmPayload(posted));
  } catch (err) {
    logErr("vouch", err);
    await i.editReply({ embeds: [errEmbed("Something went wrong while posting your vouch. Please click **Leave a Vouch** and try again.")] });
  } finally {
    busy.delete(o.id);
  }
}

/** Fallback for older discord.js: feedback pop-up, then the photos are uploaded in the ticket. */
async function submitText(i) {
  const o = await guard(i);
  if (!o) return;
  return collectPhotos(i, o, i.fields.getTextInputValue("feedback").trim());
}

async function collectPhotos(i, o, feedback) {
  await i.reply({
    embeds: [
      themed({ accent: true, thumb: false })
        .setTitle("♡・ Leave a Vouch")
        .setDescription(
          `**Item Purchased:** ${C.itemLabel(o)}\n**Robux Amount:** ${rbx(o.robux)}\n**Total Amount Paid:** ${php(o.price)}\n**Feedback:** ${feedback}\n\n📸 **Final step:** send your photo proof (up to ${MAX_PHOTOS}) in this ticket within **3 minutes**.\n-# Please hide private info (account numbers, passwords).`
        ),
    ],
    flags: EPH,
  });
  const key = `v:${o.id}`;
  collectors.get(key)?.stop("replaced");
  const col = i.channel.createMessageCollector({ filter: (m) => m.author.id === i.user.id && m.attachments.some(isImg), max: 1, time: 180_000 });
  collectors.set(key, col);
  col.on("collect", async (m) => {
    if (busy.has(o.id)) return;
    busy.add(o.id);
    try {
      if (Orders.byId(o.id).vouched) return;
      const posted = await finishVouch(i, o, feedback, [...m.attachments.filter(isImg).values()]);
      await m.delete().catch(() => {});
      if (i.message) i.message.edit({ components: [] }).catch(() => {});
      await i.editReply(confirmPayload(posted));
    } catch (err) {
      logErr("vouch", err);
      i.followUp({ embeds: [errEmbed("Something went wrong while posting your vouch. Please click **Leave a Vouch** and try again.")], flags: EPH }).catch(() => {});
    } finally {
      busy.delete(o.id);
    }
  });
  col.on("end", (_c, reason) => {
    if (collectors.get(key) === col) collectors.delete(key);
    if (reason === "time") i.editReply({ embeds: [errEmbed("Timed out — click **Leave a Vouch** to start again.")] }).catch(() => {});
  });
}

async function handle(i) {
  if (i.customId === "vouch:start") return start(i);
  if (i.customId === "vouch:mvouch") return submitFile(i);
  if (i.customId === "vouch:mtext") return submitText(i);
}

module.exports = { handle, vouchCount, addVouch, editVouch, checkVouches, reactOld, lastVouchNumber };
