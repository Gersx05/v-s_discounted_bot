"use strict";
const fs = require("fs");
const path = require("path");
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require("discord.js");
const { DATA_DIR, getCfg, setCfg, getKV, Orders, exportData, importData } = require("../db");
const U = require("../util");
const { TEXT_KEYS, DEFAULT_TEXTS, BUTTON_KEYS, DEFAULT_BUTTONS } = require("../theme");
const C = require("../core");
const { EPH, php, rbx, themed, okEmbed, deny, success, isAdmin, isStaff, validHex, isUrl, nl, parseInt0 } = U;

const ADMIN = PermissionFlagsBits.Administrator;
const guard = (fn) => async (i) => {
  if (!isAdmin(i.member)) return deny(i, "Only **admins** can use this command.");
  return fn(i);
};
const base = (name, desc) => new SlashCommandBuilder().setName(name).setDescription(desc).setDMPermission(false).setDefaultMemberPermissions(ADMIN);

/* ───────── /setup ───────── */
const setup = {
  data: base("setup", "♐ Interactive first-time setup"),
  execute: guard((i) => i.reply({ ...require("../flows/setup").home(), flags: EPH })),
};

/* ───────── /settings ───────── */
const settings = {
  data: base("settings", "⚙️ View and manage bot settings")
    .addSubcommand((s) => s.setName("view").setDescription("Show all current settings"))
    .addSubcommand((s) =>
      s.setName("theme").setDescription("Change colors, footer and images")
        .addStringOption((o) => o.setName("color").setDescription("Main embed color hex (default #0B1739)"))
        .addStringOption((o) => o.setName("accent").setDescription("Accent color hex (default #87CEFA)"))
        .addStringOption((o) => o.setName("footer").setDescription("Footer text"))
        .addStringOption((o) => o.setName("footer_icon").setDescription("Footer icon URL (or none)"))
        .addStringOption((o) => o.setName("thumbnail").setDescription("Default thumbnail URL (or none)"))
        .addStringOption((o) => o.setName("banner").setDescription("Default banner/header image URL (or none)"))
    )
    .addSubcommand((s) =>
      s.setName("naming").setDescription("Ticket name format per status")
        .addStringOption((o) => o.setName("status").setDescription("Which status").setRequired(true).addChoices(
          { name: "Opened", value: "opened" }, { name: "Claimed / Processing", value: "claimed" }, { name: "Paid", value: "paid" }, { name: "Done", value: "done" }, { name: "Report", value: "report" }, { name: "Refunded / Cancelled", value: "refunded" }))
        .addStringOption((o) => o.setName("format").setDescription("Use {user} and {num}, e.g. order-{user}-{num}").setRequired(true))
    )
    .addSubcommand((s) =>
      s.setName("text").setDescription("Edit the wording of a bot embed ({shop} {user} {method} {ticket} {n})")
        .addStringOption((o) => o.setName("key").setDescription("Which embed").setRequired(true).setAutocomplete(true))
        .addStringOption((o) => o.setName("title").setDescription("New title"))
        .addStringOption((o) => o.setName("description").setDescription("New description (use \\n for new lines)"))
    )
    .addSubcommand((s) =>
      s.setName("edit").setDescription("✏️ Full embed editor: text, color, images & footer (with live preview)")
        .addStringOption((o) => o.setName("key").setDescription("Which embed").setRequired(true).setAutocomplete(true))
    )
    .addSubcommand((s) =>
      s.setName("text-reset").setDescription("Restore an embed’s default wording")
        .addStringOption((o) => o.setName("key").setDescription("Which embed").setRequired(true).setAutocomplete(true))
    )
    .addSubcommand((s) =>
      s.setName("panel").setDescription("Customize the panel button labels/emojis")
        .addStringOption((o) => o.setName("orders_label").setDescription("Orders button label"))
        .addStringOption((o) => o.setName("orders_emoji").setDescription("Orders button emoji"))
        .addStringOption((o) => o.setName("reports_label").setDescription("Reports button label"))
        .addStringOption((o) => o.setName("reports_emoji").setDescription("Reports button emoji"))
    )
    .addSubcommand((s) =>
      s.setName("button").setDescription("🔘 Customize any bot button: text, emoji and color")
        .addStringOption((o) => o.setName("key").setDescription("Which button").setRequired(true).addChoices(...BUTTON_KEYS.map((k) => ({ name: `${k} — ${DEFAULT_BUTTONS[k].label}`.slice(0, 100), value: k }))))
        .addStringOption((o) => o.setName("label").setDescription("Button text (type none for an icon-only button)").setMaxLength(80))
        .addStringOption((o) => o.setName("emoji").setDescription("Emoji or server emoji like <:name:123…> (none = remove)"))
        .addStringOption((o) => o.setName("style").setDescription("Button color").addChoices({ name: "Blue", value: "primary" }, { name: "Gray", value: "secondary" }, { name: "Green", value: "success" }, { name: "Red", value: "danger" }))
    )
    .addSubcommand((s) =>
      s.setName("button-reset").setDescription("Restore a button’s default look")
        .addStringOption((o) => o.setName("key").setDescription("Which button").setRequired(true).addChoices(...BUTTON_KEYS.map((k) => ({ name: k, value: k }))))
    )
    .addSubcommand((s) =>
      s.setName("style").setDescription("🪄 Message layout: classic embeds or modern container cards")
        .addStringOption((o) => o.setName("mode").setDescription("Layout").setRequired(true).addChoices({ name: "Classic embeds", value: "embed" }, { name: "Container cards (banner, text, divider, buttons)", value: "container" }))
    )
    .addSubcommand((s) =>
      s.setName("vouchgate").setDescription("🔒 Buyers must vouch their last order before ordering again (and get the vouch roles)")
        .addBooleanOption((o) => o.setName("enabled").setDescription("Turn the vouch requirement on or off").setRequired(true))
        .addBooleanOption((o) => o.setName("include_old").setDescription("Also require vouches for orders completed before today"))
    )
    .addSubcommand((s) =>
      s.setName("dm").setDescription("📩 Turn the “order delivered” DM (sent when a completed ticket is closed) on or off")
        .addBooleanOption((o) => o.setName("enabled").setDescription("DM the buyer when their completed ticket is closed").setRequired(true))
    )
    .addSubcommand((s) => s.setName("backup").setDescription("💾 Download a backup of ALL your settings and orders"))
    .addSubcommand((s) =>
      s.setName("restore").setDescription("♻️ Restore settings and orders from a backup file")
        .addAttachmentOption((o) => o.setName("file").setDescription("The shop-backup-….json file").setRequired(true))
        .addBooleanOption((o) => o.setName("confirm").setDescription("Set to True — this REPLACES everything currently saved").setRequired(true))
    )
    .addSubcommand((s) =>
      s.setName("role").setDescription("Add or remove a staff/admin role")
        .addStringOption((o) => o.setName("type").setDescription("Role type").setRequired(true).addChoices({ name: "Staff", value: "staff" }, { name: "Admin", value: "admin" }))
        .addStringOption((o) => o.setName("action").setDescription("Add or remove").setRequired(true).addChoices({ name: "Add", value: "add" }, { name: "Remove", value: "remove" }))
        .addRoleOption((o) => o.setName("role").setDescription("The role").setRequired(true))
    ),
  execute: guard(async (i) => {
    const sub = i.options.getSubcommand();
    if (["text", "edit", "text-reset"].includes(sub) && !TEXT_KEYS.includes(i.options.getString("key")))
      return deny(i, "I don’t know that embed. Start typing the `key` and pick one from the list.");
    if (sub === "view") {
      const c = getCfg();
      const ch = (id) => (id ? `<#${id}>` : "*not set*");
      const roles = (a) => (a.length ? a.map((r) => `<@&${r}>`).join(" ") : "*none*");
      return i.reply({
        flags: EPH,
        embeds: [
          themed({ accent: true, thumb: false }).setTitle("⚙️・ Settings").addFields(
            { name: "Categories", value: `Opened ${ch(c.categories.opened)}\nClaimed ${ch(c.categories.claimed)}\nPaid ${ch(c.categories.paid)}\nDone ${ch(c.categories.done)}\nReports ${ch(c.categories.reports)}` },
            { name: "Channels", value: `Logs ${ch(c.channels.logs)}\nVouches ${ch(c.channels.vouch)}`, inline: true },
            { name: "Roles", value: `Staff ${roles(c.roles.staff)}\nAdmin ${roles(c.roles.admin)}`, inline: true },
            { name: "Payment", value: c.payment.name ? `${c.payment.method} • ${c.payment.name} • ${c.payment.number}\nQR: ${c.payment.qr ? "✅" : "❌"}` : "*not set*" },
            { name: "Ticket names", value: Object.entries(c.naming).map(([k, v]) => `\`${k}\` → \`${v}\``).join("\n") },
            { name: "Order types", value: c.orderTypes.map((t) => `${t.emoji} **${t.label}** (\`${t.id}\`)`).join("\n") },
            { name: "Theme", value: `Color \`${c.theme.color}\` • Accent \`${c.theme.accent}\`\nFooter: ${c.theme.footer}` }
          ),
        ],
      });
    }
    if (sub === "theme") {
      const o = i.options;
      for (const k of ["color", "accent"]) if (o.getString(k) && !validHex(o.getString(k))) return deny(i, `\`${k}\` must be a hex code like \`#87CEFA\`.`);
      for (const k of ["footer_icon", "thumbnail", "banner"]) {
        const v = o.getString(k);
        if (v && v.toLowerCase() !== "none" && !isUrl(v)) return deny(i, `\`${k}\` must be an image URL (or \`none\`).`);
      }
      setCfg((c) => {
        const set = (key, opt) => {
          const v = o.getString(opt);
          if (v != null) c.theme[key] = v.toLowerCase() === "none" ? "" : v;
        };
        set("color", "color"); set("accent", "accent"); set("footer", "footer");
        set("footerIcon", "footer_icon"); set("thumbnail", "thumbnail"); set("banner", "banner");
      });
      return success(i, "Theme updated! New embeds will use it right away.\n-# Tip: use permanent image links (Imgur, GitHub, your own host) — Discord CDN links expire.");
    }
    if (sub === "naming") {
      const f = i.options.getString("format").toLowerCase();
      if (!f.includes("{num}")) return deny(i, "The format must include `{num}` so ticket numbers stay unique.");
      setCfg((c) => (c.naming[i.options.getString("status")] = f));
      return success(i, `Naming format saved: \`${f}\``);
    }
    if (sub === "edit") return i.reply({ ...require("../flows/templates").view(i.options.getString("key")), flags: EPH });
    if (sub === "text") {
      const key = i.options.getString("key");
      const t = i.options.getString("title"), d = i.options.getString("description");
      if (!t && !d) return deny(i, "Provide a new `title` and/or `description`.");
      setCfg((c) => {
        c.texts[key] = c.texts[key] || {};
        if (t) c.texts[key].title = t.toLowerCase() === "none" ? "" : t;
        if (d) c.texts[key].description = nl(d);
      });
      return success(i, `Updated the **${key}** embed text.`);
    }
    if (sub === "text-reset") {
      setCfg((c) => delete c.texts[i.options.getString("key")]);
      return success(i, "Restored the default wording.");
    }
    if (sub === "panel") {
      const o = i.options;
      setCfg((c) => {
        if (o.getString("orders_label")) c.panel.orders.label = o.getString("orders_label").slice(0, 80);
        if (o.getString("orders_emoji")) c.panel.orders.emoji = o.getString("orders_emoji");
        if (o.getString("reports_label")) c.panel.reports.label = o.getString("reports_label").slice(0, 80);
        if (o.getString("reports_emoji")) c.panel.reports.emoji = o.getString("reports_emoji");
      });
      return success(i, "Panel buttons updated. Use `/panel edit` on your panel message to apply them.");
    }
    if (sub === "button") {
      const key = i.options.getString("key");
      const label = i.options.getString("label"), emoji = i.options.getString("emoji"), style = i.options.getString("style");
      if (label == null && emoji == null && style == null) return deny(i, "Give at least one of `label`, `emoji` or `style`.");
      if (emoji && emoji.toLowerCase() !== "none" && !U.validEmoji(emoji))
        return deny(i, "That doesn’t look like a valid emoji. Use a normal emoji, or a server emoji like `<:name:123456789012345678>` (type `\\:name:` in Discord to copy it).");
      if (key === "ordertype" && (label != null || emoji != null)) return deny(i, "Order-type names and emojis come from `/form set`. Only `style` can be changed here.");
      setCfg((c) => {
        const b = (c.buttons[key] = c.buttons[key] || {});
        if (label != null) b.label = label.toLowerCase() === "none" ? "" : label.trim();
        if (emoji != null) b.emoji = emoji.toLowerCase() === "none" ? "" : emoji.trim();
        if (style) b.style = style;
      });
      return i.reply({ embeds: [okEmbed("Saved! New and refreshed messages use it right away. Preview:")], components: [U.row(U.ubtn(key, "noop:preview", true))], flags: EPH });
    }
    if (sub === "button-reset") {
      setCfg((c) => { delete c.buttons[i.options.getString("key")]; });
      return success(i, "Button restored to its default look.");
    }
    if (sub === "style") {
      const mode = i.options.getString("mode");
      if (mode === "container" && !U.supportsV2())
        return deny(i, "This bot’s discord.js version is too old for container cards. Run `npm install discord.js@latest`, push, and redeploy first.");
      setCfg((c) => { c.ui.mode = mode; });
      return success(i, mode === "container"
        ? "Container cards are **on** for new messages.\n-# Tickets already open keep their old look, so switch between orders, not during them."
        : "Classic embeds are **on** for new messages.");
    }
    if (sub === "vouchgate") {
      const on = i.options.getBoolean("enabled"), old = i.options.getBoolean("include_old");
      setCfg((c) => {
        c.vouchGate.enabled = on;
        if (old) c.vouchGate.since = 0;
        else if (on && c.vouchGate.since == null) c.vouchGate.since = Date.now();
      });
      return success(i, on
        ? `Buyers must vouch their last order before ordering again${old ? " — **including older orders**" : " (only orders finished from now on)"}.\n-# Pick the “Vouched” and “No-vouch” roles in \`/setup\`. Edit the message with \`/settings edit key:vouchRequired\`.`
        : "The vouch requirement is **off**.");
    }
    if (sub === "dm") {
      const on = i.options.getBoolean("enabled");
      setCfg((c) => { c.closeDM = { enabled: on }; });
      return success(i, on ? "Buyers will get the DM when a **completed** ticket is closed. Edit it with `/settings edit key:closeDM`." : "The “order delivered” DM is **off**.");
    }
    if (sub === "backup") {
      const { AttachmentBuilder } = require("discord.js");
      const file = new AttachmentBuilder(Buffer.from(exportData()), { name: `shop-backup-${new Date().toISOString().slice(0, 10)}.json` });
      return i.reply({ embeds: [okEmbed("Here’s your backup 💾 Keep it private — it contains your payment details.")], files: [file], flags: EPH });
    }
    if (sub === "restore") {
      const f = i.options.getAttachment("file");
      if (!i.options.getBoolean("confirm")) return deny(i, "Set `confirm` to **True** — restoring replaces everything currently saved.");
      if (!f.name.toLowerCase().endsWith(".json") || f.size > 25e6) return deny(i, "Please attach a `shop-backup-….json` file.");
      await i.deferReply({ flags: EPH });
      try {
        const obj = JSON.parse(await (await fetch(f.url)).text());
        importData(obj);
        return i.editReply({ embeds: [okEmbed(`Restored ✓ — ${(obj.orders || []).length} orders, ${(obj.vouches || []).length} vouches and all settings are back.`)] });
      } catch (e) {
        return i.editReply({ embeds: [U.errEmbed(`That file couldn’t be restored: ${e.message}`)] });
      }
    }
    if (sub === "role") {
      const type = i.options.getString("type"), add = i.options.getString("action") === "add", role = i.options.getRole("role");
      setCfg((c) => {
        const set = new Set(c.roles[type]);
        add ? set.add(role.id) : set.delete(role.id);
        c.roles[type] = [...set];
      });
      return success(i, `${add ? "Added" : "Removed"} ${role} ${add ? "to" : "from"} **${type}** roles.`);
    }
  }),
};

