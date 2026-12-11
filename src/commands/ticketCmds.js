"use strict";
const { SlashCommandBuilder, AttachmentBuilder } = require("discord.js");
const { Orders } = require("../db");
const U = require("../util");
const C = require("../core");
const { EPH, pad, php, rbx, themed, isAdmin, isStaff, parsePrice, deny, success, okEmbed, errEmbed } = U;

const cmd = (name, desc) => new SlashCommandBuilder().setName(name).setDescription(desc).setDMPermission(false);

const claim = {
  data: cmd("claim", "📋 Claim this ticket"),
  async execute(i) {
    const o = await C.need(i, { staff: true, notClosed: true });
    if (!o) return;
    if (o.claimed_by) return deny(i, `Already claimed by <@${o.claimed_by}>.`);
    if (o.kind === "order" && o.status !== "open") return deny(i, "This order can’t be claimed right now.");
    await i.deferReply({ flags: EPH });
    await C.claimOrder(i.guild, o, i.user.id);
    await i.editReply({ embeds: [okEmbed(`You claimed #${pad(o.number)}. ${o.kind === "order" ? "Use `/price` to confirm the total." : ""}`)] });
  },
};

const unclaim = {
  data: cmd("unclaim", "↩️ Release a claimed ticket"),
  async execute(i) {
    const o = await C.need(i, { staff: true, notClosed: true });
    if (!o) return;
    if (!o.claimed_by) return deny(i, "This ticket isn’t claimed.");
    if (o.claimed_by !== i.user.id && !isAdmin(i.member)) return deny(i, `Only <@${o.claimed_by}> or an admin can release this ticket.`);
    if (o.kind === "order" && !["processing", "awaiting_payment"].includes(o.status))
      return deny(i, "You can only release an order before payment is submitted.");
    await i.deferReply({ flags: EPH });
    const ch = i.channel;
    if (o.confirm_msg_id) await ch.messages.fetch(o.confirm_msg_id).then((m) => m.delete()).catch(() => {});
    const upd = Orders.update(o.id, { claimed_by: null, claimed_at: null, price: null, confirm_msg_id: null, status: o.kind === "order" ? "open" : o.status });
    await C.syncTicket(i.guild, upd);
    await C.refreshMessages(i.guild, upd);
    await i.editReply({ embeds: [okEmbed("Ticket released back to the queue.")] });
  },
};

const price = {
  data: cmd("price", "💰 Set or update an order’s total price").addNumberOption((o) => o.setName("amount").setDescription("Total in PHP").setRequired(true).setMinValue(1)),
  async execute(i) {
    let o = await C.need(i, { staff: true, kind: "order", notClosed: true, statuses: ["open", "processing", "awaiting_payment"], msg: "The price is locked once payment proof is submitted." });
    if (!o) return;
    if (!o.fields.length) return deny(i, "The customer hasn’t submitted the order form yet.");
    if (o.claimed_by && o.claimed_by !== i.user.id && !isAdmin(i.member)) return deny(i, `Claimed by <@${o.claimed_by}>.`);
    const amount = parsePrice(i.options.getNumber("amount"));
    if (!amount) return deny(i, "Invalid amount.");
    await i.deferReply({ flags: EPH });
    o = Orders.update(o.id, { price: amount, claimed_by: i.user.id, claimed_at: o.claimed_at || Date.now(), status: "awaiting_payment" });
    const ch = await C.syncTicket(i.guild, o);
    await C.refreshMessages(i.guild, o);
    await C.postConfirm(ch, Orders.byId(o.id));
    await i.editReply({ embeds: [okEmbed(`Total set to **${php(amount)}** and the confirmation was sent.`)] });
  },
};

const paid = {
  data: cmd("paid", "✅ Manually verify payment for this order").addNumberOption((o) => o.setName("amount").setDescription("Amount actually received in PHP — anything above the price becomes a tip").setMinValue(1)),
  async execute(i) {
    const o = await C.need(i, { staff: true, kind: "order", notClosed: true, statuses: ["processing", "awaiting_payment", "payment_submitted"], msg: "This order isn’t waiting for payment verification." });
    if (!o) return;
    if (!o.price) return deny(i, "Set a price first with `/price`.");
    if (i.user.id === o.user_id && !isAdmin(i.member)) return deny(i, "You can’t verify your own payment.");
    const amt = i.options.getNumber("amount");
    if (amt && amt + 0.001 < o.price) return deny(i, `That’s less than the price (${php(o.price)}).`);
    await i.deferReply({ flags: EPH });
    const cur = amt ? Orders.update(o.id, { paid_amount: amt }) : o;
    const done = await C.markPaid(i.guild, i.channel, cur, i.user.id, "Manually verified");
    await i.channel.send({ content: `<@${o.user_id}>`, embeds: [okEmbed(`Payment **verified** by <@${i.user.id}>! Your order #${pad(o.number)} is now being prepared. ♡${done.tip ? `\nThank you for the **${php(done.tip)}** tip! ♡` : ""}`)] });
    await i.editReply({ embeds: [okEmbed("Marked as paid.")] });
  },
};

const done = {
  data: cmd("done", "🎉 Complete this paid order"),
  async execute(i) {
    const o = await C.need(i, { staff: true, kind: "order", notClosed: true, statuses: ["paid"], msg: "Only **verified paid** orders can be completed." });
    if (!o) return;
    await i.deferReply({ flags: EPH });
    await C.completeOrder(i.guild, i.channel, o, i.user);
    await i.editReply({ embeds: [okEmbed(`Order #${pad(o.number)} completed and recorded. 💙`)] });
  },
};

