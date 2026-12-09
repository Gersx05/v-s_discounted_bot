"use strict";
require("dotenv").config();
const { Client, GatewayIntentBits, Events, REST, Routes, ActivityType } = require("discord.js");
const { Orders, getCfg, storageInfo } = require("./db");
const { startBackups } = require("./backup");
const { errEmbed, EPH, logErr } = require("./util");
const commands = require("./commands");
const orders = require("./flows/orders");
const vouch = require("./flows/vouch");
const embedStudio = require("./flows/embedBuilder");
const setup = require("./flows/setup");

for (const k of ["DISCORD_TOKEN", "CLIENT_ID"]) {
  if (!process.env[k]) {
    console.error(`Missing ${k} in your .env file. See .env.example`);
    process.exit(1);
  }
}

const client = new Client({
  // MessageContent is required so the bot can see the screenshots customers upload (payment proof + vouch).
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
});

// Buttons, menus and modals use static custom IDs, so they keep working after restarts.
const router = {
  panel: orders.handle, otype: orders.handle, order: orders.handle, ticket: orders.handle,
  report: orders.handle, pay: orders.handle, vouch: vouch.handle, embed: embedStudio.handle, setup: setup.handle, tpl: require("./flows/templates").handle,
};

async function registerCommands() {
  const rest = new REST().setToken(process.env.DISCORD_TOKEN);
  const body = [...commands.values()].map((c) => c.data.toJSON());
  const route = process.env.GUILD_ID
    ? Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID)
    : Routes.applicationCommands(process.env.CLIENT_ID);
  await rest.put(route, { body });
  console.log(`✦ Registered ${body.length} slash commands ${process.env.GUILD_ID ? "(guild)" : "(global — can take up to 1h)"}`);
}

client.once(Events.ClientReady, async (c) => {
  console.log(`♐ Logged in as ${c.user.tag}`);
  console.log("✦ Build: 2026-12-09-f (separate messages, vouch photos, reactions, close DM)");
  c.user.setActivity("V’s Discounted ♡", { type: ActivityType.Watching });
  try { await registerCommands(); } catch (e) { logErr("register", e); }
  const st = storageInfo();
  console.log(`✦ Data file: ${st.dir}/shop.json ${st.mounted === true ? "(on a mounted volume ✓)" : st.mounted === false ? "(NOT a mounted volume)" : ""} • ${st.existed ? `loaded ${st.orders} orders, ${st.vouches} vouches` : "NEW empty database"}`);
  if (process.env.RAILWAY_ENVIRONMENT && !st.volumeAttached)
    console.log("⚠️⚠️ WARNING: NO Volume is attached to this service, so your data is ERASED on every redeploy. On the project canvas: right-click → Volume → pick this service → mount path /data.");
  else if (process.env.RAILWAY_ENVIRONMENT && st.volumeAttached) console.log(`✦ Railway Volume attached at ${process.env.RAILWAY_VOLUME_MOUNT_PATH} — your data is safe across updates.`);
  const cfg = getCfg();
  if (!cfg.categories.opened || !cfg.channels.logs) console.log("→ Not fully configured yet. Run /setup in your server (or /settings restore with a backup file).");
  startBackups(c);
});

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (!i.guild) return;
    if (i.isAutocomplete()) {
      const c = commands.get(i.commandName);
      if (c?.autocomplete) await c.autocomplete(i);
    } else if (i.isChatInputCommand()) {
      const cmd = commands.get(i.commandName);
      if (cmd) await cmd.execute(i);
    } else if (i.isMessageComponent() || i.isModalSubmit()) {
      const h = router[i.customId.split(":")[0]];
      if (h) await h(i);
    }
  } catch (err) {
    console.error("[interaction]", i.customId || i.commandName, err);
    const payload = { embeds: [errEmbed("Something went wrong on my end. Please try again or ping a staff member.")], flags: EPH };
    try {
      if (i.deferred || i.replied) await i.followUp(payload);
      else await i.reply(payload);
    } catch {}
  }
});

// If a ticket channel is deleted by hand, free the customer so they can open a new one.
client.on(Events.ChannelDelete, (ch) => {
  const o = Orders.byChannel(ch.id);
  if (o && !o.closed) Orders.update(o.id, { closed: 1 });
});

process.on("unhandledRejection", (e) => logErr("unhandledRejection", e));
client.login(process.env.DISCORD_TOKEN);