settings.autocomplete = (i) => {
  const q = String(i.options.getFocused()).toLowerCase();
  return i.respond(TEXT_KEYS.filter((k) => k.toLowerCase().includes(q)).slice(0, 25).map((k) => ({ name: k, value: k })));
};

/* ───────── /form (order types + forms) ───────── */
const form = {
  data: base("form", "📝 Customize order types and their forms")
    .addSubcommand((s) => s.setName("view").setDescription("Show all order types"))
    .addSubcommand((s) =>
      s.setName("set").setDescription("Create or update an order type")
        .addStringOption((o) => o.setName("id").setDescription("Short id, e.g. plus or gift").setRequired(true))
        .addStringOption((o) => o.setName("label").setDescription("Button/display name, e.g. RBX Plus"))
        .addStringOption((o) => o.setName("emoji").setDescription("Button emoji"))
        .addStringOption((o) => o.setName("header").setDescription("Header shown on the order form result"))
        .addStringOption((o) => o.setName("fields").setDescription("Up to 4 comma-separated fields, e.g. Username (RB / DC), Item, Amount / Quantity"))
    )
    .addSubcommand((s) => s.setName("remove").setDescription("Remove an order type").addStringOption((o) => o.setName("id").setDescription("Order type id").setRequired(true))),
  execute: guard(async (i) => {
    const sub = i.options.getSubcommand();
    const types = getCfg().orderTypes;
    if (sub === "view")
      return i.reply({
        flags: EPH,
        embeds: [themed({ accent: true, thumb: false }).setTitle("📝・ Order Types").setDescription(types.map((t) => `${t.emoji} **${t.label}** (\`${t.id}\`)\n♐︎・${t.header}\n${t.form.map((f) => `✦ ${f}`).join("\n")}`).join("\n\n"))],
      });
    const id = i.options.getString("id").toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!id) return deny(i, "Invalid id.");
    if (sub === "remove") {
      if (types.length <= 1) return deny(i, "You need at least one order type.");
      if (!types.some((t) => t.id === id)) return deny(i, "No order type with that id.");
      setCfg((c) => (c.orderTypes = c.orderTypes.filter((t) => t.id !== id)));
      return success(i, `Removed **${id}**.`);
    }
    const cur = types.find((t) => t.id === id);
    const fieldsRaw = i.options.getString("fields");
    let fields = cur?.form;
    if (fieldsRaw) {
      fields = fieldsRaw.split(",").map((s) => s.trim()).filter(Boolean);
      if (fields.length < 1 || fields.length > 4) return deny(i, "Use between **1 and 4** fields (Discord modals hold 5; one slot is kept for the staff price).");
      if (fields.some((f) => f.length > 45)) return deny(i, "Each field name must be 45 characters or fewer.");
    }
    if (!cur && (!fields || !i.options.getString("label"))) return deny(i, "New order types need a `label` and `fields`.");
    if (!cur && types.length >= 5) return deny(i, "You can have up to 5 order types.");
    const next = {
      id,
      label: i.options.getString("label") || cur.label,
      emoji: i.options.getString("emoji") || cur?.emoji || "🛒",
      header: i.options.getString("header") || cur?.header || i.options.getString("label").toUpperCase(),
      form: fields,
    };
    setCfg((c) => {
      const idx = c.orderTypes.findIndex((t) => t.id === id);
      idx >= 0 ? (c.orderTypes[idx] = next) : c.orderTypes.push(next);
    });
    return success(i, `${cur ? "Updated" : "Created"} **${next.label}**. New tickets will use this form.`);
  }),
};