const refund = {
  data: cmd("refund", "↩️ Cancel / refund this order (also deletes its tip post)").addStringOption((o) => o.setName("reason").setDescription("Reason shown to the buyer").setMaxLength(300)),
  async execute(i) {
    const o = await C.need(i, { staff: true, kind: "order", notClosed: true, statuses: ["open", "processing", "awaiting_payment", "payment_submitted", "paid", "done"], msg: "This order is already cancelled." });
    if (!o) return;
    await i.deferReply({ flags: EPH });
    const r = await C.refundOrder(i.guild, i.channel, o, i.user, i.options.getString("reason"));
    await i.editReply({ embeds: [okEmbed(`Order #${pad(o.number)} cancelled.${C.refundNote(r)}`)] });
  },
};

const close = {
  data: cmd("close", "🔒 Close this ticket (saves a transcript)"),
  async execute(i) {
    const o = await C.need(i, { staff: true, notClosed: true });
    if (!o) return;
    await i.deferReply({ flags: EPH });
    const r = await C.closeTicket(i.guild, i.channel, o, i.user);
    await i.editReply({ embeds: [okEmbed(`Ticket closed and transcript logged.${C.closeNote(r)}`)] });
  },
};

const reopen = {
  data: cmd("reopen", "🔓 Reopen a closed ticket"),
  async execute(i) {
    const o = await C.need(i, { staff: true });
    if (!o) return;
    if (!o.closed) return deny(i, "This ticket isn’t closed.");
    await C.reopenTicket(i.guild, i.channel, o);
    await success(i, "Ticket reopened.");
  },
};

const rename = {
  data: cmd("rename", "✏️ Rename this ticket").addStringOption((o) => o.setName("name").setDescription("New channel name").setRequired(true).setMaxLength(90)),
  async execute(i) {
    const o = await C.need(i, { staff: true });
    if (!o) return;
    const name = i.options.getString("name").toLowerCase().replace(/[^a-z0-9-_]+/g, "-").replace(/^-+|-+$/g, "");
    if (!name) return deny(i, "Please use letters or numbers.");
    await success(i, `Renaming to \`${name}\`… (Discord limits renames to 2 per 10 minutes)\n-# The name resets to the standard format at the next status change.`);
    i.channel.setName(name).catch(() => {});
  },
};

const add = {
  data: cmd("add", "➕ Add a member to this ticket").addUserOption((o) => o.setName("user").setDescription("Member to add").setRequired(true)),
  async execute(i) {
    const o = await C.need(i, { staff: true, notClosed: true });
    if (!o) return;
    const u = i.options.getUser("user");
    if (u.bot) return deny(i, "Bots can’t be added.");
    await i.channel.permissionOverwrites.edit(u.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true });
    await success(i, `Added ${u} to the ticket.`);
  },
};

const remove = {
  data: cmd("remove", "➖ Remove a member from this ticket").addUserOption((o) => o.setName("user").setDescription("Member to remove").setRequired(true)),
  async execute(i) {
    const o = await C.need(i, { staff: true, notClosed: true });
    if (!o) return;
    const u = i.options.getUser("user");
    if (u.id === o.user_id) return deny(i, "You can’t remove the ticket owner. Close the ticket instead.");
    if (u.id === i.client.user.id) return deny(i, "I need to stay here ♡");
    await i.channel.permissionOverwrites.delete(u.id).catch(() => {});
    await success(i, `Removed ${u} from the ticket.`);
  },
};

const transcript = {
  data: cmd("transcript", "📜 Generate a transcript of this ticket"),
  async execute(i) {
    const o = await C.need(i, { staff: true });
    if (!o) return;
    await i.deferReply({ flags: EPH });
    const t = await C.logTranscript(i.guild, i.channel, o, i.user);
    await i.editReply({ embeds: [okEmbed(`Transcript saved to the logs channel (${t.count} messages).`)], files: [new AttachmentBuilder(t.buffer, { name: t.name })] });
  },
};

const order = {
  data: cmd("order", "🧾 Order tools").addSubcommand((s) =>
    s.setName("info").setDescription("Retrieve transaction information")
      .addIntegerOption((o) => o.setName("id").setDescription("Order number (default: this ticket)").setMinValue(1))
  ),
  async execute(i) {
    if (!isStaff(i.member)) return deny(i, "Only **staff** can look up orders.");
    const n = i.options.getInteger("id");
    const o = n ? Orders.byNumber("order", n) : Orders.byChannel(i.channelId);
    if (!o || o.kind !== "order") return deny(i, "I couldn’t find that order.");
    const ts = (t) => (t ? `<t:${Math.floor(t / 1000)}:f>` : "—");
    const e = themed({ accent: true })
      .setTitle(`🧾・ Order #${pad(o.number)}`)
      .setDescription(
        [
          `**Customer:** <@${o.user_id}>`,
          `**Type:** ${o.type_label}`,
          C.fieldBlock(o),
          `**Total:** ${php(o.price)}`,
          `**Status:** ${C.STATUS_TEXT[o.status]}${o.closed ? " • 🔒 closed" : ""}`,
          `**Processed by:** ${o.claimed_by ? `<@${o.claimed_by}>` : "—"}`,
          `**Payment ref:** ${o.payment_ref ? `\`${o.payment_ref}\`` : "—"}`,
          `**Verified by:** ${o.verified_by ? `<@${o.verified_by}>` : "—"}`,
          `**Vouched:** ${o.vouched ? "💙 yes" : "no"}`,
          `**Created:** ${ts(o.created_at)}\n**Paid:** ${ts(o.paid_at)}\n**Completed:** ${ts(o.done_at)}`,
          `**Ticket:** <#${o.channel_id}>`,
        ].join("\n")
      );
    return i.reply({ embeds: [e], flags: EPH });
  },
};

module.exports = [claim, unclaim, price, paid, done, refund, close, reopen, rename, add, remove, transcript, order];
