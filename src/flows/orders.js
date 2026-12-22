"use strict";
const fs = require("fs");
const path = require("path");
const { ChannelType, AttachmentBuilder, ButtonStyle, EmbedBuilder } = require("discord.js");
const { getCfg, Orders } = require("../db");
const U = require("../util");
const C = require("../core");
const { EPH, pad, php, parseInt0, parsePrice, isStaff, isAdmin, themed, textEmbed, errEmbed, okEmbed, notify, deny, btn, linkBtn, row, modal, withLock, logErr } = U;

const collectors = new Map();
const isImg = (a) => (a.contentType || "").startsWith("image/");
const H = {};

/* ═════════════ PANEL → ORDER TYPE → TICKET ═════════════ */
H["panel:orders"] = async (i) => {
  const blocked = await C.vouchRequiredPayload(i.guild, i.user.id); // "You did not vouch this order!"
  if (blocked) return i.reply({ ...blocked, flags: EPH });
  const types = getCfg().orderTypes.slice(0, 5);
  await i.reply(
    U.pack([textEmbed("orderSelect", { user: `<@${i.user.id}>` })], [row(...types.map((t) => U.ubtn("ordertype", `otype:${t.id}`, false, { label: t.label, emoji: t.emoji || "🛒" })))], { ephemeral: true })
  );
};
H.otype = async (i) => {
  const type = getCfg().orderTypes.find((t) => t.id === i.customId.split(":")[1]);
  if (!type) return deny(i, "That order type is no longer available.");
  await i.deferUpdate();
  await openTicket(i, "order", type);
};
H["panel:reports"] = async (i) => {
  await i.deferReply({ flags: EPH });
  await openTicket(i, "report", null);
};

async function createTicket(i, kind, type, cfg) {
  const guild = i.guild;
  const existing = Orders.active(i.user.id, kind);
  if (existing) {
    const ch = await guild.channels.fetch(existing.channel_id).catch(() => null);
    if (ch) return { dup: ch };
    Orders.update(existing.id, { closed: 1 }); // channel vanished
  }
  const number = Orders.peek(kind);
  const parent = kind === "report" ? cfg.categories.reports || cfg.categories.opened : cfg.categories.opened;
  const channel = await guild.channels.create({
    name: C.nameFor({ kind, status: "open", username: i.user.username, number }, cfg),
    type: ChannelType.GuildText,
    parent,
    topic: `${kind === "report" ? "Report" : "Order"} #${pad(number)} • ${i.user.tag} • ${i.user.id}`,
    permissionOverwrites: C.ticketOverwrites(guild, i.user.id, cfg),
  });
  const order = Orders.create({
    kind, channel_id: channel.id, user_id: i.user.id, username: i.user.username,
    type_id: type?.id, type_label: type?.label || "Report", header: type?.header, form: type?.form || [],
  });
  return { order, channel };
}

/** Report ticket welcome card — rebuilt from data so it can switch to "Claimed". */
function reportCard(o) {
  const e = textEmbed("reportWelcome", { user: `<@${o.user_id}>` }, { accent: true, banner: true });
  if (o.claimed_by) e.addFields({ name: "Handled By", value: `<@${o.claimed_by}>` });
  return U.pack([e], [row(o.claimed_by ? U.ubtn("claimed", "report:claim", true) : U.ubtn("claimreport", "report:claim"), U.ubtn("close", "ticket:close"))]);
}

async function openTicket(i, kind, type) {
  const cfg = getCfg();
  if (!cfg.categories.opened) return notify(i, errEmbed("The shop isn’t fully set up yet. Please ask an admin to run `/setup`."));
  if (kind === "order") {
    const blocked = await C.vouchRequiredPayload(i.guild, i.user.id);
    if (blocked) return i.followUp({ ...blocked, flags: EPH });
  }
  let res;
  try {
    res = await withLock(() => createTicket(i, kind, type, cfg));
  } catch (e) {
    logErr("createTicket", e);
    return notify(i, errEmbed("I couldn’t create your ticket. Please tell an admin to check my **Manage Channels** permission and the category limits."));
  }
  if (res.dup) return notify(i, errEmbed(`You already have an active ${kind} ticket: ${res.dup}`));
  const { order, channel } = res;

  const welcome =
    kind === "order"
      ? U.pack([textEmbed("orderWelcome", { user: `<@${i.user.id}>`, method: type.label }, { accent: true, banner: true })], [row(U.ubtn("fillform", "order:form"))])
      : reportCard(order);
  const msg = await channel.send(welcome);
  Orders.update(order.id, { details_msg_id: msg.id });

  await i.editReply(U.pack([textEmbed(kind === "order" ? "ticketCreated" : "reportCreated", { ticket: `<#${channel.id}>` }, { accent: true })], [row(linkBtn("Open Ticket", channel.url, "🎫"))]));
}

