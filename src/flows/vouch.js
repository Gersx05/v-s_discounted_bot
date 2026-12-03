"use strict";
const path = require("path");
const { AttachmentBuilder } = require("discord.js");
const { getCfg, Orders, Vouches } = require("../db");
const U = require("../util");
const C = require("../core");
const { EPH, pad, php, rbx, themed, getText, errEmbed, okEmbed, deny, linkBtn, row, modal, logErr, isAdmin } = U;

const isImg = (a) => (a.contentType || "").startsWith("image/");
const collectors = new Map();
const busy = new Set();

const vouchable = (userId) => Orders.all().filter((o) => o.user_id === userId && o.kind === "order" && o.status === "done" && !o.vouched);
const vouchCount = () => Vouches.count() + (getCfg().vouchOffset || 0);


/** Saves + publishes a vouch. Rolls back the DB row if posting fails. */
async function postVouch(guild, u) {
  const vch = await guild.channels.fetch(getCfg().channels.vouch).catch(() => null);
  if (!vch) throw new Error("vouch channel missing");
  const rowId = Vouches.add({ order_id: u.orderId, user_id: u.user.id, rating: u.rating, feedback: u.feedback });
  try {
    const n = pad(vouchCount());
    const t = getText("vouchPost", { n });
    const e = themed({ accent: true, thumb: false })
      .setTitle(t.title || "\u200b")
      .setDescription(
        `**Customer:** <@${u.user.id}>\n**Item Purchased:** ${u.item}\n**Robux Amount:** ${rbx(u.robux)}\n**Amount Paid:** ${php(u.price)}\n**Rating:** ${"⭐".repeat(u.rating)}${"☆".repeat(5 - u.rating)}\n**Feedback:** ${u.feedback}\n\n**Transaction Proof:**\n${t.description}`
      );
    U.applyStyle("vouchPost", e);
    e.setThumbnail(u.user.displayAvatarURL({ size: 256 })).setImage(`attachment://${u.name}`);
    const posted = await vch.send({ embeds: [e], files: [new AttachmentBuilder(u.buf, { name: u.name })] });
    Vouches.setMessage(rowId, posted.id);
    return posted;
  } catch (err) {
    Vouches.remove(rowId);
    throw err;
  }
}
const download = async (att) => ({
  buf: Buffer.from(await (await fetch(att.url)).arrayBuffer()),
  name: `vouch-proof${path.extname(att.name || "") || ".png"}`,
});