/* ───────── /payment ───────── */
const payment = {
  data: base("payment", "💳 Configure your payment account")
    .addSubcommand((s) =>
      s.setName("setup").setDescription("Set the payment account and QR code")
        .addStringOption((o) => o.setName("method").setDescription("e.g. GCash").setRequired(true))
        .addStringOption((o) => o.setName("account_name").setDescription("Name on the account").setRequired(true))
        .addStringOption((o) => o.setName("account_number").setDescription("Account / mobile number").setRequired(true))
        .addAttachmentOption((o) => o.setName("qr").setDescription("Payment QR code image"))
    )
    .addSubcommand((s) => s.setName("view").setDescription("Preview the saved payment info")),
  execute: guard(async (i) => {
    const sub = i.options.getSubcommand();
    if (sub === "setup") {
      const qr = i.options.getAttachment("qr");
      let qrPath;
      if (qr) {
        if (!(qr.contentType || "").startsWith("image/")) return deny(i, "The QR must be an image file.");
        await i.deferReply({ flags: EPH });
        const buf = Buffer.from(await (await fetch(qr.url)).arrayBuffer());
        qrPath = path.join(DATA_DIR, `payment-qr${path.extname(qr.name) || ".png"}`);
        fs.writeFileSync(qrPath, buf);
      }
      setCfg((c) => {
        c.payment.method = i.options.getString("method");
        c.payment.name = i.options.getString("account_name");
        c.payment.number = i.options.getString("account_number");
        if (qrPath) c.payment.qr = qrPath;
      });
      return success(i, `Payment account saved${qrPath ? " with your QR code" : ""}. ♡`);
    }
    const p = getCfg().payment;
    if (!p.name) return deny(i, "No payment account yet — use `/payment setup`.");
    const { paymentPayload } = require("../flows/orders");
    const payload = paymentPayload({ number: 1, price: 250, user_id: "0", type_label: "RBX Plus", status: "awaiting_payment", fields: [], more: [] }, { preview: true });
    return i.reply({ ...payload, flags: (payload.flags || 0) | EPH });
  }),
};

