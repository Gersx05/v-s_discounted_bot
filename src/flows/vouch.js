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

const MAX_PHOTOS = 6;
const isImg = (a) => (a.contentType || "").startsWith("image/");
const collectors = new Map();
const busy = new Set();

const vouchable = (userId) => Orders.all().filter((o) => o.user_id === userId && o.kind === "order" && o.status === "done" && !o.vouched);
const vouchCount = () => Vouches.count() + (getCfg().vouchOffset || 0);

const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The number on the LAST vouch post in the vouch channel (so #004 is followed by #005).
 * Reads the position of {n} in your /settings edit key:vouchPost template, so it keeps working after you restyle it.
 * Returns null when it can’t find one (empty channel, template without {n}).
 */
async function lastVouchNumber(vch, botId) {
  const t = U.templateOf("vouchPost");
  const line = `${t.title}\n${t.description}`.split("\n").find((l) => l.includes("{n}"));
  if (!line) return null;
  const prefix = line.slice(0, line.indexOf("{n}"));
  if (!prefix.trim()) return null;
  const re = new RegExp(escapeRe(prefix).replace(/\\\{\w+\\\}/g, ".*?") + "(\\d+)");
  const msgs = await vch.messages.fetch({ limit: 50 }).catch(() => null);
  if (!msgs) return null;
  for (const m of msgs.values()) {
    if (m.author.id !== botId) continue;
    for (const e of m.embeds) {
      const hit = re.exec(`${e.title || ""}\n${e.description || ""}`);
      if (hit) return parseInt(hit[1], 10);
    }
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

/** Saves + publishes a vouch (feedback + 1-6 photos). Rolls back the record if posting fails. */
async function postVouchNow(guild, u) {
  const vch = await guild.channels.fetch(getCfg().channels.vouch).catch(() => null);
  if (!vch) throw new Error("vouch channel missing");
  const rowId = Vouches.add({ order_id: u.orderId, user_id: u.user.id, rating: null, feedback: u.feedback });
  try {
    const last = await lastVouchNumber(vch, guild.client.user.id);
    const n = pad(last != null ? last + 1 : vouchCount()); // continue from the last post in the channel
    const e = U.textEmbed(
      "vouchPost",
      {
        n, feedback: u.feedback,
        customer: `<@${u.user.id}>`,
        username: u.user.globalName || u.user.username, // Discord name of the buyer
        roblox: u.roblox ?? null, // Roblox username(s) from the order (hidden line if none)
        type: u.item, item: u.item, // what was bought, e.g. "RBX Plus" — or exactly what the buyer typed
        // {purchased} / {robux} = "500 RBX" from an order, or EXACTLY what the buyer typed in a manual vouch
        purchased: u.purchased ?? rbx(u.robux),
        robux: u.purchased ?? rbx(u.robux),
        // {amount} = just the number ("600" from "600 robux"), so templates with "{amount} RBX" still look right
        amount:
          u.purchased != null
            ? /^\s*[\d,]+(?:\.\d+)?\s*(?:rbx|robux|r\$)?\s*$/i.test(u.purchased) ? u.purchased.replace(/[^\d.,]/g, "") : u.purchased
            : u.robux != null ? Number(u.robux).toLocaleString("en-US") : null,
        paid: u.price != null ? php(u.price) : null, total: u.price != null ? php(u.price) : null, // line hidden when no price
      },
      { accent: true, thumb: false }
    );
    e.setThumbnail(u.user.displayAvatarURL({ size: 256 }));
    const embeds = [e];
    if (u.files.length === 1) e.setImage(`attachment://${u.files[0].name}`); // one photo: inside the card
    else
      // 2+ photos: the card first, then every photo in order underneath (pic1, pic2, pic3 …)
      for (const f of u.files) embeds.push(new D.EmbedBuilder().setColor(e.toJSON().color ?? 0x0b1739).setImage(`attachment://${f.name}`));
    const posted = await vch.send({ embeds, files: u.files.map((f) => new AttachmentBuilder(f.buf, { name: f.name })) });
    Vouches.setMessage(rowId, posted.id);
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
async function finishVouch(i, o, feedback, atts) {
  const files = await downloadAll(atts);
  const posted = await postVouch(i.guild, { user: i.user, orderId: o.id, item: C.vouchItem(o), roblox: C.orderVars(o).username, robux: o.robux, purchased: C.purchasedText(o), price: o.price, feedback, files });
  Orders.update(o.id, { vouched: 1 });
  await C.syncVouchRoles(i.guild, o.user_id); // "buyiesss" role, drop "no vouch"
  return posted;
}
const confirmPayload = (posted) => ({ embeds: [U.textEmbed("vouchConfirm", {}, { accent: true })], components: [row(linkBtn("View My Vouch", posted.url, "💙"))] });

/* ═════════════ /vouch add ═════════════ */
const lastManual = new Map();

async function addVouch(i) {
  const proofs = ["proof", "proof2", "proof3", "proof4", "proof5", "proof6"].map((k) => i.options.getAttachment(k)).filter(Boolean);
  if (!proofs.every(isImg)) return deny(i, "Every proof must be an **image** (screenshot).");
  if (!getCfg().channels.vouch) return deny(i, "The vouch channel isn’t configured yet. Please ping staff.");
  const feedback = i.options.getString("feedback").trim();
  const item = i.options.getString("item")?.trim();
  const purchased = i.options.getString("purchased")?.trim();

  /* ── typed by the buyer: shows EXACTLY what they wrote (the vouch is always posted as the person who ran the command) ── */
  if (item || purchased) {
    if (!item || !purchased) return deny(i, "Fill in both `item` (e.g. RBX Plus, payout) and `purchased` (e.g. 600 robux) — or leave both empty to use your last order.");
    const admin = isAdmin(i.member);
    if (!admin && getCfg().manualVouch?.enabled === false) return deny(i, "Typing your own vouch is turned off. Please use the **Leave a Vouch** button in your ticket.");
    if (!admin) {
      const wait = 60_000 - (Date.now() - (lastManual.get(i.user.id) || 0));
      if (wait > 0) return deny(i, `Please wait ${Math.ceil(wait / 1000)}s before posting another vouch.`);
      lastManual.set(i.user.id, Date.now());
    }
    await i.deferReply({ flags: EPH });
    try {
      const files = await downloadAll(proofs);
      const posted = await postVouch(i.guild, { user: i.user, orderId: -Math.floor(Date.now() + Math.random() * 1000), item, purchased, robux: null, price: null, feedback, files });
      C.consumeOldestUnvouched(i.user.id); // covers their oldest unvouched order, if they had one
      await C.syncVouchRoles(i.guild, i.user.id);
      return i.editReply(confirmPayload(posted));
    } catch (err) {
      logErr("vouch add (typed)", err);
      return i.editReply({ embeds: [errEmbed("I couldn’t post that vouch. Please try again or ping staff.")] });
    }
  }

  /* ── nothing typed: details come from the buyer’s latest completed order ── */
  const o = vouchable(i.user.id).pop();
  if (!o) return deny(i, "I couldn’t find a completed order of yours to fill in.\n-# Type your own: add `item` (e.g. RBX Plus) and `purchased` (e.g. 600 robux).");
  if (busy.has(o.id)) return deny(i, "Your vouch is already being posted.");
  busy.add(o.id);
  await i.deferReply({ flags: EPH });
  try {
    const posted = await finishVouch(i, o, feedback, proofs);
    await i.editReply(confirmPayload(posted));
  } catch (err) {
    logErr("vouch add", err);
    await i.editReply({ embeds: [errEmbed("I couldn’t post your vouch. Please try again or ping staff.")] });
  } finally {
    busy.delete(o.id);
  }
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
    // everything in ONE pop-up: feedback + photos (1 is enough, up to 6)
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
            .setDescription("Upload 1 to 6 photos. Please hide private info.")
            .setFileUploadComponent(new D.FileUploadBuilder().setCustomId("proof").setMinValues(1).setMaxValues(MAX_PHOTOS).setRequired(true))
        )
    );
  return i.showModal(modal("vouch:mtext", "♡・ Leave a Vouch", [{ id: "feedback", label: "Feedback", long: true, min: 5, max: 500, ph: "Fast and smooth transaction! Highly recommended." }]));
}

async function submitFile(i) {
  const o = await guard(i);
  if (!o) return;
  const feedback = i.fields.getTextInputValue("feedback").trim();
  const atts = [...(i.fields.getUploadedFiles("proof")?.values() || [])].filter(isImg);
  if (!atts.length) return deny(i, "Please attach at least **1 photo** (a screenshot of your transaction).");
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
  const feedback = i.fields.getTextInputValue("feedback").trim();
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

module.exports = { handle, vouchCount, addVouch, reactOld, lastVouchNumber };
