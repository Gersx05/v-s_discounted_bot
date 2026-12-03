"use strict";
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder, PermissionFlagsBits: P } = require("discord.js");
const { getCfg } = require("../db");
const U = require("../util");
const { EPH, themed, isAdmin, isUrl, validHex, parseColor, nl, deny, okEmbed, row, linkBtn } = U;

const opts = (b, withRole) => {
  b.addStringOption((o) => o.setName("title").setDescription("Embed title (default: ☾・ Announcement)"))
    .addStringOption((o) => o.setName("color").setDescription("Embed color hex, e.g. #87CEFA"))
    .addStringOption((o) => o.setName("thumbnail").setDescription("Thumbnail image URL (or none)"))
    .addStringOption((o) => o.setName("banner").setDescription("Banner image URL (or none)"))
    .addStringOption((o) => o.setName("footer").setDescription("Footer text"))
    .addChannelOption((o) => o.setName("channel").setDescription(withRole ? "Where to send it (default: here)" : "Channel the message is in (default: here)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement));
  if (withRole) b.addRoleOption((o) => o.setName("mention").setDescription("Role to ping with the announcement"));
  b.addStringOption((o) => o.setName("button_label").setDescription("Link button label"))
    .addStringOption((o) => o.setName("button_url").setDescription("Link button URL"));
  return b;
};

function validate(i) {
  for (const k of ["thumbnail", "banner", "button_url"]) {
    const v = i.options.getString(k);
    if (v && v.toLowerCase() !== "none" && !isUrl(v)) return `\`${k}\` must be a valid http(s) link.`;
  }
  const c = i.options.getString("color");
  if (c && !validHex(c)) return "`color` must be a hex code like `#87CEFA`.";
  if (!!i.options.getString("button_label") !== !!i.options.getString("button_url")) return "A link button needs **both** `button_label` and `button_url`.";
  return null;
}

const annc = {
  data: opts(
    new SlashCommandBuilder().setName("annc").setDescription("☾ Send a beautiful announcement").setDMPermission(false).setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .addStringOption((o) => o.setName("text").setDescription("The announcement (use \\n for a new line)").setRequired(true)),
    true
  ),
  async execute(i) {
    if (!isAdmin(i.member)) return deny(i, "Only **admins** can send announcements.");
    const bad = validate(i);
    if (bad) return deny(i, bad);
    const o = i.options;
    const t = getCfg().theme;
    const e = themed({ thumb: false })
      .setColor(parseColor(o.getString("color"), parseColor(t.color)))
      .setTitle(o.getString("title") || "☾・ Announcement")
      .setDescription(nl(o.getString("text")))
      .setTimestamp();
    const thumb = o.getString("thumbnail") || t.thumbnail;
    const banner = o.getString("banner") || t.banner;
    if (isUrl(thumb)) e.setThumbnail(thumb);
    if (isUrl(banner)) e.setImage(banner);
    if (o.getString("footer")) e.setFooter({ text: o.getString("footer") });

    const ch = o.getChannel("channel") || i.channel;
    if (!ch.permissionsFor(i.guild.members.me).has([P.ViewChannel, P.SendMessages, P.EmbedLinks]))
      return deny(i, `I can’t send embeds in ${ch}. Give me **Send Messages** and **Embed Links** there.`);
    const role = o.getRole("mention");
    const payload = { embeds: [e] };
    if (role) {
      payload.content = role.id === i.guild.id ? "@everyone" : `<@&${role.id}>`;
      payload.allowedMentions = role.id === i.guild.id ? { parse: ["everyone"] } : { roles: [role.id] };
    }
    if (o.getString("button_url")) payload.components = [row(linkBtn(o.getString("button_label").slice(0, 80), o.getString("button_url")))];
    const msg = await ch.send(payload);
    return i.reply({ embeds: [okEmbed(`Announcement sent → ${msg.url}\n-# Message ID \`${msg.id}\` — edit it any time with \`/annc-edit\`.`)], flags: EPH });
  },
};

const anncEdit = {
  data: opts(
    new SlashCommandBuilder().setName("annc-edit").setDescription("✏️ Edit a previously sent announcement").setDMPermission(false).setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .addStringOption((o) => o.setName("message_id").setDescription("ID of the announcement message").setRequired(true))
      .addStringOption((o) => o.setName("text").setDescription("New text (use \\n for a new line)")),
    false
  ),
  async execute(i) {
    if (!isAdmin(i.member)) return deny(i, "Only **admins** can edit announcements.");
    const bad = validate(i);
    if (bad) return deny(i, bad);
    const o = i.options;
    const ch = o.getChannel("channel") || i.channel;
    const msg = await ch.messages.fetch(o.getString("message_id").trim()).catch(() => null);
    if (!msg) return deny(i, `I couldn’t find that message in ${ch}. Pass the \`channel\` option if it’s elsewhere.`);
    if (msg.author.id !== i.client.user.id || !msg.embeds[0]) return deny(i, "I can only edit embeds that I sent.");

    const e = EmbedBuilder.from(msg.embeds[0]);
    if (o.getString("title")) e.setTitle(o.getString("title"));
    if (o.getString("text")) e.setDescription(nl(o.getString("text")));
    if (o.getString("color")) e.setColor(parseColor(o.getString("color")));
    if (o.getString("footer")) e.setFooter({ text: o.getString("footer") });
    const th = o.getString("thumbnail"), bn = o.getString("banner");
    if (th) e.setThumbnail(th.toLowerCase() === "none" ? null : th);
    if (bn) e.setImage(bn.toLowerCase() === "none" ? null : bn);
    e.setTimestamp(msg.embeds[0].timestamp ? new Date(msg.embeds[0].timestamp) : null);

    let components;
    if (o.getString("button_url")) components = [row(linkBtn(o.getString("button_label").slice(0, 80), o.getString("button_url")))];
    else {
      const links = msg.components.flatMap((r) => r.components || []).filter((c) => c.url);
      components = links.length ? [row(...links.slice(0, 5).map((c) => linkBtn(c.label || "Link", c.url)))] : [];
    }
    await msg.edit({ embeds: [e], components });
    return i.reply({ embeds: [okEmbed(`Announcement updated → ${msg.url}`)], flags: EPH });
  },
};

module.exports = [annc, anncEdit];