/** /vouch add — buyers (own completed order, no ticket needed) and admins (manual vouch for anyone). */
async function addVouch(i) {
  const proof = i.options.getAttachment("proof");
  if (!isImg(proof)) return deny(i, "The proof must be an **image** (screenshot).");
  if (!getCfg().channels.vouch) return deny(i, "The vouch channel isn’t configured yet. Please ping staff.");
  const rating = i.options.getInteger("rating");
  const feedback = i.options.getString("feedback").trim();
  const target = i.options.getUser("user"), item = i.options.getString("item");
  const robux = i.options.getInteger("robux"), amount = i.options.getNumber("amount");

  /* ── admin: manual vouch ── */
  if (target || item || robux != null || amount != null) {
    if (!isAdmin(i.member)) return deny(i, "Only **admins** can add manual vouches. Buyers: just use `/vouch add` with `rating`, `feedback` and `proof` — I’ll fill in the order details for you.");
    if (!(target && item && robux != null && amount != null)) return deny(i, "A manual vouch needs all of: `user`, `item`, `robux` and `amount`.");
    await i.deferReply({ flags: EPH });
    try {
      const { buf, name } = await download(proof);
      const posted = await postVouch(i.guild, { user: target, orderId: -Math.floor(Date.now() + Math.random() * 1000), item, robux, price: amount, rating, feedback, buf, name });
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
    const { buf, name } = await download(proof);
    const posted = await postVouch(i.guild, { user: i.user, orderId: o.id, item: o.type_label, robux: o.robux, price: o.price, rating, feedback, buf, name });
    Orders.update(o.id, { vouched: 1 });
    await i.editReply({ embeds: [U.textEmbed("vouchConfirm", {}, { accent: true })], components: [row(linkBtn("View My Vouch", posted.url, "💙"))] });
  } catch (err) {
    logErr("vouch add", err);
    await i.editReply({ embeds: [errEmbed("I couldn’t post your vouch. Please try again or ping staff.")] });
  } finally {
    busy.delete(o.id);
  }
}

async function autocomplete(i) {
  const rows = vouchable(i.user.id).reverse().slice(0, 25);
  return i.respond(rows.map((r) => ({ name: `#${pad(r.number)} • ${r.type_label} • ${rbx(r.robux)} • ${php(r.price)}`.slice(0, 100), value: r.number })));
}

async function start(i) {
  const o = Orders.byChannel(i.channelId);
  if (!o || o.kind !== "order") return deny(i, "This only works inside your completed order ticket.");
  if (i.user.id !== o.user_id) return deny(i, "Only the customer of this order can leave a vouch.");
  if (o.status !== "done") return deny(i, "You can vouch once your order is marked **completed**.");
  if (o.vouched || Vouches.has(o.id)) return deny(i, "You’ve already vouched for this transaction. Thank you! ♡");
  const vch = getCfg().channels.vouch;
  if (!vch || !(await i.guild.channels.fetch(vch).catch(() => null))) return deny(i, "The vouch channel isn’t configured yet. Please ping staff.");
  await i.showModal(
    modal("vouch:mvouch", "♡・ Leave a Vouch", [
      { id: "rating", label: "Rating (1-5 stars)", min: 1, max: 1, ph: "5" },
      { id: "feedback", label: "Feedback", long: true, min: 5, max: 500, ph: "Fast and smooth transaction! Highly recommended." },
    ])
  );
}

async function submit(i) {
  const o = Orders.byChannel(i.channelId);
  if (!o || o.kind !== "order" || i.user.id !== o.user_id || o.status !== "done") return deny(i, "You can’t vouch for this ticket.");
  if (o.vouched) return deny(i, "You’ve already vouched for this transaction.");
  const rating = parseInt(i.fields.getTextInputValue("rating"), 10);
  if (!(rating >= 1 && rating <= 5)) return deny(i, "Rating must be a number from **1** to **5**.");
  const feedback = i.fields.getTextInputValue("feedback").trim();

  // Item / Robux / Price come straight from the saved order, never from user input.
  await i.reply({
    embeds: [
      themed({ accent: true, thumb: false })
        .setTitle("♡・ Leave a Vouch")
        .setDescription(
          `**Item Purchased:** ${o.type_label}\n**Robux Amount:** ${rbx(o.robux)}\n**Total Amount Paid:** ${php(o.price)}\n**Rating:** ${"⭐".repeat(rating)}\n**Feedback:** ${feedback}\n\n📸 **Final step:** upload a screenshot of your successful transaction in this ticket within **3 minutes**.\n-# Please hide private info (account numbers, receipts, passwords).`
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
      const fresh = Orders.byId(o.id);
      if (fresh.vouched) return;
      const att = m.attachments.find(isImg);
      const { buf, name } = await download(att);
      const posted = await postVouch(i.guild, {
        user: i.user, orderId: o.id, item: o.type_label, robux: o.robux, price: o.price, rating, feedback, buf, name,
      });
      Orders.update(o.id, { vouched: 1 });
      await m.delete().catch(() => {});
      if (i.message) await i.message.edit({ components: [] }).catch(() => {}); // remove the Leave a Vouch button

      await i.editReply({
        embeds: [U.textEmbed("vouchConfirm", {}, { accent: true })],
        components: [row(linkBtn("View My Vouch", posted.url, "💙"))],
      });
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
  if (i.customId === "vouch:mvouch") return submit(i);
}

module.exports = { handle, vouchCount, addVouch, autocomplete };
