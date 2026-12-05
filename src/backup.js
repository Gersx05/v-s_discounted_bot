"use strict";
// Posts a copy of ALL data to the private logs channel, so a lost disk can always be restored with /settings restore.
const { AttachmentBuilder } = require("discord.js");
const { getCfg, exportData } = require("./db");
const { logErr } = require("./util");

async function sendBackup(client, reason = "auto") {
  const cfg = getCfg();
  if (!cfg.channels.logs || !cfg.categories.opened) return false;
  const ch = await client.channels.fetch(cfg.channels.logs).catch(() => null);
  if (!ch) return false;
  const name = `shop-backup-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`;
  await ch
    .send({
      content: `💾 **Shop backup** (${reason}) — private, keep it safe.\n-# Lost your settings after an update? Run \`/settings restore\` with this file and \`confirm: True\`.`,
      files: [new AttachmentBuilder(Buffer.from(exportData()), { name })],
    })
    .catch((e) => logErr("backup", e));
  return true;
}

function startBackups(client) {
  setTimeout(() => sendBackup(client, "bot started").catch(() => {}), 60_000);
  setInterval(() => sendBackup(client, "daily").catch(() => {}), 24 * 3600 * 1000);
}
module.exports = { sendBackup, startBackups };
