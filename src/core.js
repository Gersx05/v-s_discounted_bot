"use strict";
const { PermissionFlagsBits: P, AttachmentBuilder, ButtonStyle } = require("discord.js");
const { getCfg, Orders } = require("./db");
const U = require("./util");
const { pad, php, rbx, sanitize, parseInt0, isStaff, themed, textEmbed, errEmbed, okEmbed, deny, btn, row, logErr } = U;

/* ═════════════ status helpers ═════════════ */
const STATUS_TEXT = {
  open: "Awaiting Confirmation",
  processing: "Processing",
  awaiting_payment: "Awaiting Payment",
  payment_submitted: "Payment submitted — awaiting verification",
  paid: "Paid ✓ — preparing your order",
  done: "Completed ✓",
};
const GROUP = { open: "opened", processing: "claimed", awaiting_payment: "claimed", payment_submitted: "claimed", paid: "paid", done: "done" };

const isRobux = (l) => /robux/i.test(l);
const shortLabel = (l) => l.replace(/^roblox\s+/i, "");
const fmtVal = (f) => (isRobux(f.label) ? rbx(parseInt0(f.value)) : f.value);
const statusLine = (o) => `${STATUS_TEXT[o.status]}${o.closed ? " • 🔒 Closed" : ""}`;
const fieldLines = (entry) => entry.map((f) => `**${f.label}:** ${fmtVal(f)}`);

// One ticket can hold several order forms (e.g. buying for multiple accounts). Form #1 lives in o.fields, the rest in o.more.
const MAX_ENTRIES = 8;
const entriesOf = (o) => [o.fields, ...(o.more || [])].filter((e) => e && e.length);
const entryRobux = (e) => {
  const a = e.find((x) => isRobux(x.label));
  return a ? parseInt0(a.value) || 0 : 0;
};
const totalRobux = (ents) => ents.reduce((sum, e) => sum + entryRobux(e), 0);
const fieldBlock = (o) => {
  const ents = entriesOf(o);
  return ents.length <= 1
    ? fieldLines(ents[0] || []).join("\n")
    : ents.map((e, n) => `**Order ${n + 1}**\n${fieldLines(e).join("\n")}`).join("\n\n");
};
const itemLabel = (o) => (entriesOf(o).length > 1 ? `${o.type_label} ×${entriesOf(o).length}` : o.type_label);

function nameFor(o, cfg = getCfg()) {
  const key = o.kind === "report" ? "report" : GROUP[o.status];
  return (cfg.naming[key] || "{user}-{num}")
    .replace("{user}", sanitize(o.username))
    .replace("{num}", pad(o.number))
    .slice(0, 100);
}

/* ═════════════ guard used by buttons + slash commands ═════════════ */
async function need(i, opt = {}) {
  const o = Orders.byChannel(i.channelId);
  if (!o) {
    await deny(i, "This only works inside an active shop ticket.");
    return null;
  }
  const staff = isStaff(i.member);
  const owner = i.user.id === o.user_id;
  if (opt.staff && !staff) return void (await deny(i, "Only **staff** can do this.")), null;
  if (opt.owner && !owner) return void (await deny(i, "Only the ticket owner can do this.")), null;
  if (opt.ownerOrStaff && !(owner || staff)) return void (await deny(i, "This isn’t your ticket.")), null;
  if (opt.kind && o.kind !== opt.kind) return void (await deny(i, `This only works in ${opt.kind} tickets.`)), null;
  if (opt.notClosed && o.closed) return void (await deny(i, "This ticket is closed. Reopen it first.")), null;
  if (opt.statuses && !opt.statuses.includes(o.status))
    return void (await deny(i, opt.msg || `Not available while the order is **${STATUS_TEXT[o.status]}**.`)), null;
  return o;
}

