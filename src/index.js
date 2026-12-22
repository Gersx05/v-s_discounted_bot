"use strict";
require("dotenv").config();
const { Client, GatewayIntentBits, Events, REST, Routes, ActivityType } = require("discord.js");
const { Orders, getCfg, setCfg, storageInfo } = require("./db");
const { startBackups } = require("./backup");
const { errEmbed, EPH, logErr } = require("./util");
const commands = require("./commands");
const { DEFAULT_ORDER_TYPES } = require("./theme");
const orders = require("./flows/orders");
const vouch = require("./flows/vouch");
const embedStudio = require("./flows/embedBuilder");
const setup = require("./flows/setup");
const giveaways = require("./giveaways");
const invites = require("./invites");

for (const k of ["DISCORD_TOKEN", "CLIENT_ID"]) {
  if (!process.env[k]) {
    console.error(`Missing ${k} in your .env file. See .env.example`);
    process.exit(1);
  }
}

// This bot keeps ONE shop's data, so it only works in your own server (GUILD_ID). If someone adds it elsewhere it leaves.
const HOME = process.env.GUILD_ID || null;
const allowed = (id) => !HOME || id === HOME;

// Buttons, menus and modals use static custom IDs, so they keep working after restarts.
const router = {
  panel: orders.handle, otype: orders.handle, order: orders.handle, ticket: orders.handle,
  report: orders.handle, pay: orders.handle, vouch: vouch.handle, embed: embedStudio.handle, setup: setup.handle,
  tpl: require("./flows/templates").handle, gw: giveaways.handle,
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

async function boot(withMembers) {
  const intents = [
    GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, // needed to see payment / vouch screenshots
    GatewayIntentBits.GuildInvites, // invite tracker
  ];
  if (withMembers) intents.push(GatewayIntentBits.GuildMembers); // invite tracker (privileged: enable "Server Members Intent")
  const client = new Client({ intents });

  client.once(Events.ClientReady, async (c) => {
    console.log(`♐ Logged in as ${c.user.tag}`);
    console.log("✦ Build: 2026-12-22-o (vouch user/edit/check, /tip, proof fallback)");
    for (const g of c.guilds.cache.values())
      if (!allowed(g.id)) { console.log(`⚠️ Leaving unauthorised server "${g.name}" (${g.id}) — this bot only works in GUILD_ID.`); await g.leave().catch(() => {}); }
    setCfg((cf) => {
      if (cf.vouchGate.since == null) cf.vouchGate.since = Date.now();
      // one-time: add the new "Others" order button next to RBX Plus / RBX Gifting
      if (!cf.migrations?.others) {
        cf.migrations = { ...cf.migrations, others: true };
        if (!cf.orderTypes.some((t) => t.id === "others") && cf.orderTypes.length < 5) cf.orderTypes.push(structuredClone(DEFAULT_ORDER_TYPES.find((t) => t.id === "others")));
      }
    }); // the vouch rule only covers orders finished from now on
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
    giveaways.startScheduler(c);
    if (withMembers) {
      invites.register(c);
      await invites.cacheAll(c);
      console.log("✦ Invite tracker: ON");
    } else console.log("⚠️ Invite tracker is OFF — turn on “Server Members Intent” in the Developer Portal (Bot → Privileged Gateway Intents) and redeploy.");
  });

  client.on(Events.InteractionCreate, async (i) => {
    try {
      if (!i.guild || !allowed(i.guildId)) return;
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

  client.on(Events.GuildCreate, (g) => {
    if (allowed(g.id)) return;
    console.log(`⚠️ Someone added the bot to "${g.name}" (${g.id}) — leaving.`);
    g.leave().catch(() => {});
  });

  // If a ticket channel is deleted by hand, free the customer so they can open a new one.
  client.on(Events.ChannelDelete, (ch) => {
    const o = Orders.byChannel(ch.id);
    if (o && !o.closed) Orders.update(o.id, { closed: 1 });
  });

  try {
    await client.login(process.env.DISCORD_TOKEN);
  } catch (e) {
    // Server Members Intent not enabled yet → keep the shop running without the invite tracker.
    if (withMembers && (e.code === "DisallowedIntents" || /disallowed intents/i.test(e.message))) {
      console.log("⚠️ “Server Members Intent” is not enabled — starting without the invite tracker.");
      await client.destroy();
      return boot(false);
    }
    throw e;
  }
}

process.on("unhandledRejection", (e) => logErr("unhandledRejection", e));
boot(true);
