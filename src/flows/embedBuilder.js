"use strict";
const {
  EmbedBuilder, ChannelType, ChannelSelectMenuBuilder, StringSelectMenuBuilder, ButtonStyle, PermissionFlagsBits: P,
} = require("discord.js");
const { Templates, getCfg, getKV, setKV } = require("../db");
const U = require("../util");
const { EPH, isUrl, isAdmin, parseColor, validHex, hexOf, deny, okEmbed, btn, linkBtn, row, modal, nl } = U;

/* ═════════════ draft model ═════════════ */
const blank = () => ({
  title: "", description: "", color: "", thumbnail: "", image: "", footer: getCfg().theme.footer, footerIcon: "",
  fields: [], buttons: [], panel: false, target: null, channelId: null,
});
const loadDraft = (uid) => getKV(`draft:${uid}`);
const saveDraft = (uid, d) => setKV(`draft:${uid}`, d);

function draftEmbed(d) {
  const e = new EmbedBuilder().setColor(parseColor(d.color, parseColor(getCfg().theme.color)));
  if (d.title) e.setTitle(d.title.slice(0, 256));
  if (d.description) e.setDescription(d.description.slice(0, 4000));
  if (isUrl(d.thumbnail)) e.setThumbnail(d.thumbnail);
  if (isUrl(d.image)) e.setImage(d.image);
  if (d.footer) e.setFooter({ text: d.footer.slice(0, 2048), iconURL: isUrl(d.footerIcon) ? d.footerIcon : undefined });
  if (d.fields.length) e.addFields(d.fields.slice(0, 25));
  if (!d.title && !d.description && !d.fields.length && !isUrl(d.image)) e.setDescription("✦ *Empty embed — use the buttons below to design it.*");
  return e;
}
const isEmpty = (d) => !d.title && !d.description && !d.fields.length && !isUrl(d.image);

/** Rows that go on the PUBLISHED message (panel buttons + link buttons). */
function publishRows(d) {
  const rows = [];
  if (d.panel) {
    const p = getCfg().panel;
    rows.push(row(U.ubtn("panel_orders", "panel:orders", false, p.orders), U.ubtn("panel_reports", "panel:reports", false, p.reports)));
  }
  const links = d.buttons.slice(0, 5).map((b) => linkBtn(b.label, b.url, b.emoji || undefined));
  if (links.length) rows.push(row(...links));
  return rows;
}

/** Read an existing bot message back into a draft (used by /embed edit and /panel edit). */
function draftFromMessage(msg) {
  const target = { channelId: msg.channelId, messageId: msg.id };
  if (!msg.embeds[0]) {
    const st = getKV(`msgdraft:${msg.id}`);
    return st ? { ...blank(), ...st, target } : null;
  }
  const d = blank();
  const e = msg.embeds[0];
  if (e) {
    d.title = e.title || "";
    d.description = e.description || "";
    d.color = e.color != null ? hexOf(e.color) : "";
    d.thumbnail = e.thumbnail?.url || "";
    d.image = e.image?.url || "";
    d.footer = e.footer?.text || "";
    d.footerIcon = e.footer?.iconURL || "";
    d.fields = (e.fields || []).map((f) => ({ name: f.name, value: f.value, inline: !!f.inline }));
  }
  const comps = msg.components.flatMap((r) => r.components || []);
  d.panel = comps.some((c) => c.customId === "panel:orders");
  d.buttons = comps.filter((c) => c.url).map((c) => ({ label: c.label || "Link", url: c.url, emoji: c.emoji?.name || "" }));
  d.target = { channelId: msg.channelId, messageId: msg.id };
  return d;
}