/* ═════════════ embeds + rows ═════════════ */
function orderVars(o) {
  const ents = entriesOf(o);
  const pick = (e, re, ex) => e.find((x) => re.test(x.label) && !(ex && ex.test(x.label)))?.value ?? null;
  const joined = (re, ex) => {
    const v = ents.map((e) => pick(e, re, ex)).filter((x) => x != null);
    return v.length ? v.join(", ") : null;
  };
  const hasAmt = ents.some((e) => e.some((x) => isRobux(x.label)));
  const total = totalRobux(ents);
  const staff = o.claimed_by ? `<@${o.claimed_by}>` : null;
  const vars = {
    customer: `<@${o.user_id}>`, orderid: `#${pad(o.number)}`, type: o.type_label, status: statusLine(o), count: String(ents.length),
    username: joined(/user\s*name/i, /display/i), displayname: joined(/display/i), game: joined(/game/i), item: joined(/item/i),
    amount: hasAmt ? total.toLocaleString("en-US") : null, robux: hasAmt ? rbx(total) : null,
    total: o.price != null ? php(o.price) : null, staff, claimedby: staff, fields: fieldBlock(o),
  };
  (ents[0] || []).slice(0, 4).forEach((x, idx) => (vars[`field${idx + 1}`] = x.value));
  return vars;
}

// New-style tickets keep every embed in its OWN message (easy to copy on phones). form_msg_ids marks them.
const separate = (o) => Array.isArray(o.form_msg_ids);

function formEmbedFor(o, n) {
  const ents = entriesOf(o);
  const f = textEmbed(
    "orderForm",
    { ...orderVars(o), header: o.header, formfields: ents[n].map((x) => `✦ ${shortLabel(x.label)}: ${x.value}`).join("\n"), entry: String(n + 1) },
    { thumb: false }
  );
  if (ents.length > 1) f.setTitle(`✦ Order ${n + 1} of ${ents.length}`);
  return f;
}
const detailsEmbed = (o) => textEmbed("orderDetails", orderVars(o), { accent: true });
// old-style: one message holding every embed (tickets opened before this update keep working)
const detailsEmbeds = (o) => [...entriesOf(o).map((_, n) => formEmbedFor(o, n)), detailsEmbed(o)];

function detailsRows(o) {
  const claim =
    o.status === "open"
      ? U.ubtn("claim", "order:claim", !!o.closed)
      : o.status === "processing"
      ? U.ubtn("setprice", "order:claim", !!o.closed)
      : U.ubtn("claimed", "order:claim", true);
  const editable = ["open", "processing", "awaiting_payment"].includes(o.status) && !o.closed;
  const count = entriesOf(o).length;
  const canChange = ["open", "processing"].includes(o.status) && !o.closed;
  return [
    row(
      claim,
      U.ubtn("editdetails", "order:form", !editable),
      U.ubtn("addentry", "order:add", !(canChange && count >= 1 && count < MAX_ENTRIES)),
      U.ubtn("removeentry", "order:remove", !(canChange && count > 1)),
      U.ubtn("close", "ticket:close", !!o.closed)
    ),
  ];
}

function confirmEmbed(o) {
  return textEmbed("orderConfirmed", orderVars(o), { accent: true });
}
const confirmRows = (o) => [
  row(U.ubtn("pay", "pay:start", !(o.status === "awaiting_payment" && !o.closed))),
];
const detailsPayload = (o) => (separate(o) ? U.pack([detailsEmbed(o)], detailsRows(o)) : U.pack(detailsEmbeds(o), detailsRows(o)));
const formPayload = (o, n) => U.pack([formEmbedFor(o, n)], []);
const confirmPayload = (o) => U.pack([confirmEmbed(o)], confirmRows(o));

/* ═════════════ channel plumbing ═════════════ */
const getChannel = (guild, o) => guild.channels.fetch(o.channel_id).catch(() => null);

function ticketOverwrites(guild, userId, cfg = getCfg()) {
  const staffPerms = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks, P.ManageMessages];
  const ow = [
    { id: guild.id, deny: [P.ViewChannel] },
    { id: userId, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks] },
    { id: guild.members.me.id, allow: [...staffPerms, P.ManageChannels] },
  ];
  for (const id of new Set([...cfg.roles.staff, ...cfg.roles.admin])) if (guild.roles.cache.has(id)) ow.push({ id, allow: staffPerms });
  return ow;
}

