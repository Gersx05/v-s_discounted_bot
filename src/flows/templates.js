"use strict";
const { setCfg } = require("../db");
const { TEXT_KEYS } = require("../theme");
const { isAdmin, deny, success } = require("../util");

async function handle(i) {
  if (!isAdmin(i.member)) return deny(i, "Only **admins** can edit embed templates.");
  const key = i.customId.split(":")[1];
  if (!TEXT_KEYS.includes(key)) return deny(i, "Unknown embed.");
  const title = i.fields.getTextInputValue("title").trim();
  const description = i.fields.getTextInputValue("desc");
  setCfg((c) => (c.texts[key] = { title, description }));
  return success(i, `Saved the **${key}** design! It shows on new messages and refreshes on existing ones the next time they update.`);
}
module.exports = { handle };
