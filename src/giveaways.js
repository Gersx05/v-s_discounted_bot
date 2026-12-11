"use strict";
// Giveaways: Join button, live time-remaining, auto-end, winners announcement, reroll. Every embed is editable (/settings edit key:giveaway…).
const crypto = require("crypto");
const { PermissionFlagsBits: P } = require("discord.js");
const { Giveaways } = require("./db");
const U = require("./util");
const { EPH, textEmbed, deny, btn, row, logErr, ButtonStyle } = U;

const ts = (ms, f) => `<t:${Math.floor(ms / 1000)}:${f}>`;

/** "1d12h30m" → milliseconds (null if it can't be read) */
function parseDuration(input) {
  const s = String(input).toLowerCase().replace(/\s+/g, "");
  const units = { w: 6048e5, d: 864e5, h: 36e5, m: 6e4, s: 1e3 };
  const re = /(\d+)([wdhms])/g;
  let ms = 0, used = 0, m;
  while ((m = re.exec(s))) { ms += parseInt(m[1], 10) * units[m[2]]; used += m[0].length; }
  return ms && used === s.length ? ms : null;
}

function vars(g, winnerIds = g.winner_ids || []) {
  return {
    id: String(g.id), prize: g.prize, host: `<@${g.host_id}>`, hostname: g.host_name || "", winners: String(g.winners), entries: String(g.entries.length),
    ends: ts(g.ends_at, "R"), endsat: ts(g.ends_at, "f"), started: ts(g.started_at, "R"), startedat: ts(g.started_at, "f"),
    endedat: g.ended_at ? ts(g.ended_at, "f") : "—", description: g.description || null,
    winnerlist: winnerIds.length ? winnerIds.map((u) => `<@${u}>`).join(", ") : "*No valid entries*",
    link: `https://discord.com/channels/${g.guild_id}/${g.channel_id}/${g.message_id}`,
  };
}
const runningEmbed = (g) => textEmbed("giveaway", vars(g), { accent: true });
const endedEmbed = (g) => textEmbed("giveawayEnded", vars(g), { accent: true });
const joinRow = (g, ended = false) =>
  ended ? row(btn(`gw:join:${g.id}`, "Giveaway Ended", ButtonStyle.Secondary, "🏁", true)) : row(U.ubtn("gw_join", `gw:join:${g.id}`));

function pick(pool, n) {
  const p = [...pool], out = [];
  while (p.length && out.length < n) out.push(p.splice(crypto.randomInt(p.length), 1)[0]);
  return out;
}
async function fetchMsg(client, g) {
  const ch = await client.channels.fetch(g.channel_id).catch(() => null);
  return ch ? ch.messages.fetch(g.message_id).catch(() => null) : null;
}

/* ───────── start ───────── */
async function start(i, { prize, ms, winners, channel, description }) {
  const ch = channel || i.channel;
  if (!ch.permissionsFor(i.guild.members.me).has([P.ViewChannel, P.SendMessages, P.EmbedLinks]))
    return deny(i, `I can’t post in ${ch}. Give me **Send Messages** and **Embed Links** there.`);
  let g = Giveaways.create({
    guild_id: i.guild.id, channel_id: ch.id, prize, host_id: i.user.id, host_name: i.user.username, winners,
    description: description || null, ends_at: Date.now() + ms, started_at: Date.now(),
  });
  const msg = await ch.send({ embeds: [runningEmbed(g)], components: [joinRow(g)] });
  g = Giveaways.update(g.id, { message_id: msg.id });
  return g;
}

/* ───────── join / leave button ───────── */
const timers = new Map();
function scheduleRefresh(client, id) {
  if (timers.has(id)) return; // batch quick joins into one edit
  timers.set(id, setTimeout(async () => {
    timers.delete(id);
    const g = Giveaways.byId(id);
    if (!g || g.status !== "running") return;
    const msg = await fetchMsg(client, g);
    if (msg) await msg.edit({ embeds: [runningEmbed(g)], components: [joinRow(g)] }).catch((e) => logErr("giveaway refresh", e));
  }, 4000));
}

