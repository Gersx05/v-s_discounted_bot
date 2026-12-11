"use strict";
const {
  ChannelType, ChannelSelectMenuBuilder, RoleSelectMenuBuilder, StringSelectMenuBuilder, ButtonStyle, PermissionFlagsBits: P,
} = require("discord.js");
const { getCfg, setCfg } = require("../db");
const U = require("../util");
const { EPH, themed, isAdmin, deny, okEmbed, btn, row, logErr } = U;

const ITEMS = [
  { id: "opened", label: "Opened Tickets category", path: ["categories", "opened"], kind: "cat", emoji: "📂" },
  { id: "claimed", label: "Claimed Tickets category", path: ["categories", "claimed"], kind: "cat", emoji: "📋" },
  { id: "paid", label: "Paid Tickets category", path: ["categories", "paid"], kind: "cat", emoji: "💳" },
  { id: "done", label: "Done Tickets category", path: ["categories", "done"], kind: "cat", emoji: "✅" },
  { id: "reports", label: "Reports category (optional)", path: ["categories", "reports"], kind: "cat", emoji: "📝", optional: true },
  { id: "logs", label: "Logs channel (transcripts)", path: ["channels", "logs"], kind: "text", emoji: "📜" },
  { id: "vouch", label: "Vouch channel", path: ["channels", "vouch"], kind: "text", emoji: "💙" },
  { id: "tips", label: "Tips channel", path: ["channels", "tips"], kind: "text", emoji: "💸", optional: true },
  { id: "invitelog", label: "Invite log channel (optional)", path: ["channels", "inviteLog"], kind: "text", emoji: "📨", optional: true },
  { id: "vouchedrole", label: "Vouched role (e.g. buyiesss)", path: ["roles", "vouched"], kind: "role", emoji: "💙", optional: true },
  { id: "novouchrole", label: "No-vouch role", path: ["roles", "novouch"], kind: "role", emoji: "⚠️", optional: true },
  { id: "staff", label: "Staff roles", path: ["roles", "staff"], kind: "roles", emoji: "🛡️" },
  { id: "admin", label: "Admin roles", path: ["roles", "admin"], kind: "roles", emoji: "👑" },
];
const getPath = (cfg, p) => cfg[p[0]][p[1]];

function home() {
  const cfg = getCfg();
  const lines = ITEMS.map((it) => {
    const v = getPath(cfg, it.path);
    const set = Array.isArray(v) ? v.length : !!v;
    const shown = Array.isArray(v) ? v.map((r) => `<@&${r}>`).join(" ") : it.kind === "roles" ? "" : it.kind === "role" ? `<@&${v}>` : `<#${v}>`;
    return `${set ? "✅" : it.optional ? "➖" : "❌"} **${it.label}** — ${set ? shown : "*not set*"}`;
  });
  const p = cfg.payment;
  lines.push(`${p.name && p.number ? "✅" : "❌"} **Payment account** — ${p.name && p.number ? `${p.method} • ${p.name}` : "*use* `/payment setup`"}`);
  return {
    embeds: [
      themed({ accent: true, banner: true })
        .setTitle("♐︎・ Shop Setup")
        .setDescription(`Welcome! Pick what to configure from the menu, or let me build everything for you with **Auto-Create**.\n\n${lines.join("\n")}\n\n-# Next: \`/payment setup\` → \`/panel setup\` → you’re live ✦`),
    ],
    components: [
      row(new StringSelectMenuBuilder().setCustomId("setup:pick").setPlaceholder("⚙️ Choose a setting to change").addOptions(ITEMS.map((it) => ({ label: it.label, value: it.id, emoji: it.emoji })))),
      row(btn("setup:auto", "Auto-Create Missing Channels", ButtonStyle.Success, "✨"), btn("setup:refresh", "Refresh", ButtonStyle.Secondary, "🔄")),
    ],
  };
}