/* ═════════════ editor UI (ephemeral) ═════════════ */
function ui(d) {
  const tpls = Templates.names().slice(0, 25).map((name) => ({ name }));
  const ch = new ChannelSelectMenuBuilder()
    .setCustomId("embed:channel")
    .setPlaceholder("📍 Target channel (default: this channel)")
    .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);
  if (d.channelId) ch.setDefaultChannels(d.channelId);
  const rows = [
    row(
      btn("embed:text", "Title & Text", ButtonStyle.Primary, "📝"),
      btn("embed:look", "Look", ButtonStyle.Primary, "🎨"),
      btn("embed:footer", "Footer", ButtonStyle.Primary, "🔻"),
      btn("embed:field", "Add Field", ButtonStyle.Secondary, "➕", d.fields.length >= 25),
      btn("embed:link", "Link Button", ButtonStyle.Secondary, "🔗", d.buttons.length >= 5)
    ),
    row(
      btn("embed:unfield", "Undo Field/Link", ButtonStyle.Secondary, "↩️", !d.fields.length && !d.buttons.length),
      btn("embed:save", "Save Template", ButtonStyle.Secondary, "💾"),
      btn("embed:reset", "Reset", ButtonStyle.Secondary, "🧹"),
      btn("embed:send", d.target ? "Update Message" : "Publish", ButtonStyle.Success, d.target ? "✏️" : "📤")
    ),
    row(ch),
  ];
  if (tpls.length)
    rows.push(row(new StringSelectMenuBuilder().setCustomId("embed:tpl").setPlaceholder("📂 Load a saved template").addOptions(tpls.map((t) => ({ label: t.name.slice(0, 100), value: t.name })))));
  return {
    content: `-# ${d.target ? `✏️ Editing message \`${d.target.messageId}\`` : "✨ New embed draft"} ・ ${d.channelId ? `<#${d.channelId}>` : "current channel"}${d.panel ? " ・ 🎫 ticket panel buttons included" : ""}${d.buttons.length ? ` ・ 🔗 ${d.buttons.length} link(s)` : ""}`,
    embeds: [draftEmbed(d)],
    components: rows,
  };
}

async function startEditor(i, d) {
  saveDraft(i.user.id, d);
  return i.reply({ ...ui(d), flags: EPH });
}

/* ═════════════ publishing ═════════════ */
async function publish(i, d, channel, extra = {}) {
  const me = i.guild.members.me;
  if (!channel?.isTextBased() || !channel.permissionsFor(me).has([P.ViewChannel, P.SendMessages, P.EmbedLinks]))
    throw new Error("I can’t send embeds in that channel. Please give me **Send Messages** + **Embed Links** there.");
  const payload = { ...U.pack([draftEmbed(d)], publishRows(d), { content: extra.content }), ...(extra.allowedMentions ? { allowedMentions: extra.allowedMentions } : {}) };
  const { target, channelId, ...data } = d;
  let msg;
  if (d.target) {
    const tch = await i.guild.channels.fetch(d.target.channelId).catch(() => null);
    const old = tch && (await tch.messages.fetch(d.target.messageId).catch(() => null));
    if (!old) throw new Error("The original message no longer exists.");
    if (old.author.id !== i.client.user.id) throw new Error("I can only edit messages that I sent.");
    try {
      msg = await old.edit({ embeds: payload.embeds, components: payload.components, flags: payload.flags });
    } catch {
      // The layout style changed since it was posted — post a fresh copy and remove the old one.
      msg = await old.channel.send(payload);
      await old.delete().catch(() => {});
    }
  } else msg = await channel.send(payload);
  setKV(`msgdraft:${msg.id}`, data); // lets /embed edit and /panel edit reopen container-style messages
  return msg;
}

/* ═════════════ interaction handler ═════════════ */
async function handle(i) {
  if (!isAdmin(i.member)) return deny(i, "Only **admins** can use the embed studio.");
  const d = loadDraft(i.user.id);
  if (!d) return deny(i, "Your draft expired — run `/embed create` again.");
  const id = i.customId;
  const refresh = async () => {
    saveDraft(i.user.id, d);
    return i.update(ui(d));
  };

  /* ── buttons ── */
  if (i.isButton()) {
    switch (id) {
      case "embed:text":
        return i.showModal(modal("embed:mtext", "Title & Description", [
          { id: "title", label: "Title", value: d.title, max: 256, required: false, ph: "୨ৎ・ Welcome, Archies!" },
          { id: "desc", label: "Description", long: true, value: d.description, max: 4000, required: false, ph: "Markdown, emojis and ✦ symbols all work." },
        ]));
      case "embed:look":
        return i.showModal(modal("embed:mlook", "Colors & Images", [
          { id: "color", label: "Color (hex)", value: d.color, max: 7, required: false, ph: "#0B1739" },
          { id: "thumb", label: "Thumbnail URL", value: d.thumbnail, required: false, ph: "https://…" },
          { id: "image", label: "Banner image URL", value: d.image, required: false, ph: "https://…" },
        ]));
      case "embed:footer":
        return i.showModal(modal("embed:mfooter", "Footer", [
          { id: "text", label: "Footer text", value: d.footer, max: 2048, required: false },
          { id: "icon", label: "Footer icon URL", value: d.footerIcon, required: false },
        ]));
      case "embed:field":
        return i.showModal(modal("embed:mfield", "Add Field", [
          { id: "name", label: "Field name", max: 256 },
          { id: "value", label: "Field value", long: true, max: 1024 },
          { id: "inline", label: "Inline? (yes / no)", required: false, max: 3, ph: "no" },
        ]));
      case "embed:link":
        return i.showModal(modal("embed:mlink", "Add Link Button", [
          { id: "label", label: "Button label", max: 80 },
          { id: "url", label: "URL", ph: "https://…" },
          { id: "emoji", label: "Emoji (optional)", required: false, max: 8, ph: "💙" },
        ]));
      case "embed:save":
        return i.showModal(modal("embed:msave", "Save as Template", [{ id: "name", label: "Template name", max: 40, ph: "grand-opening" }]));
      case "embed:unfield":
        if (d.fields.length) d.fields.pop();
        else d.buttons.pop();
        return refresh();
      case "embed:reset": {
        const keep = { channelId: d.channelId, panel: d.panel };
        Object.assign(d, blank(), keep);
        return refresh();
      }
      case "embed:send": {
        if (isEmpty(d)) return deny(i, "Your embed is empty — add a title, description or image first.");
        await i.deferUpdate();
        try {
          const ch = await i.guild.channels.fetch(d.channelId || i.channelId);
          const msg = await publish(i, d, ch);
          d.target = { channelId: msg.channelId, messageId: msg.id };
          saveDraft(i.user.id, d);
          await i.editReply(ui(d));
          return i.followUp({ embeds: [okEmbed(`Published → ${msg.url}\n-# Further edits will update this same message.`)], flags: EPH });
        } catch (e) {
          return i.followUp({ embeds: [U.errEmbed(e.message)], flags: EPH });
        }
      }
    }
    return;
  }

  /* ── modals ── */
  if (i.isModalSubmit()) {
    const f = (k) => i.fields.getTextInputValue(k).trim();
    switch (id) {
      case "embed:mtext":
        d.title = f("title");
        d.description = nl(f("desc"));
        return refresh();
      case "embed:mlook": {
        const c = f("color"), t = f("thumb"), im = f("image");
        if (c && !validHex(c)) return deny(i, "Color must be a hex code like `#87CEFA`.");
        if ((t && !isUrl(t)) || (im && !isUrl(im))) return deny(i, "Image links must start with `http://` or `https://`.");
        d.color = c ? (c.startsWith("#") ? c : `#${c}`) : "";
        d.thumbnail = t;
        d.image = im;
        return refresh();
      }
      case "embed:mfooter":
        if (f("icon") && !isUrl(f("icon"))) return deny(i, "The footer icon must be a valid image URL.");
        d.footer = f("text");
        d.footerIcon = f("icon");
        return refresh();
      case "embed:mfield":
        d.fields.push({ name: f("name"), value: nl(f("value")), inline: /^y/i.test(f("inline")) });
        return refresh();
      case "embed:mlink":
        if (!isUrl(f("url"))) return deny(i, "That URL must start with `http://` or `https://`.");
        d.buttons.push({ label: f("label"), url: f("url"), emoji: f("emoji") });
        return refresh();
      case "embed:msave": {
        const name = f("name").toLowerCase().replace(/[^a-z0-9-_ ]/g, "").trim();
        if (!name) return deny(i, "Please use letters or numbers in the template name.");
        const { target, channelId, ...data } = d;
        Templates.set(name, data);
        await refresh();
        return i.followUp({ embeds: [okEmbed(`Template **${name}** saved. Load it any time from the dropdown or \`/embed send template:${name}\`.`)], flags: EPH });
      }
    }
    return;
  }

  /* ── selects ── */
  if (i.isChannelSelectMenu() && id === "embed:channel") {
    d.channelId = i.values[0];
    return refresh();
  }
  if (i.isStringSelectMenu() && id === "embed:tpl") {
    const r = Templates.get(i.values[0]);
    if (!r) return deny(i, "That template no longer exists.");
    Object.assign(d, blank(), r, { channelId: d.channelId, target: null });
    return refresh();
  }
}

module.exports = { handle, blank, saveDraft, loadDraft, startEditor, draftEmbed, publishRows, publish, draftFromMessage, ui };