/* ═════════════ ORDER FORM (customer) ═════════════ */
function orderFormModal(o, idx = 0) {
  const ent = C.entriesOf(o)[idx] || [];
  return modal(
    `order:mform:${idx}`,
    `${o.type_label} • Order ${idx + 1}`,
    o.form.map((label, n) => ({
      id: `f${n}`,
      label,
      max: 100,
      value: ent.find((f) => f.label === label)?.value,
      ph: C.isRobux(label) ? "Numbers only, e.g. 500" : `Enter ${C.shortLabel(label).toLowerCase()}`,
    }))
  );
}

const editStatuses = (i) => (isStaff(i.member) ? ["open", "processing", "awaiting_payment"] : ["open", "processing"]);

H["order:form"] = async (i) => {
  const o = await C.need(i, { ownerOrStaff: true, kind: "order", notClosed: true });
  if (!o) return;
  if (!editStatuses(i).includes(o.status)) return deny(i, "This order can no longer be edited.");
  const ents = C.entriesOf(o);
  if (ents.length > 1) {
    // several forms in this ticket → ask which one to edit
    const menu = new D.StringSelectMenuBuilder()
      .setCustomId("order:pick")
      .setPlaceholder("Which order do you want to edit?")
      .addOptions(ents.map((e, n) => ({ label: `Order ${n + 1} — ${e.find((x) => !C.isRobux(x.label))?.value || "…"}`.slice(0, 100), value: String(n) })));
    return i.reply({ embeds: [themed({ thumb: false }).setDescription("✏️ Pick the order you want to change.")], components: [row(menu)], flags: EPH });
  }
  await i.showModal(orderFormModal(o, 0));
};

H["order:pick"] = async (i) => {
  const o = await C.need(i, { ownerOrStaff: true, kind: "order", notClosed: true });
  if (!o) return;
  if (!editStatuses(i).includes(o.status)) return deny(i, "This order can no longer be edited.");
  const idx = parseInt(i.values[0], 10);
  if (!(idx >= 0 && idx < C.entriesOf(o).length)) return deny(i, "That order no longer exists.");
  await i.showModal(orderFormModal(o, idx));
};

const BEFORE_CONFIRM = { ownerOrStaff: true, kind: "order", notClosed: true, statuses: ["open", "processing"], msg: "You can add or remove orders only before staff confirms the price." };

H["order:add"] = async (i) => {
  const o = await C.need(i, BEFORE_CONFIRM);
  if (!o) return;
  const n = C.entriesOf(o).length;
  if (n < 1) return deny(i, "Please fill out your first order form first.");
  if (n >= C.MAX_ENTRIES) return deny(i, `You can add up to **${C.MAX_ENTRIES}** orders in one ticket.`);
  await i.showModal(orderFormModal(o, n));
};

const REFUNDABLE = ["open", "processing", "awaiting_payment", "payment_submitted", "paid", "done"];

H["order:refund"] = async (i) => {
  const o = await C.need(i, { staff: true, kind: "order", notClosed: true, statuses: REFUNDABLE, msg: "This order is already cancelled." });
  if (!o) return;
  await i.showModal(modal("order:mrefund", `Refund / Cancel #${pad(o.number)}`, [{ id: "reason", label: "Reason (shown to the buyer)", long: true, required: false, max: 300 }]));
};

H["order:mrefund"] = async (i) => {
  const o = await C.need(i, { staff: true, kind: "order", notClosed: true, statuses: REFUNDABLE, msg: "This order is already cancelled." });
  if (!o) return;
  const reason = i.fields.getTextInputValue("reason").trim();
  await i.deferUpdate();
  const r = await C.refundOrder(i.guild, i.channel, o, i.user, reason);
  await i.followUp({ embeds: [okEmbed(`Order #${pad(o.number)} cancelled.${C.refundNote(r)}`)], flags: EPH });
};

