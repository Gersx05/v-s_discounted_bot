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

/** Saves + publishes a vouch (feedback + 1-6 photos). Rolls back the record if posting fails. */
async function postVouch(guild, u) {
  const vch = await guild.channels.fetch(getCfg().channels.vouch).catch(() => null);
  if (!vch) throw new Error("vouch channel missing");
  const rowId = Vouches.add({ order_id: u.orderId, user_id: u.user.id, rating: null, feedback: u.feedback });
  try {
    const n = pad(vouchCount());
    const e = U.textEmbed(
      "vouchPost",
      {
        n, feedback: u.feedback,
        customer: `<@${u.user.id}>`,
        username: u.user.globalName || u.user.username, // Discord name of the buyer
        roblox: u.roblox ?? null, // Roblox username(s) from the order (hidden line if none)
        type: u.item, item: u.item, // what was bought, e.g. "RBX Plus"
        amount: u.robux != null ? Number(u.robux).toLocaleString("en-US") : null, // 500
        robux: rbx(u.robux), // 500 RBX
        paid: php(u.price), total: php(u.price),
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
  const posted = await postVouch(i.guild, { user: i.user, orderId: o.id, item: C.itemLabel(o), roblox: C.orderVars(o).username, robux: o.robux, price: o.price, feedback, files });
  Orders.update(o.id, { vouched: 1 });
  return posted;
}
const confirmPayload = (posted) => ({ embeds: [U.textEmbed("vouchConfirm", {}, { accent: true })], components: [row(linkBtn("View My Vouch", posted.url, "💙"))] });

/* ═════════════ /vouch add ═════════════ */
async function addVouch(i) {
  const proofs = ["proof", "proof2", "proof3", "proof4", "proof5", "proof6"].map((k) => i.options.getAttachment(k)).filter(Boolean);
  if (!proofs.every(isImg)) return deny(i, "Every proof must be an **image** (screenshot).");
  if (!getCfg().channels.vouch) return deny(i, "The vouch channel isn’t configured yet. Please ping staff.");
  const feedback = i.options.getString("feedback").trim();
  const target = i.options.getUser("user"), item = i.options.getString("item");
  const robux = i.options.getInteger("robux"), amount = i.options.getNumber("amount");

  /* ── admin: manual vouch ── */
  if (target || item || robux != null || amount != null) {
    if (!isAdmin(i.member)) return deny(i, "Only **admins** can add manual vouches. Buyers: just use `/vouch add` with `feedback` and `proof` — I’ll fill in the order details for you.");
    if (!(target && item && robux != null && amount != null)) return deny(i, "A manual vouch needs all of: `user`, `item`, `robux` and `amount`.");
    await i.deferReply({ flags: EPH });
    try {
      const files = await downloadAll(proofs);
      const posted = await postVouch(i.guild, { user: target, orderId: -Math.floor(Date.now() + Math.random() * 1000), item, robux, price: amount, feedback, files });
      return i.editReply({ embeds: [okEmbed(`Vouch added → ${posted.url}`)] });
    } catch (err) {
      logErr("vouch add (manual)", err);
      return i.editReply({ embeds: [errEmbed("I couldn’t post that vouch. Check the vouch channel and my permissions.")] });
    }
  }

  /* ── buyer: own completed order ── */
  const no = i.options.getInteger("order");
  const o = no ? Orders.byNumber("order", no) : vouchable(i.user.id).pop();
  if (!o || o.user_id !== i.user.id) return deny(i, "I couldn’t find a completed order of yours to vouch for.");
  if (o.status !== "done") return deny(i, "You can vouch once your order is marked **completed** by staff.");
  if (o.vouched || Vouches.has(o.id)) return deny(i, "You’ve already vouched for that order. Thank you! ♡");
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

async function autocomplete(i) {
  const rows = vouchable(i.user.id).reverse().slice(0, 25);
  return i.respond(rows.map((r) => ({ name: `#${pad(r.number)} • ${C.itemLabel(r)} • ${rbx(r.robux)} • ${php(r.price)}`.slice(0, 100), value: r.number })));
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

module.exports = { handle, vouchCount, addVouch, autocomplete, reactOld };
