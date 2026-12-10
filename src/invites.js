"use strict";
// Invite tracker: who invited whom, who is still here, who left. Needs the "Server Members" intent + Manage Server permission.
const { Invites, getCfg, setCfg } = require("./db");
const { textEmbed, logErr } = require("./util");

const cache = new Map(); // guildId → Map(code → {uses, inviter, max})

async function snapshot(guild) {
  const list = await guild.invites.fetch().catch(() => null);
  if (!list) return null;
  const m = new Map(list.map((i) => [i.code, { uses: i.uses || 0, inviter: i.inviter?.id || null, max: i.maxUses || 0 }]));
  cache.set(guild.id, m);
  return m;
}
const cacheAll = async (client) => { for (const g of client.guilds.cache.values()) await snapshot(g); };

async function logTo(guild, key, vars) {
  const id = getCfg().channels.inviteLog;
  const ch = id ? await guild.channels.fetch(id).catch(() => null) : null;
  if (ch) await ch.send({ embeds: [textEmbed(key, vars, { accent: true, thumb: false })], allowedMentions: { parse: [] } }).catch((e) => logErr("invite log", e));
}

async function onJoin(member) {
  if (member.user.bot) return;
  const before = cache.get(member.guild.id);
  const after = await snapshot(member.guild);
  let used = null;
  if (before && after) {
    for (const [code, a] of after) if (a.uses > (before.get(code)?.uses ?? 0)) { used = { code, inviter: a.inviter }; break; }
    // a single-use invite disappears the moment it is used
    if (!used) for (const [code, b] of before) if (!after.has(code) && b.max && b.uses + 1 >= b.max) { used = { code, inviter: b.inviter }; break; }
  }
  Invites.upsertJoin({ user_id: member.id, tag: member.user.username, inviter_id: used?.inviter || null, code: used?.code || null });
  await logTo(member.guild, "inviteJoin", {
    member: `<@${member.id}>`, membername: member.user.username,
    inviter: used?.inviter ? `<@${used.inviter}>` : "*unknown*", total: used?.inviter ? String(Invites.stats(used.inviter).total) : "—",
  });
}

async function onLeave(member) {
  const r = Invites.markLeft(member.id);
  if (r) await logTo(member.guild, "inviteLeave", { member: `<@${member.id}>`, membername: member.user?.username || r.tag, inviter: r.inviter_id ? `<@${r.inviter_id}>` : "*unknown*" });
}

function register(client) {
  client.on("guildMemberAdd", (m) => onJoin(m).catch((e) => logErr("invite join", e)));
  client.on("guildMemberRemove", (m) => onLeave(m).catch((e) => logErr("invite leave", e)));
  client.on("inviteCreate", (inv) => {
    const c = cache.get(inv.guild?.id);
    if (c) c.set(inv.code, { uses: inv.uses || 0, inviter: inv.inviter?.id || null, max: inv.maxUses || 0 });
  });
  client.on("inviteDelete", (inv) => {
    // keep it until the next member join so single-use invites can still be matched
    setTimeout(() => cache.get(inv.guild?.id)?.delete(inv.code), 5000);
  });
}

/* ───────── embeds ───────── */
const medals = ["🥇", "🥈", "🥉"];
function statsEmbed(userId) {
  const s = Invites.stats(userId);
  const rank = Invites.leaderboard(1000).findIndex((r) => r.inviter_id === userId) + 1;
  const here = s.rows.filter((r) => !r.left_at).slice(-10).reverse();
  const gone = s.rows.filter((r) => r.left_at).slice(-10).reverse();
  return textEmbed("inviteStats", {
    user: `<@${userId}>`, total: String(s.total), joined: String(s.joined), left: String(s.left), legacy: String(s.legacy), rank: rank ? `#${rank}` : "—",
    joinedlist: here.length ? here.map((r) => `<@${r.user_id}>`).join(" ") : "*nobody yet*",
    leftlist: gone.length ? gone.map((r) => `**${r.tag}**`).join(", ") : "*nobody 🎉*",
  }, { accent: true });
}
function boardEmbed() {
  const rows = Invites.leaderboard(10);
  const list = rows.length
    ? rows.map((r, n) => `${medals[n] || `\`#${n + 1}\``} <@${r.inviter_id}> — **${r.total}** invites (${r.joined + r.legacy} here • ${r.left} left)`).join("\n")
    : "*No invites tracked yet — invite your friends!*";
  return textEmbed("inviteBoard", { list }, { accent: true });
}

/** Counts invite uses that happened before tracking began (per invite link, minus what we already tracked). */
async function importExisting(guild) {
  const list = await guild.invites.fetch();
  const map = {};
  for (const inv of list.values()) {
    const old = Math.max(0, (inv.uses || 0) - Invites.codeCount(inv.code));
    if (old && inv.inviter) map[inv.inviter.id] = (map[inv.inviter.id] || 0) + old;
  }
  Invites.setLegacy(map);
  return Object.values(map).reduce((a, b) => a + b, 0);
}

module.exports = { register, cacheAll, statsEmbed, boardEmbed, importExisting };
