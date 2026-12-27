"use strict";
const { SlashCommandBuilder, PermissionFlagsBits, escapeMarkdown } = require("discord.js");
const { getCfg, setCfg } = require("../db");
const R = require("../roblox");
const U = require("../util");
const { EPH, textEmbed, themed, okEmbed, errEmbed, deny, success, isAdmin, logErr } = U;

const MAX = 15; // keeps the card under Discord’s text limit
const DEFAULT_DAYS = 14;
// Discord shows "\\_" as typed inside a link, so formatting characters are removed here instead of escaped.
const mdLink = (name, url) => `[${String(name).replace(/[[\]*~`|\\]/g, "").trim() || "Community"}](${url})`;
const plural = (n) => `${n} day${n === 1 ? "" : "s"}`;
const unix = (ms) => Math.ceil(ms / 1000);

function resultLine(r, now = Date.now()) {
  const link = `**${mdLink(r.name, R.groupUrl(r.id))}**`;
  switch (r.state) {
    case "eligible":
      return `✅ ${link} — **ELIGIBLE**\n-# ╰ Member for ${plural(Math.floor((now - r.joined) / R.DAY))}`;
    case "waiting":
      return `❌ ${link} — **NOT ELIGIBLE**\n-# ╰ ⏳ Eligible <t:${unix(r.readyAt)}:R> • <t:${unix(r.readyAt)}:D>`;
    case "notmember":
      return `❌ ${link} — **NOT ELIGIBLE**\n-# ╰ Not a member yet — tap the name to join`;
    case "nodate":
      return `⚠️ ${link} — **MEMBER**\n-# ╰ I can’t see the join date, please ask staff to check`;
    default:
      return `⚠️ ${link} — **COULDN’T CHECK**\n-# ╰ Roblox didn’t answer, try again in a bit`;
  }
}

/* ───────── /eligible check ───────── */
const lastUse = new Map();
const eligible = {
  data: new SlashCommandBuilder().setName("eligible").setDescription("✅ Community payout eligibility").setDMPermission(false)
    .addSubcommand((s) => s.setName("check").setDescription("Check if a Roblox user can receive a community payout")
      .addStringOption((o) => o.setName("username").setDescription("Roblox username (not the display name)").setRequired(true).setMaxLength(30))
      .addBooleanOption((o) => o.setName("private").setDescription("Only show the result to me"))),
  async execute(i) {
    const list = getCfg().communities;
    if (!list.length) return deny(i, "No communities have been added yet. An admin can add one with `/community link`.");
    const name = i.options.getString("username").trim().replace(/^@/, "");
    if (!/^\w{3,20}$/.test(name)) return deny(i, "That doesn’t look like a Roblox username. Use the **username**, not the display name.");
    const wait = 5000 - (Date.now() - (lastUse.get(i.user.id) || 0));
    if (wait > 0) return deny(i, `Please wait ${Math.ceil(wait / 1000)}s before checking again.`);
    lastUse.set(i.user.id, Date.now());

    await i.deferReply(i.options.getBoolean("private") ? { flags: EPH } : {});
    try {
      const user = await R.getUser(name);
      if (!user) return i.editReply({ embeds: [errEmbed(`I couldn’t find a Roblox user named **${escapeMarkdown(name)}**. Check the spelling.`)] });
      const [results, avatar] = await Promise.all([R.checkAll(list, user.id), R.getAvatar(user.id)]);
      const e = textEmbed("eligibleCheck", {
        username: mdLink(user.name, R.profileUrl(user.id)),
        displayname: escapeMarkdown(user.displayName || user.name),
        list: results.map((r) => resultLine(r)).join("\n\n"),
        eligible: String(results.filter((r) => r.state === "eligible").length),
        total: String(results.length),
      }, { accent: true, thumb: false });
      if (avatar) e.setThumbnail(avatar);
      return i.editReply({ embeds: [e] });
    } catch (err) {
      logErr("eligible", err);
      return i.editReply({ embeds: [errEmbed("Roblox isn’t responding right now. Please try again in a minute.")] });
    }
  },
};

