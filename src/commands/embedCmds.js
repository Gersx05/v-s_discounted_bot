"use strict";
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require("discord.js");
const { Templates, getCfg } = require("../db");
const U = require("../util");
const { EPH, isAdmin, deny, success, okEmbed, getText } = U;
const E = require("../flows/embedBuilder");

const chOpt = (o, d = "Channel (default: here)") =>
  o.setName("channel").setDescription(d).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);
const admin = (b) => b.setDMPermission(false).setDefaultMemberPermissions(PermissionFlagsBits.Administrator);
const gate = (fn) => (i) => (isAdmin(i.member) ? fn(i) : deny(i, "Only **admins** can use this command."));

async function findMessage(i) {
  const ch = i.options.getChannel("channel") || i.channel;
  const msg = await ch.messages.fetch(i.options.getString("message_id").trim()).catch(() => null);
  if (!msg) return void (await deny(i, `I couldn’t find that message in ${ch}. Pass the \`channel\` option if it’s elsewhere.`)), null;
  if (msg.author.id !== i.client.user.id) return void (await deny(i, "I can only manage messages that I sent.")), null;
  return msg;
}
const templateDraft = (name) => {
  const r = Templates.get(String(name).toLowerCase());
  return r ? { ...E.blank(), ...r } : null;
};

/* ───────── /embed ───────── */
const embed = {
  data: admin(
    new SlashCommandBuilder().setName("embed").setDescription("🎨 Embed studio — design embeds without touching code")
      .addSubcommand((s) => s.setName("create").setDescription("Design a brand-new embed"))
      .addSubcommand((s) => s.setName("edit").setDescription("Edit an existing bot embed by message ID")
        .addStringOption((o) => o.setName("message_id").setDescription("Message ID").setRequired(true)).addChannelOption((o) => chOpt(o, "Channel the message is in")))
      .addSubcommand((s) => s.setName("preview").setDescription("Privately preview your draft or a template")
        .addStringOption((o) => o.setName("template").setDescription("Template name (default: your current draft)")))
      .addSubcommand((s) => s.setName("send").setDescription("Publish your draft or a template")
        .addStringOption((o) => o.setName("template").setDescription("Template name (default: your current draft)"))
        .addChannelOption((o) => chOpt(o, "Where to publish")).addRoleOption((o) => o.setName("mention").setDescription("Role to ping")))
      .addSubcommand((s) => s.setName("delete").setDescription("Delete a bot-generated embed")
        .addStringOption((o) => o.setName("message_id").setDescription("Message ID").setRequired(true)).addChannelOption((o) => chOpt(o, "Channel the message is in")))
      .addSubcommand((s) => s.setName("template").setDescription("Manage saved templates")
        .addStringOption((o) => o.setName("action").setDescription("What to do").setRequired(true).addChoices(
          { name: "List all", value: "list" }, { name: "Load into editor", value: "load" }, { name: "Delete", value: "delete" }))
        .addStringOption((o) => o.setName("name").setDescription("Template name (for load/delete)")))
  ),
  execute: gate(async (i) => {
    const sub = i.options.getSubcommand();
    if (sub === "create") return E.startEditor(i, E.blank());
    if (sub === "edit") {
      const msg = await findMessage(i);
      if (!msg) return;
      const d = E.draftFromMessage(msg);
      if (!d) return deny(i, "I can’t read that message back. Only embeds, or messages I published with the embed studio, can be edited.");
      return E.startEditor(i, d);
    }
    if (sub === "preview") {
      const name = i.options.getString("template");
      const d = name ? templateDraft(name) : E.loadDraft(i.user.id);
      if (!d) return deny(i, name ? "No template with that name." : "You have no draft yet — run `/embed create`.");
      return i.reply({ content: "-# 👁️ Private preview", embeds: [E.draftEmbed(d)], components: E.publishRows(d).map((r) => ({ ...r.toJSON(), components: r.toJSON().components.map((c) => ({ ...c, disabled: true })) })), flags: EPH });
    }
    if (sub === "send") {
      const name = i.options.getString("template");
      const d = name ? templateDraft(name) : E.loadDraft(i.user.id);
      if (!d) return deny(i, name ? "No template with that name." : "You have no draft yet — run `/embed create`.");
      if (name) d.target = null;
      const ch = i.options.getChannel("channel") || (d.channelId && (await i.guild.channels.fetch(d.channelId).catch(() => null))) || i.channel;
      const role = i.options.getRole("mention");
      const extra = role ? { content: role.id === i.guild.id ? "@everyone" : `<@&${role.id}>`, allowedMentions: role.id === i.guild.id ? { parse: ["everyone"] } : { roles: [role.id] } } : {};
      try {
        const msg = await E.publish(i, d, ch, extra);
        return success(i, `Published → ${msg.url}`);
      } catch (e) {
        return deny(i, e.message);
      }
    }
    if (sub === "delete") {
      const msg = await findMessage(i);
      if (!msg) return;
      await msg.delete();
      return success(i, "Embed deleted.");
    }
    if (sub === "template") {
      const action = i.options.getString("action"), name = (i.options.getString("name") || "").toLowerCase();
      if (action === "list") {
        const rows = Templates.names().map((name) => ({ name }));
        return i.reply({ embeds: [okEmbed(rows.length ? rows.map((r) => `• \`${r.name}\``).join("\n") : "No templates yet — build an embed and press **Save Template**.")], flags: EPH });
      }
      if (!name) return deny(i, "Please provide the template `name`.");
      if (action === "delete") {
        const ok = Templates.del(name);
        return ok ? success(i, `Deleted template \`${name}\`.`) : deny(i, "No template with that name.");
      }
      const d = templateDraft(name);
      if (!d) return deny(i, "No template with that name.");
      d.target = null;
      return E.startEditor(i, d);
    }
  }),
};

/* ───────── /panel ───────── */
const panel = {
  data: admin(
    new SlashCommandBuilder().setName("panel").setDescription("🎫 Ticket panel")
      .addSubcommand((s) => s.setName("setup").setDescription("Design and publish the ticket panel").addChannelOption((o) => chOpt(o, "Where the panel goes")))
      .addSubcommand((s) => s.setName("edit").setDescription("Modify an existing ticket panel")
        .addStringOption((o) => o.setName("message_id").setDescription("Panel message ID").setRequired(true)).addChannelOption((o) => chOpt(o, "Channel the panel is in")))
  ),
  execute: gate(async (i) => {
    if (i.options.getSubcommand() === "setup") {
      const cfg = getCfg();
      const t = getText("panel");
      const ch = i.options.getChannel("channel");
      const d = {
        ...E.blank(), title: t.title, description: t.description, color: cfg.theme.color,
        thumbnail: cfg.theme.thumbnail, image: cfg.theme.banner, panel: true, channelId: ch?.id || null,
      };
      return E.startEditor(i, d);
    }
    const msg = await findMessage(i);
    if (!msg) return;
    const d = E.draftFromMessage(msg);
    if (!d) return deny(i, "I can’t read that panel back. Use `/panel setup` to publish a new one.");
    d.panel = true;
    return E.startEditor(i, d);
  }),
};

module.exports = [embed, panel];