async function handle(i) {
  const id = parseInt(i.customId.split(":")[2], 10);
  let g = Giveaways.byId(id);
  if (!g || g.status !== "running" || g.ends_at <= Date.now()) return deny(i, "This giveaway has ended.");
  const has = g.entries.includes(i.user.id);
  g = Giveaways.update(id, { entries: has ? g.entries.filter((u) => u !== i.user.id) : [...g.entries, i.user.id] });
  scheduleRefresh(i.client, id);
  await i.reply({ embeds: [textEmbed(has ? "giveawayLeft" : "giveawayJoined", vars(g), { accent: true, thumb: false })], flags: EPH });
}

/* ───────── end / reroll ───────── */
const ending = new Set();
async function end(client, id) {
  if (ending.has(id)) return false;
  ending.add(id);
  try {
    let g = Giveaways.byId(id);
    if (!g || g.status !== "running") return false;
    const winners = pick(g.entries, g.winners);
    g = Giveaways.update(id, { status: "ended", ended_at: Date.now(), winner_ids: winners });
    const ch = await client.channels.fetch(g.channel_id).catch(() => null);
    if (!ch) return true;
    const msg = await ch.messages.fetch(g.message_id).catch(() => null);
    if (msg) await msg.edit({ embeds: [endedEmbed(g)], components: [joinRow(g, true)] }).catch((e) => logErr("giveaway close", e)); // the giveaway closes
    await ch.send({
      content: winners.length ? winners.map((u) => `<@${u}>`).join(" ") : undefined,
      embeds: [textEmbed("giveawayWinners", vars(g), { accent: true })], // winners get their own embed
      allowedMentions: { users: winners },
    });
    return true;
  } finally {
    ending.delete(id);
  }
}

/**
 * Pick new winner(s) from the people who joined.
 * - replace = a winner who isn’t qualified: only THAT person is swapped out, the other winners stay.
 * - otherwise: `count` extra winners are added.
 * Nobody who already won (or was replaced) can be picked again.
 */
async function reroll(client, id, count = 1, replace = null) {
  let g = Giveaways.byId(id);
  if (!g || g.status !== "ended") return { error: "That giveaway hasn’t ended yet (or doesn’t exist)." };
  let keep = [...g.winner_ids];
  const removed = [...(g.removed_ids || [])];
  if (replace) {
    if (!keep.includes(replace)) return { error: `<@${replace}> isn’t one of the current winners.` };
    keep = keep.filter((u) => u !== replace);
    removed.push(replace);
    count = 1;
  }
  const everWon = new Set([...g.winner_ids, ...removed]);
  const pool = g.entries.filter((u) => !everWon.has(u));
  if (!pool.length) return { error: "Nobody else joined, so there’s no one left to pick." };
  const fresh = pick(pool, count);
  g = Giveaways.update(id, { winner_ids: [...keep, ...fresh], removed_ids: removed });
  const msg = await fetchMsg(client, g);
  if (msg) await msg.edit({ embeds: [endedEmbed(g)], components: [joinRow(g, true)] }).catch((e) => logErr("giveaway update", e)); // card shows the current winners
  const ch = await client.channels.fetch(g.channel_id).catch(() => null);
  if (!ch) return { error: "I can’t find the giveaway channel anymore." };
  await ch.send({
    content: fresh.map((u) => `<@${u}>`).join(" "),
    embeds: [textEmbed("giveawayReroll", { ...vars(g, fresh), replaced: replace ? `<@${replace}>` : null }, { accent: true })],
    allowedMentions: { users: fresh },
  });
  return { winners: fresh };
}

/** Ends giveaways when their time is up — also after a restart, since everything is saved. */
function startScheduler(client) {
  const tick = async () => {
    for (const g of Giveaways.running()) if (g.ends_at <= Date.now()) await end(client, g.id).catch((e) => logErr("giveaway end", e));
  };
  setTimeout(tick, 5000);
  setInterval(tick, 10_000);
}

module.exports = { parseDuration, start, handle, end, reroll, startScheduler, vars };