H["order:remove"] = async (i) => {
  const o = await C.need(i, BEFORE_CONFIRM);
  if (!o) return;
  const ents = C.entriesOf(o);
  if (ents.length < 2) return deny(i, "There’s only one order left.");
  const rest = ents.slice(0, -1);
  let upd = Orders.update(o.id, { fields: rest[0], more: rest.slice(1), robux: C.totalRobux(rest) || null });
  await i.deferUpdate();
  if (!C.separate(o)) {
    await C.deleteMsgs(i.channel, [o.details_msg_id, ...(o.form_msg_ids || [])]);
    upd = await C.postOrderMessages(i.channel, upd);
  } else {
    await C.deleteMsgs(i.channel, [o.form_msg_ids[o.form_msg_ids.length - 1]]);
    upd = Orders.update(o.id, { form_msg_ids: o.form_msg_ids.slice(0, -1) });
    await C.refreshMessages(i.guild, upd);
  }
};

H.mform = async (i) => {
  let idx = parseInt(i.customId.split(":")[2], 10) || 0;
  const o = await C.need(i, { ownerOrStaff: true, kind: "order", notClosed: true });
  if (!o) return;
  if (!editStatuses(i).includes(o.status)) return deny(i, "This order can no longer be edited.");
  const ents = C.entriesOf(o);
  const adding = idx >= ents.length;
  if (adding) {
    idx = ents.length; // adding a new one
    if (ents.length && !["open", "processing"].includes(o.status)) return deny(i, "You can add orders only before staff confirms the price.");
    if (ents.length >= C.MAX_ENTRIES) return deny(i, `You can add up to **${C.MAX_ENTRIES}** orders in one ticket.`);
  }
  const fields = o.form.map((label, n) => ({ label, value: i.fields.getTextInputValue(`f${n}`).trim() }));
  for (const f of fields) {
    if (C.isRobux(f.label)) {
      const n = parseInt0(f.value);
      if (!n || n < 1) return deny(i, `Please enter a valid **${f.label}** (numbers only).`);
      f.value = String(n);
    }
  }
  const all = ents.slice();
  all[idx] = fields;
  let upd = Orders.update(o.id, { fields: all[0], more: all.slice(1), robux: C.totalRobux(all) || null });
  // button on the ticket itself, or the "which order?" menu?
  if (i.message?.id === o.details_msg_id) await i.deferUpdate();
  else await i.update({ embeds: [okEmbed(adding ? "Order added ✓" : `Order ${idx + 1} saved ✓`)], components: [] });
  const ch = i.channel;
  if (!C.separate(o)) {
    // first form (the welcome message) or a ticket from before this update → one message per embed
    await C.deleteMsgs(ch, [o.details_msg_id, ...(o.form_msg_ids || [])]);
    upd = await C.postOrderMessages(ch, upd);
  } else if (adding) upd = await C.appendEntry(ch, upd);
  else {
    await C.editFormMsg(ch, upd, idx);
    await C.refreshMessages(i.guild, upd);
  }
  if (upd.confirm_msg_id) await C.refreshMessages(i.guild, upd);
};

/* ═════════════ CLAIM + CONFIRM (staff) ═════════════ */
H["order:claim"] = async (i) => {
  const o = await C.need(i, { staff: true, kind: "order", notClosed: true, statuses: ["open", "processing"] });
  if (!o) return;
  if (!o.fields.length) return deny(i, "The customer hasn’t submitted the order form yet.");
  if (o.claimed_by && o.claimed_by !== i.user.id && !isAdmin(i.member)) return deny(i, `This order is already claimed by <@${o.claimed_by}>.`);
  const nEnt = C.entriesOf(o).length;
  const inputs = nEnt === 1
    ? o.form.slice(0, 4).map((label, idx) => ({ id: `f${idx}`, label, max: 100, value: o.fields.find((f) => f.label === label)?.value }))
    : [];
  inputs.push({ id: "price", label: nEnt > 1 ? `Total Price (PHP) • ${nEnt} orders` : "Total Price (PHP)", max: 12, ph: "e.g. 250", value: o.price ? String(o.price) : undefined });
  await i.showModal(modal("order:mconfirm", `Confirm Order #${pad(o.number)}`, inputs));
};

