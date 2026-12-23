"use strict";
const { PermissionFlagsBits: P, AttachmentBuilder, ButtonStyle } = require("discord.js");
const { getCfg, Orders, Vouches, getKV, setKV } = require("./db");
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
  refunded: "Cancelled / Refunded",
};
const GROUP = { open: "opened", processing: "claimed", awaiting_payment: "claimed", payment_submitted: "claimed", paid: "paid", done: "done", refunded: "refunded" };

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
/** What a non-Robux order bought, e.g. "Deko items ×2" (null for Robux orders — those use "500 RBX"). */
function purchasedText(o) {
  const ents = entriesOf(o);
  if (totalRobux(ents) > 0) return null;
  const parts = ents
    .map((e) => {
      const item = e.find((x) => /item/i.test(x.label))?.value;
      const qty = e.find((x) => /quantity|qty|amount/i.test(x.label) && !isRobux(x.label))?.value;
      return [item, qty && `×${qty}`].filter(Boolean).join(" ");
    })
    .filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}
/** The item name shown on a vouch: the type ("RBX Plus") for Robux orders, the typed item for Others. */
const vouchItem = (o) => {
  const ents = entriesOf(o);
  if (totalRobux(ents) > 0 || ents.length !== 1) return itemLabel(o);
  return ents[0].find((x) => /item/i.test(x.label))?.value || itemLabel(o);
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
    quantity: joined(/quantity|qty|amount/i, /robux/i),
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
  // after the price is confirmed the add/remove buttons are no longer needed → staff get Refund / Cancel instead
  if (!canChange)
    return [row(claim, U.ubtn("editdetails", "order:form", !editable), U.ubtn("refund", "order:refund", o.status === "refunded" || !!o.closed), U.ubtn("close", "ticket:close", !!o.closed))];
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
  const catId = o.kind === "report" ? cfg.categories.reports || cfg.categories.opened : cfg.categories[GROUP[o.status]] || (o.status === "refunded" ? cfg.categories.done : null);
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
  const payload = { embeds: [e], components: [] };
  const photo = m.attachments.first();
  if (photo) {
    const buf = Buffer.from(await (await fetch(photo.url)).arrayBuffer());
    e.setImage(`attachment://${photo.name}`);
    payload.files = [new AttachmentBuilder(buf, { name: photo.name })];
    payload.attachments = [];
  }
  await m.edit(payload).catch((er) => logErr("settle", er));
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
async function postTipMessage(guild, userId, tip, extra = {}) {
  try {
    const id = getCfg().channels.tips;
    const ch = id ? await guild.channels.fetch(id).catch(() => null) : null;
    if (!ch) return null;
    const user = await guild.client.users.fetch(userId).catch(() => null);
    const e = textEmbed(
      "tipPost",
      { orderid: null, type: null, paid: null, total: null, ...extra, username: user ? user.globalName || user.username : "Someone", customer: `<@${userId}>`, amount: fmtNum(tip), tip: php(tip) },
      { accent: true, thumb: false }
    );
    return await ch.send({ embeds: [e] });
  } catch (e) {
    logErr("tip", e);
    return null;
  }
}
const postTip = (guild, o, tip) => postTipMessage(guild, o.user_id, tip, { ...orderVars(o), paid: php(o.paid_amount), total: php(o.price) });

/** /tip — staff adds a tip by hand. Inside that buyer's own ticket it joins the order (so a refund removes it too). */
async function addManualTip(guild, channelId, userId, amount, byId) {
  const o = Orders.byChannel(channelId);
  const attach = !!(o && o.kind === "order" && o.user_id === userId && o.status !== "refunded");
  const msg = await postTipMessage(guild, userId, amount, attach ? { ...orderVars(o), paid: o.paid_amount ? php(o.paid_amount) : null, total: o.price != null ? php(o.price) : null } : {});
  if (!msg) return { msg: null, attached: false };
  if (attach)
    Orders.update(o.id, {
      tip: Math.round(((o.tip || 0) + amount) * 100) / 100,
      tip_channel_id: o.tip_channel_id || msg.channelId,
      ...(o.tip_msg_id ? { tip_extra: [...(o.tip_extra || []), msg.id] } : { tip_msg_id: msg.id }),
    });
  else {
    const list = getKV("manual_tips", []);
    list.push({ user_id: userId, amount, by: byId, at: Date.now(), msg_id: msg.id, channel_id: msg.channelId });
    setKV("manual_tips", list);
  }
  return { msg, attached: attach };
}

async function markPaid(guild, ch, o, staffId, how = "Verified") {
  o = Orders.update(o.id, { status: "paid", verified_by: staffId, paid_at: Date.now() });
  const tip = o.paid_amount && o.price && o.paid_amount > o.price ? Math.round((o.paid_amount - o.price) * 100) / 100 : 0;
  if (tip > 0) {
    o = Orders.update(o.id, { tip });
    const tm = await postTip(guild, o, tip);
    if (tm) o = Orders.update(o.id, { tip_msg_id: tm.id, tip_channel_id: tm.channelId });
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
  await syncVouchRoles(guild, o.user_id); // → "no vouch" role until they vouch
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

/* ═════════ vouch gate: finished orders that were never vouched ═════════ */
/** Completed orders (finished after the gate started) the buyer hasn’t vouched yet, oldest first. */
function unvouchedOrders(userId) {
  const g = getCfg().vouchGate || {};
  if (g.enabled === false) return [];
  return Orders.all()
    .filter((o) => o.user_id === userId && o.kind === "order" && o.status === "done" && !o.vouched && (o.done_at || 0) >= (g.since || 0))
    .sort((a, b) => a.done_at - b.done_at);
}
/** A manual vouch covers the buyer’s oldest unvouched order. */
function consumeOldestUnvouched(userId) {
  const o = unvouchedOrders(userId)[0];
  if (o) Orders.update(o.id, { vouched: 1, vouch_manual: 1 });
  return o || null;
}
/** "No vouch" role while an order is unvouched; "Vouched" role once they have vouched. */
async function syncVouchRoles(guild, userId) {
  try {
    const { vouched, novouch } = getCfg().roles;
    if (!vouched && !novouch) return;
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) return;
    const set = async (id, on) => {
      if (!id || !guild.roles.cache.has(id)) return;
      const has = member.roles.cache.has(id);
      if (on && !has) await member.roles.add(id, "vouch status").catch((e) => logErr("role add (is my role above it?)", e));
      if (!on && has) await member.roles.remove(id, "vouch status").catch((e) => logErr("role remove", e));
    };
    await set(novouch, unvouchedOrders(userId).length > 0);
    await set(vouched, Vouches.byUser(userId).length > 0);
  } catch (e) {
    logErr("vouch roles", e);
  }
}
/** The "you did not vouch this order!" message (null when the buyer is clear to order). */
async function vouchRequiredPayload(guild, userId) {
  const list = unvouchedOrders(userId);
  if (!list.length) return null;
  const o = list[0];
  const ch = await guild.channels.fetch(o.channel_id).catch(() => null);
  const e = textEmbed("vouchRequired", { ...orderVars(o), ticket: ch ? `<#${ch.id}>` : "`/vouch add`", count: String(list.length) }, { accent: true });
  return { embeds: [e], components: ch ? [row(U.linkBtn("Go to my ticket", ch.url, "🎫"))] : [] };
}

/** Cancel / refund an order. A tip that was announced in the tips channel is deleted. (Sending the money back is manual.) */
async function refundOrder(guild, ch, o, staff, reason) {
  const hadPayment = o.status === "payment_submitted";
  let tipRemoved = null; // null = no tip post, true = deleted, false = couldn't delete
  const tipIds = [o.tip_msg_id, ...(o.tip_extra || [])].filter(Boolean);
  if (tipIds.length && o.tip_channel_id) {
    const tch = await guild.channels.fetch(o.tip_channel_id).catch(() => null);
    for (const id of tipIds) {
      const m = tch ? await tch.messages.fetch(id).catch(() => null) : null;
      if (m) tipRemoved = (tipRemoved ?? true) && (await m.delete().then(() => true).catch(() => false));
    }
  }
  const oldTip = o.tip || 0;
  o = Orders.update(o.id, { status: "refunded", refunded_by: staff.id, refunded_at: Date.now(), refund_reason: reason || null, tip: 0, tip_refunded: oldTip, tip_msg_id: null, tip_extra: [] });
  if (hadPayment) await settlePaymentMsg(ch, o, `↩️ Cancelled by <@${staff.id}>`);
  await syncVouchRoles(guild, o.user_id);
  await syncTicket(guild, o);
  await refreshMessages(guild, o);
  await ch.send({
    content: `<@${o.user_id}>`,
    embeds: [
      textEmbed("orderRefunded", { ...orderVars(o), staff: `<@${staff.id}>`, reason: reason || null, tipnote: oldTip > 0 ? `Your tip of ${php(oldTip)} was removed too.` : null }, { accent: true }),
    ],
  });
  await logSend(guild, {
    embeds: [
      themed({ thumb: false })
        .setTitle("↩️ Order cancelled / refunded")
        .setDescription(`**Order:** #${pad(o.number)} • ${o.type_label}\n**Customer:** <@${o.user_id}>\n**Amount:** ${php(o.price)}${oldTip ? ` (+ ${php(oldTip)} tip)` : ""}\n**By:** <@${staff.id}>${reason ? `\n**Reason:** ${reason}` : ""}`),
    ],
  });
  return { order: o, tipRemoved, oldTip };
}
const refundNote = (r) =>
  `${r.oldTip > 0 ? (r.tipRemoved === true ? "\n-# The tip post was deleted ✓" : r.tipRemoved === false ? "\n-# I couldn’t delete the tip post — please delete it by hand." : "\n-# No tip post was found to delete.") : ""}\n-# Remember to send the refund manually.`;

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
  STATUS_TEXT, isRobux, shortLabel, fmtVal, nameFor, need, purchasedText, vouchItem, unvouchedOrders, consumeOldestUnvouched, syncVouchRoles, vouchRequiredPayload, addManualTip, refundOrder, refundNote, postTip, fmtNum, separate, formPayload, postOrderMessages, appendEntry, editFormMsg, deleteMsgs, sendCloseDM, closeNote, orderVars, entriesOf, totalRobux, fieldBlock, itemLabel, MAX_ENTRIES, detailsEmbeds, detailsRows, confirmEmbed, confirmRows, detailsPayload, confirmPayload,
  getChannel, ticketOverwrites, syncTicket, refreshMessages, postConfirm, settlePaymentMsg, logSend,
  claimOrder, markPaid, completeOrder, makeTranscript, logTranscript, closeTicket, reopenTicket,
};
