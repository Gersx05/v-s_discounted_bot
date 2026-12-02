"use strict";
const path = require("path");
const { AttachmentBuilder } = require("discord.js");
const { db, getCfg, Orders } = require("../db");
const U = require("../util");
const C = require("../core");
const { EPH, pad, php, rbx, themed, getText, errEmbed, okEmbed, deny, linkBtn, row, modal, logErr } = U;

const isImg = (a) => (a.contentType || "").startsWith("image/");
const collectors = new Map();
const busy = new Set();

const vouchCount = () => (db.prepare("SELECT COUNT(*) c FROM vouches").get().c || 0) + (getCfg().vouchOffset || 0);

async function start(i) {
  const o = Orders.byChannel(i.channelId);
  if (!o || o.kind !== "order") return deny(i, "This only works inside your completed order ticket.");
  if (i.user.id !== o.user_id) return deny(i, "Only the customer of this order can leave a vouch.");
  if (o.status !== "done") return deny(i, "You can vouch once your order is marked **completed**.");
  if (o.vouched || db.prepare("SELECT 1 FROM vouches WHERE order_id=?").get(o.id)) return deny(i, "You’ve already vouched for this transaction. Thank you! ♡");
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
    let rowId = null;
    try {
      const fresh = Orders.byId(o.id);
      if (fresh.vouched) return;
      const vch = await i.guild.channels.fetch(getCfg().channels.vouch).catch(() => null);
      if (!vch) throw new Error("vouch channel missing");
      const att = m.attachments.find(isImg);
      const buf = Buffer.from(await (await fetch(att.url)).arrayBuffer());
      const name = `vouch-proof${path.extname(att.name || "") || ".png"}`;

      // UNIQUE(order_id) guarantees one vouch per transaction even under races.
      rowId = db.prepare("INSERT INTO vouches(order_id,user_id,rating,feedback,created_at) VALUES(?,?,?,?,?)").run(o.id, o.user_id, rating, feedback, Date.now()).lastInsertRowid;
      const n = pad(vouchCount());
      const t = getText("vouchPost", { n });
      const e = themed({ accent: true, thumb: false })
        .setTitle(t.title)
        .setThumbnail(i.user.displayAvatarURL({ size: 256 }))
        .setDescription(
          `**Customer:** <@${o.user_id}>\n**Item Purchased:** ${o.type_label}\n**Robux Amount:** ${rbx(o.robux)}\n**Amount Paid:** ${php(o.price)}\n**Rating:** ${"⭐".repeat(rating)}${"☆".repeat(5 - rating)}\n**Feedback:** ${feedback}\n\n**Transaction Proof:**\n${t.description}`
        )
        .setImage(`attachment://${name}`);
      const posted = await vch.send({ embeds: [e], files: [new AttachmentBuilder(buf, { name })] });
      db.prepare("UPDATE vouches SET message_id=? WHERE id=?").run(posted.id, rowId);
      Orders.update(o.id, { vouched: 1 });
      await m.delete().catch(() => {});
      if (i.message) await i.message.edit({ components: [] }).catch(() => {}); // remove the Leave a Vouch button

      await i.editReply({
        embeds: [themed({ accent: true }).setTitle(getText("vouchConfirm").title).setDescription(getText("vouchConfirm").description)],
        components: [row(linkBtn("View My Vouch", posted.url, "💙"))],
      });
    } catch (err) {
      logErr("vouch", err);
      if (rowId) db.prepare("DELETE FROM vouches WHERE id=?").run(rowId);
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

module.exports = { handle, vouchCount };