/** Move + rename a ticket to match its status. Rename is fire-and-forget (Discord limits renames to 2 / 10 min / channel). */
async function syncTicket(guild, o) {
  const cfg = getCfg();
  const ch = await getChannel(guild, o);
  if (!ch) return null;
  const catId = o.kind === "report" ? cfg.categories.reports || cfg.categories.opened : cfg.categories[GROUP[o.status]];
  if (catId && ch.parentId !== catId) {
    const cat = await guild.channels.fetch(catId).catch(() => null);
    if (cat) await ch.setParent(cat, { lockPermissions: false }).catch((e) => logErr("move (category full?)", e));
  }
  const name = nameFor(o, cfg);
  if (ch.name !== name) ch.setName(name).catch((e) => logErr("rename", e));
  return ch;
}

const deleteMsgs = async (ch, ids) => {
  for (const id of ids.filter(Boolean)) await ch.messages.delete(id).catch(() => {});
};

/** Every order form as its own message, then the ORDER DETAILS card (with the buttons) last. */
async function postOrderMessages(ch, o) {
  const ids = [];
  for (let n = 0; n < entriesOf(o).length; n++) ids.push((await ch.send(formPayload(o, n))).id);
  const d = await ch.send(detailsPayload({ ...o, form_msg_ids: ids }));
  return Orders.update(o.id, { form_msg_ids: ids, details_msg_id: d.id });
}
/** A new order form goes in as its own message; the details card moves back to the bottom. */
async function appendEntry(ch, o) {
  const m = await ch.send(formPayload(o, entriesOf(o).length - 1));
  await deleteMsgs(ch, [o.details_msg_id]);
  const ids = [...(o.form_msg_ids || []), m.id];
  const d = await ch.send(detailsPayload({ ...o, form_msg_ids: ids }));
  return Orders.update(o.id, { form_msg_ids: ids, details_msg_id: d.id });
}
async function editFormMsg(ch, o, n) {
  const id = (o.form_msg_ids || [])[n];
  const m = id ? await ch.messages.fetch(id).catch(() => null) : null;
  if (m) await m.edit(formPayload(o, n)).catch((e) => logErr("edit form", e));
}

async function refreshMessages(guild, o) {
  const ch = await getChannel(guild, o);
  if (!ch) return;
  const edit = async (id, payload) => {
    if (!id) return;
    const m = await ch.messages.fetch(id).catch(() => null);
    if (m) await m.edit(payload).catch((e) => logErr("refresh", e));
  };
  if (o.kind === "order" && o.fields.length) {
    await edit(o.details_msg_id, detailsPayload(o));
    if (separate(o)) for (let n = 0; n < o.form_msg_ids.length; n++) await edit(o.form_msg_ids[n], formPayload(o, n));
  }
  if (o.confirm_msg_id) await edit(o.confirm_msg_id, confirmPayload(o));
}

async function postConfirm(ch, o) {
  const payload = confirmPayload(o);
  const old = o.confirm_msg_id ? await ch.messages.fetch(o.confirm_msg_id).catch(() => null) : null;
  if (old) return old.edit(payload);
  const m = await ch.send(payload);
  Orders.update(o.id, { confirm_msg_id: m.id });
  return m;
}

async function settlePaymentMsg(ch, o, text) {
  if (!o.payment_msg_id) return;
  const m = await ch.messages.fetch(o.payment_msg_id).catch(() => null);
  if (!m || !m.embeds[0]) return;
  const { EmbedBuilder } = require("discord.js");
  const e = EmbedBuilder.from(m.embeds[0]).addFields({ name: "Verification", value: text });
  // Point at the attached file again (not its web link). Otherwise Discord also shows the photo as a loose
  // attachment above the card after the edit.
  const photo = m.attachments.first();
  if (photo) e.setImage(`attachment://${photo.name}`);
  await m.edit({ embeds: [e], components: [] }).catch((er) => logErr("settle", er));
}

const logSend = async (guild, payload) => {
  const id = getCfg().channels.logs;
  if (!id) return null;
  const ch = await guild.channels.fetch(id).catch(() => null);
  return ch ? ch.send(payload).catch((e) => logErr("log", e)) : null;
};

