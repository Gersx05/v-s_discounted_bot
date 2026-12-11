"use strict";
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, GatewayIntentBits } = require("discord.js");
const { Giveaways } = require("../db");
const U = require("../util");
const G = require("../giveaways");
const I = require("../invites");
const { EPH, themed, okEmbed, deny, success, isAdmin } = U;

const admin = (b) => b.setDMPermission(false).setDefaultMemberPermissions(PermissionFlagsBits.Administrator);
const ch = (o) => o.setName("channel").setDescription("Channel (default: here)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);

/* ───────── /giveaway ───────── */
const giveaway = {
  data: admin(
    new SlashCommandBuilder().setName("giveaway").setDescription("🎉 Giveaways")
      .addSubcommand((s) => s.setName("start").setDescription("Start a giveaway")
        .addStringOption((o) => o.setName("prize").setDescription("What’s being given away").setRequired(true).setMaxLength(200))
        .addStringOption((o) => o.setName("duration").setDescription("e.g. 30m, 2h, 1d, 1d12h").setRequired(true))
        .addIntegerOption((o) => o.setName("winners").setDescription("How many winners (default 1)").setMinValue(1).setMaxValue(20))
        .addChannelOption(ch)
        .addStringOption((o) => o.setName("description").setDescription("Extra text shown on the giveaway").setMaxLength(500)))
      .addSubcommand((s) => s.setName("end").setDescription("End a giveaway now and pick the winners")
        .addIntegerOption((o) => o.setName("id").setDescription("Giveaway number").setRequired(true).setMinValue(1)))
      .addSubcommand((s) => s.setName("reroll").setDescription("Pick new winner(s) from the people who joined")
        .addIntegerOption((o) => o.setName("id").setDescription("Giveaway number").setRequired(true).setMinValue(1))
        .addUserOption((o) => o.setName("replace").setDescription("A winner who isn’t qualified — swap ONLY this person, keep the other winners"))
        .addIntegerOption((o) => o.setName("count").setDescription("Add this many extra winners (default 1)").setMinValue(1).setMaxValue(20)))
      .addSubcommand((s) => s.setName("list").setDescription("Show the running giveaways"))
  ),
  async execute(i) {
    if (!isAdmin(i.member)) return deny(i, "Only **admins** can manage giveaways.");
    const sub = i.options.getSubcommand();
    if (sub === "start") {
      const ms = G.parseDuration(i.options.getString("duration"));
      if (!ms) return deny(i, "I couldn’t read that duration. Try `30m`, `2h`, `1d` or `1d12h`.");
      if (ms < 10_000 || ms > 90 * 864e5) return deny(i, "Duration must be between **10 seconds** and **90 days**.");
      await i.deferReply({ flags: EPH });
      const g = await G.start(i, { prize: i.options.getString("prize"), ms, winners: i.options.getInteger("winners") || 1, channel: i.options.getChannel("channel"), description: i.options.getString("description") });
      if (!g?.message_id) return; // permission error already shown
      return i.editReply({ embeds: [okEmbed(`Giveaway **#${g.id}** started → https://discord.com/channels/${g.guild_id}/${g.channel_id}/${g.message_id}`)] });
    }
    if (sub === "end") {
      const id = i.options.getInteger("id");
      const g = Giveaways.byId(id);
      if (!g || g.status !== "running") return deny(i, "That giveaway isn’t running.");
      await i.deferReply({ flags: EPH });
      await G.end(i.client, id);
      return i.editReply({ embeds: [okEmbed(`Giveaway **#${id}** ended.`)] });
    }
    if (sub === "reroll") {
      await i.deferReply({ flags: EPH });
      const r = await G.reroll(i.client, i.options.getInteger("id"), i.options.getInteger("count") || 1, i.options.getUser("replace")?.id || null);
      return i.editReply({ embeds: [r.error ? U.errEmbed(r.error) : okEmbed(`Rerolled! New winner(s): ${r.winners.map((u) => `<@${u}>`).join(", ")}`)] });
    }
    const list = Giveaways.running();
    return i.reply({
      embeds: [themed({ accent: true, thumb: false }).setTitle("🎉・ Running giveaways").setDescription(
        list.length ? list.map((g) => `**#${g.id}** ${g.prize} — ends <t:${Math.floor(g.ends_at / 1000)}:R> • ${g.entries.length} entries • [jump](https://discord.com/channels/${g.guild_id}/${g.channel_id}/${g.message_id})`).join("\n") : "*None running.*"
      )],
      flags: EPH,
    });
  },
};

/* ───────── /invites ───────── */
const invites = {
  data: new SlashCommandBuilder().setName("invites").setDescription("📨 Invite tracker").setDMPermission(false)
    .addSubcommand((s) => s.setName("stats").setDescription("See how many people you invited, who’s still here and who left")
      .addUserOption((o) => o.setName("user").setDescription("Someone else (default: you)")))
    .addSubcommand((s) => s.setName("leaderboard").setDescription("Top inviters"))
    .addSubcommand((s) => s.setName("import").setDescription("Count invite uses from before tracking started (admin)")),
  async execute(i) {
    if (!i.client.options.intents.has(GatewayIntentBits.GuildMembers))
      return deny(i, "The invite tracker is off. An admin must turn on **Server Members Intent** (Developer Portal → Bot → Privileged Gateway Intents) and restart the bot.");
    const sub = i.options.getSubcommand();
    if (sub === "stats") return i.reply({ embeds: [I.statsEmbed((i.options.getUser("user") || i.user).id)], flags: EPH });
    if (sub === "leaderboard") return i.reply({ embeds: [I.boardEmbed()], allowedMentions: { parse: [] } });
    if (!isAdmin(i.member)) return deny(i, "Only **admins** can import.");
    await i.deferReply({ flags: EPH });
    try {
      const n = await I.importExisting(i.guild);
      return i.editReply({ embeds: [okEmbed(`Imported **${n}** earlier invite uses. They count toward totals (assumed still here).`)] });
    } catch {
      return i.editReply({ embeds: [U.errEmbed("I couldn’t read the server’s invites. I need the **Manage Server** permission.")] });
    }
  },
};

module.exports = [giveaway, invites];