/* ───────── /vouch ───────── */
const vouch = {
  data: new SlashCommandBuilder().setName("vouch").setDescription("💙 Vouch system").setDMPermission(false)
    .addSubcommand((s) => s.setName("count").setDescription("Show the total number of vouches"))
    .addSubcommand((s) =>
      s.setName("setup").setDescription("Set the vouch channel (admin)")
        .addChannelOption((o) => o.setName("channel").setDescription("Where vouches are posted").addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addIntegerOption((o) => o.setName("starting_count").setDescription("Add past vouches to the counter (optional)").setMinValue(0))
    )
    .addSubcommand((s) =>
      s.setName("add").setDescription("💙 Post a vouch — no ticket needed")
        .addUserOption((o) => o.setName("user").setDescription("Who is vouching (pick yourself — admins can pick anyone)").setRequired(true))
        .addStringOption((o) => o.setName("feedback").setDescription("The feedback").setRequired(true).setMinLength(5).setMaxLength(500))
        .addAttachmentOption((o) => o.setName("proof").setDescription("Screenshot of the successful transaction").setRequired(true))
        .addStringOption((o) => o.setName("item").setDescription("What was bought, exactly as it should show (RBX Plus, payout…). Empty = last order").setMaxLength(100))
        .addStringOption((o) => o.setName("purchased").setDescription("How much, exactly as it should show (600 robux, 4500rs…). Empty = last order").setMaxLength(100))
        .addAttachmentOption((o) => o.setName("proof2").setDescription("Extra photo (optional)"))
        .addAttachmentOption((o) => o.setName("proof3").setDescription("Extra photo (optional)"))
        .addAttachmentOption((o) => o.setName("proof4").setDescription("Extra photo (optional)"))
    )
    .addSubcommand((s) =>
      s.setName("edit").setDescription("✏️ Edit a posted vouch by its message ID (admin)")
        .addStringOption((o) => o.setName("message_id").setDescription("ID of the vouch post in the vouch channel").setRequired(true))
        .addUserOption((o) => o.setName("user").setDescription("Change who the vouch belongs to"))
        .addStringOption((o) => o.setName("feedback").setDescription("New feedback").setMaxLength(500))
        .addStringOption((o) => o.setName("item").setDescription("New item (e.g. RBX Plus, payout)").setMaxLength(100))
        .addStringOption((o) => o.setName("purchased").setDescription("New purchased text, exactly as it should show").setMaxLength(100))
        .addAttachmentOption((o) => o.setName("proof").setDescription("Add a picture — it goes after the existing ones"))
        .addAttachmentOption((o) => o.setName("proof2").setDescription("Another picture to add (optional)"))
        .addAttachmentOption((o) => o.setName("proof3").setDescription("Another picture to add (optional)"))
        .addAttachmentOption((o) => o.setName("proof4").setDescription("Another picture to add (optional)"))
        .addBooleanOption((o) => o.setName("replace").setDescription("True = swap ALL old pictures for the new ones (default: keep and add)"))
    )
    .addSubcommand((s) =>
      s.setName("check").setDescription("📋 How many times someone vouched in the vouch channel")
        .addUserOption((o) => o.setName("user").setDescription("Who to check (default: you)"))
        .addUserOption((o) => o.setName("user2").setDescription("Second person (optional)"))
        .addUserOption((o) => o.setName("user3").setDescription("Third person (optional)"))
        .addBooleanOption((o) => o.setName("all").setDescription("Everyone at once, ranked (admin only)"))
    )
    .addSubcommand((s) =>
      s.setName("manual").setDescription("Allow or block buyers from typing their own vouch details (admin)")
        .addBooleanOption((o) => o.setName("enabled").setDescription("Let buyers post manual vouches").setRequired(true))
    )
    .addSubcommand((s) =>
      s.setName("reactions").setDescription("😍 Choose the emojis the bot adds to every vouch (admin)")
        .addStringOption((o) => o.setName("emojis").setDescription("Paste up to 10 emojis in order, or none to turn off. Leave empty to view."))
    )
    .addSubcommand((s) =>
      s.setName("react-old").setDescription("😍 Add the reactions to vouches that are already posted (admin)")
        .addIntegerOption((o) => o.setName("limit").setDescription("How many recent messages to scan (default 200)").setMinValue(10).setMaxValue(500))
    ),
  execute: async (i) => {
    const sub = i.options.getSubcommand();
    const V = require("../flows/vouch");
    if (sub === "add") return V.addVouch(i);
    if (sub === "check") return V.checkVouches(i);
    if (sub === "count")
      return i.reply({ embeds: [themed({ accent: true }).setTitle("💙・ Total Vouches").setDescription(`**${V.vouchCount().toLocaleString()}** Archies have vouched for us so far! ♡`)] });
    if (!isAdmin(i.member)) return deny(i, "Only **admins** can use this.");
    if (sub === "edit") return V.editVouch(i);
    if (sub === "manual") {
      const on = i.options.getBoolean("enabled");
      setCfg((c) => { c.manualVouch = { enabled: on }; });
      return success(i, on ? "Buyers can now post manual vouches with `/vouch add item: purchased:`." : "Manual vouches are **off** for buyers (admins can still add them).");
    }
    if (sub === "react-old") return V.reactOld(i);
    if (sub === "reactions") {
      const raw = i.options.getString("emojis");
      const cur = getCfg().vouchReactions || [];
      if (raw == null) return i.reply({ embeds: [okEmbed(`Current vouch reactions: ${cur.join(" ") || "*none*"}`)], flags: EPH });
      if (raw.trim().toLowerCase() === "none") {
        setCfg((c) => { c.vouchReactions = []; });
        return success(i, "Auto-reactions are now **off**.");
      }
      const found = raw.match(/<a?:\w{2,32}:\d{15,25}>|\p{Extended_Pictographic}\uFE0F?/gu) || [];
      if (!found.length) return deny(i, "I couldn’t find any emojis. Paste them like `<a:name:123…>` or normal emojis.");
      setCfg((c) => { c.vouchReactions = found.slice(0, 10); });
      return success(i, `New vouch posts will get: ${found.slice(0, 10).join(" ")}\n-# Run \`/vouch react-old\` to add them to existing vouches too.`);
    }
    const ch = i.options.getChannel("channel");
    const start = i.options.getInteger("starting_count");
    setCfg((c) => {
      c.channels.vouch = ch.id;
      if (start != null) c.vouchOffset = start;
    });
    return success(i, `Vouches will now be posted in ${ch}.${start != null ? ` Counter starts at **${start}**.` : ""}`);
  },
};

/* ───────── /tip (staff) ───────── */
const tip = {
  data: new SlashCommandBuilder().setName("tip").setDescription("💸 Add a tip by hand (e.g. the buyer paid extra) and post it in the tips channel").setDMPermission(false)
    .addUserOption((o) => o.setName("user").setDescription("Who tipped").setRequired(true))
    .addNumberOption((o) => o.setName("amount").setDescription("Tip amount in PHP").setRequired(true).setMinValue(1).setMaxValue(1000000)),
  execute: async (i) => {
    if (!isStaff(i.member)) return deny(i, "Only **staff** can add tips.");
    if (!getCfg().channels.tips) return deny(i, "Set the tips channel first in `/setup` → *Tips channel*.");
    const user = i.options.getUser("user");
    const amount = Math.round(i.options.getNumber("amount") * 100) / 100;
    await i.deferReply({ flags: EPH });
    const r = await require("../core").addManualTip(i.guild, i.channelId, user.id, amount, i.user.id);
    if (!r.msg) return i.editReply({ embeds: [U.errEmbed("I couldn’t post in the tips channel. Check my permissions there.")] });
    return i.editReply({ embeds: [okEmbed(`Tip of **${php(amount)}** from ${user} posted → ${r.msg.url}${r.attached ? "\n-# Added to this order — a refund will remove it too." : ""}`)] });
  },
};

/* ───────── /stats ───────── */
const stats = {
  data: new SlashCommandBuilder().setName("stats").setDescription("📊 Shop statistics").setDMPermission(false),
  execute: async (i) => {
    if (!isStaff(i.member)) return deny(i, "Only **staff** can view stats.");
    const everything = Orders.all();
    const orders = everything.filter((o) => o.kind === "order");
    const doneO = orders.filter((o) => o.status === "done");
    const sum = (arr, k) => arr.reduce((t, o) => t + (o[k] || 0), 0);
    const off = 8 * 3600e3; // Philippine time
    const start = Math.floor((Date.now() + off) / 86400e3) * 86400e3 - off;
    const todayO = doneO.filter((o) => o.done_at >= start);
    const active = orders.filter((o) => !o.closed && o.status !== "done" && o.status !== "refunded");
    const awaiting = active.filter((o) => o.status === "payment_submitted").length;
    const reports = everything.filter((o) => o.kind === "report" && !o.closed).length;
    const spend = {};
    for (const o of doneO) {
      spend[o.user_id] = spend[o.user_id] || { s: 0, c: 0 };
      spend[o.user_id].s += o.price || 0;
      spend[o.user_id].c += 1;
    }
    const top = Object.entries(spend).sort((x, y) => y[1].s - x[1].s).slice(0, 3).map(([user_id, v]) => ({ user_id, ...v }));
    const medals = ["🥇", "🥈", "🥉"];
    const e = themed({ accent: true, banner: true })
      .setTitle("📊・ V’s Discounted — Shop Stats")
      .addFields(
        { name: "☾ Today", value: `${todayO.length} orders\n${php(sum(todayO, "price"))}`, inline: true },
        { name: "✦ All-time", value: `${doneO.length} completed\n${php(sum(doneO, "price"))}`, inline: true },
        { name: "💎 Robux sold", value: rbx(sum(doneO, "robux")), inline: true },
        { name: "📦 Total orders", value: String(orders.length), inline: true },
        { name: "⏳ Active", value: `${active.length} (${awaiting} awaiting verification)`, inline: true },
        { name: "📋 Open reports", value: String(reports), inline: true },
        { name: "💸 Tips received", value: php(Orders.all().reduce((sum, x) => sum + (x.tip || 0), 0) + getKV("manual_tips", []).reduce((sum, t) => sum + t.amount, 0)), inline: true },
        { name: "💙 Vouches", value: String(require("../flows/vouch").vouchCount()), inline: true },
        { name: "👑 Top Archies", value: top.length ? top.map((t, n) => `${medals[n]} <@${t.user_id}> — ${php(t.s)} (${t.c})`).join("\n") : "*No completed orders yet*" }
      );
    return i.reply({ embeds: [e], flags: EPH });
  },
};

module.exports = [setup, settings, form, payment, vouch, tip, stats];