function picker(it) {
  let menu;
  if (it.kind === "roles" || it.kind === "role")
    menu = new RoleSelectMenuBuilder().setCustomId(`setup:set:${it.id}`).setPlaceholder(`Select ${it.label.toLowerCase()}`).setMinValues(1).setMaxValues(it.kind === "role" ? 1 : 10);
  else
    menu = new ChannelSelectMenuBuilder()
      .setCustomId(`setup:set:${it.id}`)
      .setPlaceholder(`Select ${it.label.toLowerCase()}`)
      .setChannelTypes(it.kind === "cat" ? ChannelType.GuildCategory : ChannelType.GuildText);
  return {
    embeds: [themed({ accent: true, thumb: false }).setTitle(`${it.emoji} ${it.label}`).setDescription("Choose below — I’ll save it instantly.")],
    components: [row(menu), row(btn("setup:back", "Back", ButtonStyle.Secondary, "↩️"))],
  };
}

async function autoCreate(i) {
  const g = i.guild;
  const cfg = getCfg();
  const me = g.members.me;
  const staff = [...new Set([...cfg.roles.staff, ...cfg.roles.admin])].filter((id) => g.roles.cache.has(id));
  const staffPerms = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks, P.ManageMessages];
  const priv = [
    { id: g.id, deny: [P.ViewChannel] },
    { id: me.id, allow: [...staffPerms, P.ManageChannels] },
    ...staff.map((id) => ({ id, allow: staffPerms })),
  ];
  const made = [];
  const cats = [["opened", "୨ৎ・Opened Tickets"], ["claimed", "✦・Claimed Tickets"], ["paid", "♡・Paid Tickets"], ["done", "☾・Done Tickets"]];
  for (const [key, name] of cats) {
    if (cfg.categories[key] && g.channels.cache.has(cfg.categories[key])) continue;
    const c = await g.channels.create({ name, type: ChannelType.GuildCategory, permissionOverwrites: priv });
    setCfg((x) => (x.categories[key] = c.id));
    made.push(c.toString());
  }
  if (!cfg.channels.logs || !g.channels.cache.has(cfg.channels.logs)) {
    const c = await g.channels.create({ name: "📜・ticket-logs", type: ChannelType.GuildText, permissionOverwrites: priv });
    setCfg((x) => (x.channels.logs = c.id));
    made.push(c.toString());
  }
  if (!cfg.channels.vouch || !g.channels.cache.has(cfg.channels.vouch)) {
    const c = await g.channels.create({
      name: "💙・vouches",
      type: ChannelType.GuildText,
      permissionOverwrites: [
        { id: g.id, allow: [P.ViewChannel, P.ReadMessageHistory], deny: [P.SendMessages] },
        { id: me.id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles] },
      ],
    });
    setCfg((x) => (x.channels.vouch = c.id));
    made.push(c.toString());
  }
  return made;
}

async function handle(i) {
  if (!isAdmin(i.member)) return deny(i, "Only **admins** can use setup.");
  const id = i.customId;
  if (id === "setup:refresh" || id === "setup:back") return i.update(home());
  if (id === "setup:pick") return i.update(picker(ITEMS.find((x) => x.id === i.values[0])));
  if (id === "setup:auto") {
    await i.deferUpdate();
    try {
      const made = await autoCreate(i);
      await i.editReply(home());
      return i.followUp({ embeds: [okEmbed(made.length ? `Created: ${made.join(", ")}` : "Everything already exists — nothing to create!")], flags: EPH });
    } catch (e) {
      logErr("autocreate", e);
      return i.followUp({ embeds: [U.errEmbed("I couldn’t create channels. Please make sure I have **Manage Channels** and **Manage Roles** (Administrator is easiest).")], flags: EPH });
    }
  }
  if (id.startsWith("setup:set:")) {
    const it = ITEMS.find((x) => x.id === id.split(":")[2]);
    setCfg((c) => {
      c[it.path[0]][it.path[1]] = it.kind === "roles" ? [...i.values] : i.values[0];
    });
    return i.update(home());
  }
}

module.exports = { handle, home };
