"use strict";
// Full per-embed editor: /settings edit key:<embed>  →  text, color, thumbnail, banner and footer, with live preview.
const { getCfg, setCfg } = require("../db");
const { TEXT_KEYS, DEFAULT_TEXTS, SAMPLE, SAMPLE_BY_KEY, VARS_HINT } = require("../theme");
const { isAdmin, deny, btn, row, modal, validHex, isUrl, textEmbed, ButtonStyle } = require("../util");

function view(key) {
  return {
    content: `-# ✏️ Editing **${key}** ・ preview uses sample data\n-# Placeholders: ${VARS_HINT[key] || "{user} {shop}"}`,
    embeds: [textEmbed(key, SAMPLE_BY_KEY[key] || SAMPLE, { accent: true })],
    components: [
      row(
        btn(`tpl:text:${key}`, "Title & Text", ButtonStyle.Primary, "📝"),
        btn(`tpl:look:${key}`, "Color & Images", ButtonStyle.Primary, "🎨"),
        btn(`tpl:foot:${key}`, "Footer", ButtonStyle.Primary, "🔻"),
        btn(`tpl:reset:${key}`, "Reset to Default", ButtonStyle.Danger, "♻️")
      ),
    ],
  };
}

const okLink = (v) => !v || v.toLowerCase() === "none" || isUrl(v);

async function handle(i) {
  if (!isAdmin(i.member)) return deny(i, "Only **admins** can edit embeds.");
  const [, act, key] = i.customId.split(":");
  if (!TEXT_KEYS.includes(key)) return deny(i, "Unknown embed.");
  const ov = getCfg().texts[key] || {};
  const cur = { ...DEFAULT_TEXTS[key], ...ov };

  if (i.isButton()) {
    if (act === "text")
      return i.showModal(modal(`tpl:mtext:${key}`, `Edit: ${key}`, [
        { id: "title", label: "Title (empty = no title)", value: cur.title, max: 256, required: false },
        { id: "desc", label: "Description / template", long: true, value: cur.description, max: 4000, required: false },
      ]));
    if (act === "look")
      return i.showModal(modal(`tpl:mlook:${key}`, "Color & Images", [
        { id: "color", label: "Color (hex, empty = theme)", value: ov.color, max: 7, required: false, ph: "#87CEFA" },
        { id: "thumb", label: "Thumbnail URL (none = hide)", value: ov.thumbnail, required: false },
        { id: "image", label: "Banner image URL (none = hide)", value: ov.image, required: false },
      ]));
    if (act === "foot")
      return i.showModal(modal(`tpl:mfoot:${key}`, "Footer", [
        { id: "text", label: "Footer text (none = hide)", value: ov.footer, max: 2048, required: false },
        { id: "icon", label: "Footer icon URL", value: ov.footerIcon, required: false },
      ]));
    if (act === "reset") {
      setCfg((c) => { delete c.texts[key]; });
      return i.update(view(key));
    }
    return;
  }

  if (i.isModalSubmit()) {
    const f = (k) => i.fields.getTextInputValue(k).trim();
    if (act === "mtext") {
      const description = i.fields.getTextInputValue("desc");
      setCfg((c) => { c.texts[key] = { ...(c.texts[key] || {}), title: f("title"), description }; });
    } else if (act === "mlook") {
      if (f("color") && !validHex(f("color"))) return deny(i, "Color must be a hex code like `#87CEFA`.");
      if (!okLink(f("thumb")) || !okLink(f("image"))) return deny(i, "Image links must start with `http://` or `https://` (or type `none`).");
      setCfg((c) => {
        const t = (c.texts[key] = c.texts[key] || {});
        t.color = f("color") ? (f("color").startsWith("#") ? f("color") : `#${f("color")}`) : "";
        t.thumbnail = f("thumb");
        t.image = f("image");
      });
    } else if (act === "mfoot") {
      if (f("icon") && !isUrl(f("icon"))) return deny(i, "The footer icon must be a valid image URL.");
      setCfg((c) => {
        const t = (c.texts[key] = c.texts[key] || {});
        t.footer = f("text");
        t.footerIcon = f("icon");
      });
    }
    return i.update(view(key));
  }
}

module.exports = { handle, view };