H["order:mconfirm"] = async (i) => {
  let o = await C.need(i, { staff: true, kind: "order", notClosed: true, statuses: ["open", "processing"] });
  if (!o) return;
  if (o.claimed_by && o.claimed_by !== i.user.id && !isAdmin(i.member)) return deny(i, `Already claimed by <@${o.claimed_by}>.`);
  const price = parsePrice(i.fields.getTextInputValue("price"));
  if (!price) return deny(i, "Please enter a valid price, e.g. `250` or `250.50`.");
  const multi = C.entriesOf(o).length > 1;
  const fields = o.fields.map((f) => ({ ...f }));
  if (!multi) {
    o.form.slice(0, 4).forEach((label, idx) => {
      const f = fields.find((x) => x.label === label);
      if (f) f.value = i.fields.getTextInputValue(`f${idx}`).trim() || f.value;
    });
    for (const f of fields) if (C.isRobux(f.label)) f.value = String(parseInt0(f.value) || 0);
  }
  const rf = fields.find((f) => C.isRobux(f.label));
  if (!multi && rf && Number(rf.value) < 1) return deny(i, "Robux amount must be a positive number.");

  await i.deferUpdate();
  const fresh = Orders.byId(o.id);
  if (!["open", "processing"].includes(fresh.status)) return notify(i, errEmbed("Someone already confirmed this order."));
  o = Orders.update(o.id, {
    fields, robux: multi ? o.robux : rf ? parseInt0(rf.value) : null, price,
    claimed_by: i.user.id, claimed_at: fresh.claimed_at || Date.now(), status: "awaiting_payment",
  });
  const ch = await C.syncTicket(i.guild, o);
  await C.refreshMessages(i.guild, o);
  if (ch) await C.postConfirm(ch, Orders.byId(o.id));
};

H["report:claim"] = async (i) => {
  const o = await C.need(i, { staff: true, kind: "report", notClosed: true });
  if (!o) return;
  if (o.claimed_by) return deny(i, `Already claimed by <@${o.claimed_by}>.`);
  const upd = Orders.update(o.id, { claimed_by: i.user.id, claimed_at: Date.now() });
  await i.update(reportCard(upd));
};

/* ═════════════ CLOSE / REOPEN / DELETE ═════════════ */
H["ticket:close"] = async (i) => {
  const o = await C.need(i, { staff: true, notClosed: true });
  if (!o) return;
  await i.deferReply({ flags: EPH });
  const r = await C.closeTicket(i.guild, i.channel, o, i.user);
  await i.editReply({ embeds: [okEmbed(`Ticket closed and transcript logged.${C.closeNote(r)}`)] });
};
H["ticket:reopen"] = async (i) => {
  const o = await C.need(i, { staff: true });
  if (!o) return;
  if (!o.closed) return deny(i, "This ticket isn’t closed.");
  await C.reopenTicket(i.guild, i.channel, o);
  await i.update({ embeds: [okEmbed(`Ticket reopened by <@${i.user.id}>.`)], components: [] });
};
H["ticket:delete"] = async (i) => {
  const o = await C.need(i, { staff: true });
  if (!o) return;
  if (!o.closed) await C.logTranscript(i.guild, i.channel, o, i.user);
  await i.update({ embeds: [themed({ thumb: false }).setDescription("🗑️ Deleting this ticket in **5 seconds**…")], components: [] });
  setTimeout(() => i.channel.delete(`Deleted by ${i.user.tag}`).catch((e) => logErr("delete", e)), 5000);
};

/* ═════════════ PAYMENT ═════════════ */
function paymentPayload(o, { preview = false } = {}) {
  const p = getCfg().payment;
  if (!p.name || !p.number) return null;
  const e = textEmbed("payment", { ...C.orderVars(o), method: p.method, accountname: p.name, accountnumber: p.number }, { accent: true });
  const files = [];
  if (p.qr && fs.existsSync(p.qr)) {
    const name = `payment-qr${path.extname(p.qr)}`;
    files.push(new AttachmentBuilder(p.qr, { name }));
    e.setImage(`attachment://${name}`);
  }
  return U.pack([e], preview ? [] : [row(U.ubtn("copy", "pay:copy"), U.ubtn("proof", "pay:proof"))], { files });
}

H["pay:start"] = async (i) => {
  const o = await C.need(i, { owner: true, kind: "order", notClosed: true, statuses: ["awaiting_payment"], msg: "Payment isn’t open for this order right now." });
  if (!o) return;
  const payload = paymentPayload(o);
  if (!payload) return deny(i, "Payment details haven’t been configured yet. Please ping a staff member.");
  await i.reply({ ...payload, flags: (payload.flags || 0) | EPH });
};

