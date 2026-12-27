# ♐ V’s Discounted — Discord Shop Bot

Automated Robux-shop bot: ticket panel → order forms → claim & price → payment (QR + proof) → verification → completion → vouches.
Everything is configurable **from Discord** (no code edits). Data lives in SQLite, buttons are persistent, and ticket numbers never reset.

---

## 1 · Create the bot (5 min)

1. Go to <https://discord.com/developers/applications> → **New Application** → name it *V’s Discounted*.
2. **Bot** tab → **Reset Token** → copy it (this is `DISCORD_TOKEN`).
3. Same tab → **Privileged Gateway Intents** → turn ON **Message Content Intent**
   (needed so the bot can receive the payment / vouch screenshots customers upload).
4. **General Information** → copy **Application ID** (this is `CLIENT_ID`).
5. **OAuth2 → URL Generator** → scopes `bot` + `applications.commands` → permission **Administrator**
   (simplest; minimum is Manage Channels, Manage Roles, View Channels, Send Messages, Manage Messages, Embed Links, Attach Files, Read Message History).
6. Open the generated URL and invite the bot to your server. Drag the bot’s role **above** nothing special — it just needs to exist with those permissions.

## 2 · Install & run

Requires **Node.js 20+**.

```bash
npm install
cp .env.example .env      # then fill in DISCORD_TOKEN, CLIENT_ID, GUILD_ID
npm start
```

Slash commands register automatically on every start (instantly when `GUILD_ID` is set).

## 3 · First-time setup inside Discord

1. `/setup` → **Staff roles** / **Admin roles** from the dropdown, then press **✨ Auto-Create Missing Channels**
   (builds the 4 ticket categories, a private logs channel and a vouch channel). You can also point to existing ones.
2. `/payment setup` → method (GCash), account name, number, and upload your **QR image**.
3. `/panel setup` → the embed studio opens; tweak the look, pick the channel, press **Publish**.
4. Optional polish: `/settings theme`, `/settings text`, `/form set`, `/vouch setup`.

You’re live ✦

## 4 · How an order flows

| Step | What happens |
|---|---|
| Panel → **Orders** → RBX Plus / Gifting | Private ticket created in **Opened** (one active ticket per customer) |
| **Fill Out Order Form** | Modal → the styled form result + ORDER DETAILS replace the welcome embed |
| Staff **Claim Order** | Modal pre-filled with the customer’s info; staff only types the **price** → ticket moves to **Claimed** as `processing-user-001`, ORDER CONFIRMED is posted |
| Customer **Proceed to Payment** | Private payment embed with QR, **Copy Payment Details**, **Submit Payment Proof** |
| Proof | Customer enters the reference no. → uploads screenshot in the ticket (bot re-posts it neatly and deletes the original) |
| Staff **Verify / Reject** | Only *Verify* marks it paid → ticket moves to **Paid** as `paid-user-001` |
| `/done` | Works only on verified-paid orders → **Done** category, thank-you embed + 💙 **Leave a Vouch** |
| Vouch | Rating + feedback modal → screenshot upload → published in the vouch channel (item / Robux / price pulled from the order) |

## 5 · Commands

| Command | Who | What |
|---|---|---|
| `/setup` `/settings` `/form` `/payment setup\|view` `/vouch setup` | Admin | Configuration |
| `/annc` · `/annc-edit` | Admin | Send / edit announcements (title, color, thumbnail, banner, footer, channel, role ping, link button) |
| `/embed create\|edit\|preview\|send\|delete\|template` | Admin | Interactive embed studio (buttons, dropdowns, modals) |
| `/panel setup\|edit` | Admin | Publish / modify the ticket panel |
| `/claim` `/unclaim` `/price` `/paid` `/done` | Staff | Order processing |
| `/close` `/reopen` `/rename` `/add` `/remove` `/transcript` | Staff | Ticket management |
| `/order info` `/stats` | Staff | Lookups & shop statistics |
| `/vouch count` | Everyone | Total vouches |
| `/eligible check` | Everyone | Is this Roblox user eligible for a payout in each community? |
| `/community link\|list\|remove` | Admin | Manage the communities that `/eligible check` looks at |

`/settings` sub-commands: `view`, `theme`, `naming`, `text` (rewrite any bot embed), `text-reset`, `panel` (button labels/emojis), `role`.
`/form set id:gift fields:"Roblox Username, Game Name, Item Name, Robux Amount"` edits (or creates) order types — up to 5 types, 4 fields each, one field must contain “Robux”.

### Payout eligibility: Roblox API key

`/eligible check` needs `ROBLOX_API_KEY` to read join dates (without it, members show as “MEMBER” instead of “ELIGIBLE”).

1. <https://create.roblox.com/dashboard/credentials> → **Create API Key**, under your own account.
2. Add the **groups** API with **read** access only (`group:read`).
3. Put the key in `.env` as `ROBLOX_API_KEY=…` (and in your host’s variables), then restart the bot.

The default wait is 14 days. Change it per community with `/community link … days:`.

## 6 · Hosting

The bot is a long-running Node process and needs a **persistent disk** for `data/` (SQLite DB + QR image).

* **VPS (recommended):** `npm i -g pm2 && pm2 start src/index.js --name vs-bot && pm2 save && pm2 startup`
* **Railway / Render / Fly:** deploy the repo, set the env vars, and **mount a volume**, then set `DATA_DIR` to the volume path (e.g. `/data`). Start command: `npm start`.
* **Pterodactyl / bot hosts:** upload files, run `npm install`, set env vars, start with `npm start`.

Back up `data/shop.db` regularly.

## 7 · Good to know

* **Channel renames** are limited by Discord to 2 per 10 minutes per channel. The bot queues them, so a very fast Claimed → Paid → Done sequence may rename a little late. Moving between categories is instant.
* **Categories hold 50 channels.** If one fills up, the move fails (logged) — use `/close` + delete old tickets, or point the category to a new one with `/setup`.
* **Image links** for thumbnails/banners must be permanent URLs (Imgur, GitHub raw, your own host). Discord attachment links expire. The payment QR is stored on the bot’s disk, so it never expires.
* Transcripts are HTML files sent to the logs channel; attachment links inside them follow Discord’s expiry.
* Pending screenshot uploads (the 3-minute window) are held in memory — if the bot restarts during that window the customer just presses the button again. All other buttons survive restarts.
* Never commit `.env`; the token is read from environment variables only.