/* ═════════════ order lifecycle ═════════════ */
async function claimOrder(guild, o, staffId) {
  o = Orders.update(o.id, { claimed_by: staffId, claimed_at: Date.now(), status: o.kind === "order" ? "processing" : o.status });
  await syncTicket(guild, o);
  await refreshMessages(guild, o);
  return o;
}

const fmtNum = (n) => (Number.isInteger(n) ? n.toLocaleString("en-US") : Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** Anything paid above the set price is a tip → announced in the tips channel. */
async function postTip(guild, o, tip) {
  try {
    const id = getCfg().channels.tips;
    const ch = id ? await guild.channels.fetch(id).catch(() => null) : null;
    if (!ch) return false;
    const user = await guild.client.users.fetch(o.user_id).catch(() => null);
    const e = textEmbed(
      "tipPost",
      { ...orderVars(o), username: user ? user.globalName || user.username : "Someone", customer: `<@${o.user_id}>`, amount: fmtNum(tip), tip: php(tip), paid: php(o.paid_amount), total: php(o.price) },
      { accent: true, thumb: false }
    );
    await ch.send({ embeds: [e] });
    return true;
  } catch (e) {
    logErr("tip", e);
    return false;
  }
}

async function markPaid(guild, ch, o, staffId, how = "Verified") {
  o = Orders.update(o.id, { status: "paid", verified_by: staffId, paid_at: Date.now() });
  const tip = o.paid_amount && o.price && o.paid_amount > o.price ? Math.round((o.paid_amount - o.price) * 100) / 100 : 0;
  if (tip > 0) {
    o = Orders.update(o.id, { tip });
    await postTip(guild, o, tip);
  }
  await settlePaymentMsg(ch, o, `✅ ${how} by <@${staffId}>`);
  await syncTicket(guild, o);
  await refreshMessages(guild, o);
  return o;
}

async function completeOrder(guild, ch, o, staff) {
  o = Orders.update(o.id, { status: "done", done_at: Date.now() });
  await syncTicket(guild, o);
  await refreshMessages(guild, o);
  await ch.send(U.pack([textEmbed("orderCompleted", {}, { accent: true, banner: true })], [row(U.ubtn("vouch", "vouch:start"))], { content: `<@${o.user_id}>` }));
  await logSend(guild, {
    embeds: [
      themed({ accent: true, thumb: false })
        .setTitle("✦ Transaction Recorded")
        .setDescription(
          [
            `**Order:** #${pad(o.number)} • ${o.type_label}`,
            `**Customer:** <@${o.user_id}>`,
            `**Robux:** ${rbx(o.robux)}`,
            `**Total:** ${php(o.price)}`,
            `**Processed by:** <@${o.claimed_by}> • **Verified by:** <@${o.verified_by}>`,
            `**Completed by:** <@${staff.id}>`,
          ].join("\n")
        ),
    ],
  });
  return o;
}

/* ═════════════ close / reopen / transcript ═════════════ */
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function makeTranscript(ch) {
  const all = [];
  let before;
  while (all.length < 5000) {
    const batch = await ch.messages.fetch({ limit: 100, before });
    if (!batch.size) break;
    all.push(...batch.values());
    before = batch.last().id;
  }
  all.reverse();
  const body = all
    .map((m) => {
      const emb = m.embeds
        .map(
          (e) =>
            `<div class="e"><b>${esc(e.title || "")}</b><br>${esc(e.description || "").replace(/\n/g, "<br>")}${(e.fields || [])
              .map((f) => `<br><b>${esc(f.name)}</b>: ${esc(f.value)}`)
              .join("")}</div>`
        )
        .join("");
      const att = [...m.attachments.values()]
        .map((a) => (a.contentType?.startsWith("image/") ? `<br><img src="${esc(a.url)}">` : `<br><a href="${esc(a.url)}">${esc(a.name)}</a>`))
        .join("");
      return `<div class="m"><img class="av" src="${esc(m.author.displayAvatarURL({ size: 64 }))}"><div><b>${esc(m.author.tag)}</b> <span>${m.createdAt.toISOString()}</span><p>${esc(m.content).replace(/\n/g, "<br>")}</p>${emb}${att}</div></div>`;
    })
    .join("\n");
  const html = `<!doctype html><meta charset="utf-8"><title>${esc(ch.name)}</title><style>
body{background:#0B1739;color:#fff;font:14px system-ui;padding:24px;max-width:900px;margin:auto}
h1{color:#87CEFA}.m{display:flex;gap:10px;margin:12px 0}.av{width:36px;height:36px;border-radius:50%}
span{color:#87CEFA99;font-size:11px}p{margin:2px 0}.e{border-left:3px solid #87CEFA;padding:6px 10px;margin:4px 0;background:#ffffff10}
img:not(.av){max-width:360px;border-radius:8px}a{color:#87CEFA}</style>
<h1>♐ ${esc(ch.name)} — transcript</h1><p>${all.length} messages • generated ${new Date().toISOString()}</p>${body}`;
  return { count: all.length, name: `transcript-${ch.name}.html`, buffer: Buffer.from(html, "utf8") };
}

async function logTranscript(guild, ch, o, by) {
  const t = await makeTranscript(ch);
  await logSend(guild, {
    embeds: [
      themed({ thumb: false })
        .setTitle("📜・ Ticket Transcript")
        .setDescription(
          `**Ticket:** #${ch.name}\n**Customer:** <@${o.user_id}>\n**Status:** ${STATUS_TEXT[o.status] || "—"}\n**Messages:** ${t.count}\n**Requested by:** <@${by.id}>`
        ),
    ],
    files: [new AttachmentBuilder(t.buffer, { name: t.name })],
  });
  return t;
}

/** "Your order has been sent" DM — only for completed orders, once, and only if enabled (/settings dm). */
async function sendCloseDM(guild, ch, o) {
  if (o.kind !== "order" || o.status !== "done" || o.close_dm_sent) return null;
  if (getCfg().closeDM?.enabled === false) return null;
  try {
    const user = await guild.client.users.fetch(o.user_id);
    const e = textEmbed("closeDM", { ...orderVars(o), name: user.globalName || user.username, ticket: `#${ch.name}`, user: `<@${o.user_id}>` });
    await user.send({ embeds: [e] });
    Orders.update(o.id, { close_dm_sent: 1 });
    return true;
  } catch (e) {
    logErr("close DM", e);
    return false;
  }
}
const closeNote = (r) => (r?.dm === true ? "\n-# The buyer was sent a DM ✓" : r?.dm === false ? "\n-# I couldn’t DM the buyer — their DMs may be closed." : "");

async function closeTicket(guild, ch, o, by) {
  await logTranscript(guild, ch, o, by);
  o = Orders.update(o.id, { closed: 1 });
  await ch.permissionOverwrites.edit(o.user_id, { SendMessages: false }).catch((e) => logErr("lock", e));
  await refreshMessages(guild, o);
  await ch.send({
    embeds: [themed({ thumb: false }).setTitle("🔒・ Ticket Closed").setDescription(`Closed by <@${by.id}>.\nA transcript was saved to the logs.`)],
    components: [row(U.ubtn("reopen", "ticket:reopen"), U.ubtn("delete", "ticket:delete"))],
  });
  const dm = await sendCloseDM(guild, ch, o);
  return { order: o, dm };
}

async function reopenTicket(guild, ch, o) {
  o = Orders.update(o.id, { closed: 0 });
  await ch.permissionOverwrites.edit(o.user_id, { SendMessages: true }).catch((e) => logErr("unlock", e));
  await refreshMessages(guild, o);
  return o;
}

module.exports = {
  STATUS_TEXT, isRobux, shortLabel, fmtVal, nameFor, need, postTip, fmtNum, separate, formPayload, postOrderMessages, appendEntry, editFormMsg, deleteMsgs, sendCloseDM, closeNote, orderVars, entriesOf, totalRobux, fieldBlock, itemLabel, MAX_ENTRIES, detailsEmbeds, detailsRows, confirmEmbed, confirmRows, detailsPayload, confirmPayload,
  getChannel, ticketOverwrites, syncTicket, refreshMessages, postConfirm, settlePaymentMsg, logSend,
  claimOrder, markPaid, completeOrder, makeTranscript, logTranscript, closeTicket, reopenTicket,
};