H["pay:copy"] = async (i) => {
  const o = await C.need(i, { owner: true, kind: "order" });
  if (!o) return;
  const p = getCfg().payment;
  await i.reply({
    content: "**" + p.method + "** — tap & hold to copy\n```" + p.number + "```\n```Name:   " + p.name + "\nAmount: " + Number(o.price).toFixed(2) + "\nRef:    #" + pad(o.number) + "```",
    flags: EPH,
  });
};

/* ── Submit Payment Proof: attach the screenshot, done. No reference number to type. ── */
const D = require("discord.js");
// Newer discord.js versions let a pop-up hold a file upload. Older ones fall back to uploading in the ticket.
const FILE_MODAL =
  typeof D.LabelBuilder === "function" && typeof D.FileUploadBuilder === "function" &&
  typeof D.ModalSubmitFields?.prototype?.getUploadedFiles === "function";
console.log(`✦ Payment proof pop-up with file upload: ${FILE_MODAL ? "supported" : "not supported — using ticket upload fallback"}`);

const PROOF_GUARD = { owner: true, kind: "order", notClosed: true, statuses: ["awaiting_payment"], msg: "Proof was already submitted, or payment isn’t open." };

/** Posts the PAYMENT SUBMITTED embed with the receipt and asks staff to verify. */
async function submitProof(i, o, att, userMsg, paidAmount = null) {
  const fresh = Orders.byId(o.id);
  if (fresh.status !== "awaiting_payment") return false;
  const buf = Buffer.from(await (await fetch(att.url)).arrayBuffer());
  const name = `payment-proof${path.extname(att.name || "") || ".png"}`;
  const upd = Orders.update(o.id, { status: "payment_submitted", paid_amount: paidAmount || o.price });
  const tipAmt = Math.max(0, Math.round((upd.paid_amount - upd.price) * 100) / 100);
  const e = textEmbed("paymentSubmitted", { ...C.orderVars(upd), submitted: `<t:${Math.floor(Date.now() / 1000)}:R>`, paidamount: php(upd.paid_amount), tip: tipAmt > 0 ? php(tipAmt) : null }, { accent: true });
  e.setImage(`attachment://${name}`);
  const sent = await i.channel.send({
    embeds: [e], files: [new AttachmentBuilder(buf, { name })],
    components: [row(U.ubtn("verify", "pay:verify"), U.ubtn("reject", "pay:reject"))],
  });
  Orders.update(o.id, { payment_msg_id: sent.id });
  if (userMsg) await userMsg.delete().catch(() => {});
  await C.refreshMessages(i.guild, Orders.byId(upd.id));
  return true;
}

/** The receipt is sent as a normal picture in the ticket (used when the pop-up has no upload box on the buyer’s device). */
async function proofByChannel(i, o, paid = null) {
  await i.reply({
    embeds: [themed({ accent: true, thumb: false }).setTitle("📸・ Send your receipt").setDescription("Upload your **payment screenshot** in this ticket within **3 minutes**. I’ll attach it to your order automatically.")],
    flags: EPH,
  });
  const key = `pay:${o.id}`;
  collectors.get(key)?.stop("replaced");
  const col = i.channel.createMessageCollector({ filter: (m) => m.author.id === i.user.id && m.attachments.some(isImg), max: 1, time: 180_000 });
  collectors.set(key, col);
  col.on("collect", async (m) => {
    try {
      if (await submitProof(i, o, m.attachments.find(isImg), m, paid))
        await i.editReply({ embeds: [okEmbed("Payment proof received! Staff will verify it shortly.")] }).catch(() => {});
    } catch (err) {
      logErr("payment proof", err);
      i.followUp({ embeds: [errEmbed("I couldn’t process that screenshot. Please try **Submit Payment Proof** again.")], flags: EPH }).catch(() => {});
    }
  });
  col.on("end", (_c, reason) => {
    if (collectors.get(key) === col) collectors.delete(key);
    if (reason === "time") i.editReply({ embeds: [errEmbed("Timed out — click **Submit Payment Proof** to try again.")] }).catch(() => {});
  });
}