/* ───────── /community (admin) ───────── */
const community = {
  data: new SlashCommandBuilder().setName("community").setDescription("🏠 Communities used by /eligible check").setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName("link").setDescription("Add a Roblox community (or update one that’s already added)")
      .addStringOption((o) => o.setName("link").setDescription("e.g. https://www.roblox.com/communities/123456/Name").setRequired(true))
      .addIntegerOption((o) => o.setName("days").setDescription("Days a member must wait before a payout (default 14)").setMinValue(0).setMaxValue(60)))
    .addSubcommand((s) => s.setName("list").setDescription("Show the added communities"))
    .addSubcommand((s) => s.setName("remove").setDescription("Remove a community")
      .addStringOption((o) => o.setName("community").setDescription("Pick one from the list").setRequired(true).setAutocomplete(true))),
  async autocomplete(i) {
    const q = String(i.options.getFocused()).toLowerCase();
    return i.respond(getCfg().communities.filter((c) => c.name.toLowerCase().includes(q) || c.id.includes(q)).slice(0, 25).map((c) => ({ name: c.name.slice(0, 100), value: c.id })));
  },
  async execute(i) {
    if (!isAdmin(i.member)) return deny(i, "Only **admins** can manage communities.");
    const sub = i.options.getSubcommand();
    const list = getCfg().communities;

    if (sub === "link") {
      const id = R.parseCommunity(i.options.getString("link"));
      if (!id) return deny(i, "I couldn’t read that link. Open the community on Roblox and copy its address, e.g. `https://www.roblox.com/communities/123456/Name`.");
      const cur = list.find((c) => c.id === id);
      if (!cur && list.length >= MAX) return deny(i, `You can add up to **${MAX}** communities. Remove one first with \`/community remove\`.`);
      await i.deferReply({ flags: EPH });
      let g;
      try {
        g = await R.getGroup(id);
      } catch (e) {
        logErr("community link", e);
        return i.editReply({ embeds: [errEmbed("Roblox isn’t responding right now. Please try again in a minute.")] });
      }
      if (!g) return i.editReply({ embeds: [errEmbed("That community doesn’t exist on Roblox. Check the link.")] });
      const days = i.options.getInteger("days") ?? cur?.days ?? DEFAULT_DAYS;
      setCfg((c) => {
        const at = c.communities.findIndex((x) => x.id === id);
        const next = { id, name: g.name, days };
        at >= 0 ? (c.communities[at] = next) : c.communities.push(next);
      });
      const note = R.API_KEY() ? "" : "\n-# ⚠️ `ROBLOX_API_KEY` isn’t set, so I can’t see join dates yet. Members will show as “MEMBER”, not “ELIGIBLE”.";
      return i.editReply({ embeds: [okEmbed(`${cur ? "Updated" : "Added"} **${mdLink(g.name, R.groupUrl(id))}** • ${plural(days)} wait${note}`)] });
    }

    if (sub === "remove") {
      const v = i.options.getString("community");
      const c = list.find((x) => x.id === v || x.name.toLowerCase() === v.toLowerCase());
      if (!c) return deny(i, "That community isn’t on the list. Pick one from the suggestions.");
      setCfg((cf) => { cf.communities = cf.communities.filter((x) => x.id !== c.id); });
      return success(i, `Removed **${escapeMarkdown(c.name)}**.`);
    }

    return i.reply({
      embeds: [themed({ accent: true, thumb: false }).setTitle("🏠・ COMMUNITIES").setDescription(
        list.length ? list.map((c, n) => `\`${n + 1}\` **${mdLink(c.name, R.groupUrl(c.id))}** • ${plural(c.days)} wait`).join("\n") : "*None yet. Add one with* `/community link`"
      )],
      flags: EPH,
    });
  },
};

module.exports = [eligible, community];
module.exports.resultLine = resultLine;