H["pay:proof"] = async (i) => {
  const o = await C.need(i, PROOF_GUARD);
  if (!o) return;
  if (FILE_MODAL) {
    return i.showModal(
      new D.ModalBuilder()
        .setCustomId("pay:mproof")
        .setTitle("Submit Payment Proof")
        .addLabelComponents(
          new D.LabelBuilder()
            .setLabel("Payment receipt screenshot")
            .setDescription("Attach your receipt. No upload box? Just press Submit and send it in the ticket.")
            .setFileUploadComponent(new D.FileUploadBuilder().setCustomId("proof").setMinValues(0).setMaxValues(1).setRequired(false)),
          new D.LabelBuilder()
            .setLabel("Amount you sent (₱)")
            .setDescription("Leave as is. Only change it if you sent MORE than the total — the extra is a tip ♡")
            .setTextInputComponent(
              new D.TextInputBuilder().setCustomId("amount").setStyle(D.TextInputStyle.Short).setRequired(false).setMaxLength(12).setValue(String(o.price))
            )
        )
    );
  }
  return proofByChannel(i, o);
};

H["pay:mproof"] = async (i) => {
  const o = await C.need(i, PROOF_GUARD);
  if (!o) return;
  const raw = (i.fields.getTextInputValue("amount") || "").trim();
  let paid = null;
  if (raw) {
    paid = parsePrice(raw);
    if (!paid) return deny(i, "Please enter the amount as a number, e.g. `560`.");
    if (paid + 0.001 < o.price) return deny(i, `That’s less than the total (${php(o.price)}). Please send the full amount, or tell staff.`);
  }
  const att = i.fields.getUploadedFiles("proof")?.first();
  if (!att) return proofByChannel(i, o, paid); // no upload box on this device → send the picture in the ticket
  if (!isImg(att)) return deny(i, "Please attach an **image** (screenshot) of your receipt.");
  await i.deferReply({ flags: EPH });
  try {
    const ok = await submitProof(i, o, att, null, paid);
    await i.editReply({ embeds: [ok ? okEmbed("Payment proof submitted! ✓ Staff will verify it shortly.") : errEmbed("Proof was already submitted.")] });
  } catch (err) {
    logErr("payment proof", err);
    await i.editReply({ embeds: [errEmbed("I couldn’t process that screenshot. Please try again.")] });
  }
};

H["pay:verify"] = async (i) => {
  const o = await C.need(i, { staff: true, kind: "order", notClosed: true, statuses: ["payment_submitted"], msg: "There’s no pending payment to verify." });
  if (!o) return;
  if (i.user.id === o.user_id && !isAdmin(i.member)) return deny(i, "You can’t verify your own payment.");
  await i.deferUpdate();
  const upd = await C.markPaid(i.guild, i.channel, o, i.user.id);
  await i.channel.send({
    content: `<@${o.user_id}>`,
    embeds: [okEmbed(`Payment **verified** by <@${i.user.id}>! Your order #${pad(upd.number)} is now being prepared. ♡${upd.tip ? `\nThank you for the **${php(upd.tip)}** tip! ♡` : ""}`)],
  });
};

H["pay:reject"] = async (i) => {
  const o = await C.need(i, { staff: true, kind: "order", notClosed: true, statuses: ["payment_submitted"], msg: "There’s no pending payment to reject." });
  if (!o) return;
  await i.showModal(modal("pay:mreject", "Reject Payment", [{ id: "reason", label: "Reason (shown to customer)", long: true, required: false, max: 300 }]));
};

H["pay:mreject"] = async (i) => {
  const o = await C.need(i, { staff: true, kind: "order", notClosed: true, statuses: ["payment_submitted"], msg: "There’s no pending payment to reject." });
  if (!o) return;
  const reason = i.fields.getTextInputValue("reason").trim();
  await i.deferUpdate();
  const upd = Orders.update(o.id, { status: "awaiting_payment", payment_ref: null });
  await C.settlePaymentMsg(i.channel, o, `❌ Rejected by <@${i.user.id}>${reason ? `\n**Reason:** ${reason}` : ""}`);
  await C.refreshMessages(i.guild, upd);
  await i.channel.send({
    content: `<@${o.user_id}>`,
    embeds: [errEmbed(`Your payment proof was **rejected**${reason ? `: ${reason}` : "."}\nPlease press **Proceed to Payment** and submit a new proof.`)],
  });
};

/* ═════════════ router ═════════════ */
async function handle(i) {
  const id = i.customId;
  const fn = H[id] || (id.startsWith("otype:") ? H.otype : id.startsWith("order:mform:") ? H.mform : null);
  if (fn) await fn(i);
}

module.exports = { handle, paymentPayload };
