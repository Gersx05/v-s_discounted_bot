"use strict";

const SHOP = "V’s Discounted";

// Every customer-facing embed text can be overridden from Discord with /settings text.
// Placeholders: {shop} {user} {method} {ticket} {n}
const DEFAULT_TEXTS = {
  panel: {
    title: "୨ৎ・ Welcome, Archies!",
    description: "Select a category below to get started.\nPlease choose the appropriate option for your concern.",
  },
  orderSelect: {
    title: "𓂃・ Select an Order Type",
    description: "Choose your preferred method of purchasing Robux.",
  },
  ticketCreated: {
    title: "♡・ Ticket Successfully Created!",
    description: "Your order ticket is ready. Click below to proceed with your purchase.\n\n**Ticket:** {ticket}",
  },
  reportCreated: {
    title: "♡・ Report Ticket Created!",
    description: "Your report ticket is ready. Click below to explain your concern.\n\n**Ticket:** {ticket}",
  },
  orderWelcome: {
    title: "𓂃・ ORDER FORM",
    description:
      "Welcome, Archie! Please complete the order form below to proceed with your purchase. Make sure all information is correct before submitting.\n\n**Selected Method:** {method}",
  },
  reportWelcome: {
    title: "𓂃・ REPORT TICKET",
    description:
      "Hello, Archie! Please describe your concern in detail and attach any screenshots or videos as evidence. A staff member will assist you shortly.\n\nPlease avoid unnecessary or repeated pings.",
  },
  orderDetails: {
    title: "",
    description:
      "♐︎・𝗢𝗥𝗗𝗘𝗥 𝗗𝗘𝗧𝗔𝗜𝗟𝗦\n⠀⠀⠀⠀✦ ─────── ✦\n𖤐 𝐂𝐮𝐬𝐭𝐨𝐦𝐞𝐫: {customer}\n𖤐 𝐎𝐫𝐝𝐞𝐫 𝐈𝐃: {orderid}\n𖤐 𝐎𝐫𝐝𝐞𝐫 𝐓𝐲𝐩𝐞: {type}\n╭・𝐎𝐫𝐝𝐞𝐫 𝐈𝐧𝐟𝐨𝐫𝐦𝐚𝐭𝐢𝐨𝐧\n│ ✦ Username: {username}\n│ ✦ Display Name: {displayname}\n│ ✦ Game Name: {game}\n│ ✦ Item Name: {item}\n│ ✦ Quantity: {quantity}\n│ ✦ Robux Amount: {amount} RBX\n╰────────────────\n⏳ 𝐒𝐭𝐚𝐭𝐮𝐬: {status}\n𓂃 Your order is now in queue, Archie!\n-# Kindly ping us once and patiently wait for confirmation.",
  },
  orderForm: {
    title: "",
    description: "♐︎・{header}\n╰┈➤ ᴏʀᴅᴇʀ ꜰᴏʀᴍ\n\n{formfields}",
  },
  orderConfirmed: {
    title: "୨ৎ・ ORDER CONFIRMED",
    description:
      "Your order has been reviewed and confirmed! Please proceed with your payment to continue.\n\n**Order ID:** {orderid}\n**Order Type:** {type}\n{fields}\n**Total Amount:** {total}\n**Processed By:** {staff}\n**Status:** {status}",
  },
  payment: {
    title: "𓂃・ PAYMENT DETAILS",
    description:
      "Please send the exact amount to the payment account below.\n\n**Payment Method:** {method}\n**Account Name:** {accountname}\n**Account Number:** {accountnumber}\n**Amount to Pay:** {total}\n**Order Reference:** {orderid}\n\n📸 Please submit a clear screenshot of your payment receipt after completing the transaction.",
  },
  paymentSubmitted: {
    title: "♡・ PAYMENT SUBMITTED",
    description:
      "Your payment proof has been submitted successfully. Please wait for staff verification.\n\n**Order Reference:** {orderid}\n**Customer:** {customer}\n**Amount Paid:** {paidamount}\n**Tip:** {tip}\n**Submitted:** {submitted}",
  },
  orderCompleted: {
    title: "୨ৎ・ ORDER COMPLETED!",
    description:
      "Thank you for shopping at {shop}, Archie! We hope you enjoyed your transaction with us.\n\nWe would appreciate it if you could leave a vouch about your experience.\n\n**How to vouch:**\n1. Click the **Leave a Vouch** button.\n2. Complete the required information.\n3. Attach a screenshot as proof of your successful transaction.\n4. Submit your vouch.",
  },
  vouchConfirm: {
    title: "♡・ VOUCH SUCCESSFULLY SUBMITTED!",
    description:
      "Thank you for sharing your experience, Archie!\n\n✓ Your vouch has been successfully recorded.\n✓ Submitted to the official vouch channel.",
  },
  vouchPost: {
    title: "𓂃・ CUSTOMER VOUCH #{n}",
    description:
      "**Customer:** {customer}\n**Item Purchased:** {item}\n**Robux Amount:** {robux}\n**Amount Paid:** {paid}\n**Feedback:** {feedback}\n\n**Transaction Proof:**\n*Thank you for trusting {shop}! ♡*",
  },
  closeDM: {
    title: "୨ৎ・ ORDER DELIVERED",
    description:
      "Hi {name}! Your order **{orderid}** ({type}) has been successfully sent! ♡\n\n**Robux:** {robux}\n**Total Paid:** {total}\n\nThank you for shopping at {shop}! If you haven’t yet, please leave a vouch in our vouch channel.\n☾ See you on your next order! ✦",
  },
};

const _MORE_TEXTS = {
  eligibleCheck: {
    title: "♐︎・ ELIGIBLE CHECKER",
    description:
      "𖤐 **Username:** {username}\n𖤐 **Display Name:** {displayname}\n𖤐 **Eligible in:** {eligible} of {total}\n⠀⠀⠀⠀✦ ─────── ✦\n{list}\n\n-# Based on how long you’ve been a member. Roblox has the final say on payouts.",
  },
  vouchCheck: { title: "📋・ VOUCH CHECK", description: "{list}\n\n-# Counted from the posts in {channel}" },
  vouchCheckAll: { title: "🏆・ ALL VOUCHES", description: "{list}\n\n**{total}** vouches from **{people}** people ・ {channel}" },
  vouchRequired: {
    title: "⚠️・ You did not vouch this order!",
    description:
      "You haven’t vouched for your last order yet.\n\n**Your previous order**\n**Order:** {orderid} • {type}\n{fields}\n**Total:** {total}\n\nPlease vouch first to order again:\n✦ Press **Leave a Vouch** in {ticket}\n✦ or use `/vouch add`",
  },
  orderRefunded: {
    title: "↩️・ ORDER CANCELLED",
    description:
      "Your order **{orderid}** ({type}) has been cancelled and refunded by {staff}.\n\n**Reason:** {reason}\n**Amount:** {total}\n{tipnote}\n\nWe’ll send your refund manually. If you have questions, message us here. ♡",
  },
  tipPost: {
    title: "",
    description:
      "<a:darkbluearrow:1577916172500865085>  ✦ **{username}** just tipped our shop **₱{amount}**! Thank you so much! <a:BlueSagittariusHeart:1577915517115699241>",
  },
  giveaway: {
    title: "🎉・ GIVEAWAY",
    description:
      "{description}\n\n**{prize}**\n\n✦ Hosted by: {host}\n✦ Winners: **{winners}**\n✦ Entries: **{entries}**\n✦ Started: {started}\n✦ Ends: {ends}\n\nPress the button below to join! 🎉",
  },
  giveawayEnded: {
    title: "🎉・ GIVEAWAY ENDED",
    description: "**{prize}**\n\n✦ Hosted by: {host}\n✦ Winners: {winnerlist}\n✦ Entries: **{entries}**\n✦ Started: {startedat}\n✦ Ended: {endedat}",
  },
  giveawayWinners: {
    title: "୨ৎ・ WINNERS!",
    description: "Congratulations {winnerlist}! 🎉\nYou won **{prize}**!\n\n✦ Hosted by: {host}\n✦ Entries: **{entries}**\n[Jump to the giveaway]({link})",
  },
  giveawayReroll: {
    title: "🔁・ REROLLED",
    description: "New winner: {winnerlist}\nReplacing: {replaced}\nCongratulations, you won **{prize}**! 🎉\n\n[Jump to the giveaway]({link})",
  },
  giveawayJoined: { title: "", description: "🎉 You’re in! Good luck winning **{prize}** ♡\n-# Press the button again to leave." },
  giveawayLeft: { title: "", description: "You left the giveaway for **{prize}**." },
  inviteStats: {
    title: "📨・ INVITE STATS",
    description:
      "{user}\n\n✦ Total invites: **{total}**\n✦ Still in the server: **{joined}**\n✦ Left: **{left}**\n✦ Rank: **{rank}**\n\n**Still here**\n{joinedlist}\n\n**Left**\n{leftlist}",
  },
  inviteBoard: { title: "🏆・ INVITE LEADERBOARD", description: "{list}" },
  inviteJoin: { title: "", description: "✦ {member} joined — invited by {inviter} (**{total}** invites)" },
  inviteLeave: { title: "", description: "✦ **{membername}** left — they were invited by {inviter}" },
};
Object.assign(DEFAULT_TEXTS, _MORE_TEXTS);

// Reactions the bot adds to every vouch post (change with /vouch reactions)
const DEFAULT_VOUCH_REACTIONS = [
  "<a:verify:1578771942125735998>",
  "<a:BlueSagittariusHeart:1577915517115699241>",
  "<a:SaggiGif:1575457494606680074>",
];

const DEFAULT_ORDER_TYPES = [
  {
    id: "plus",
    label: "RBX Plus",
    emoji: "💎",
    header: "𝐑𝐎𝐁𝐔𝐗 𝐕𝐈𝐀 𝐏𝐋𝐔𝐒",
    form: ["Roblox Username", "Roblox Display Name", "Robux Amount"],
  },
  {
    id: "gift",
    label: "RBX Gifting",
    emoji: "🎁",
    header: "𝐑𝐎𝐁𝐔𝐗 𝐕𝐈𝐀 𝐈𝐍-𝐆𝐀𝐌𝐄 𝐆𝐈𝐅𝐓𝐈𝐍𝐆",
    form: ["Roblox Username", "Game Name", "Item Name", "Robux Amount"],
  },
  {
    id: "others",
    label: "Others",
    emoji: "📦",
    header: "𝐎𝐓𝐇𝐄𝐑 𝐎𝐑𝐃𝐄𝐑𝐒",
    form: ["Username (RB / DC)", "Item", "Amount / Quantity"],
  },
];

// Sample data used by the live preview in /settings edit
const SAMPLE = {
  shop: SHOP, user: "@Archie", customer: "@Archie", orderid: "#001", type: "RBX Plus", method: "RBX Plus",
  username: "ArchieRBLX", displayname: "Archie", game: "Adopt Me", item: "Neon Dragon", amount: "500", robux: "500 RBX",
  status: "Awaiting Confirmation", total: "₱250.00", staff: "@Staff", claimedby: "@Staff", ticket: "#order-archie-001", n: "001",
  header: "𝐑𝐎𝐁𝐔𝐗 𝐕𝐈𝐀 𝐏𝐋𝐔𝐒",
  fields: "**Roblox Username:** ArchieRBLX\n**Robux Amount:** 500 RBX",
  formfields: "✦ Username: ArchieRBLX\n✦ Display Name: Archie\n✦ Robux Amount: 500",
};
const SAMPLE_BY_KEY = {
  eligibleCheck: { ...SAMPLE, eligible: "1", total: "2", list: "✅ **[Community One](https://www.roblox.com)** — **ELIGIBLE**\n-# ╰ Member for 32 days\n\n❌ **[Community Two](https://www.roblox.com)** — **NOT ELIGIBLE**\n-# ╰ Not a member yet — tap the name to join" },
  payment: { ...SAMPLE, method: "GCash", accountname: "V. Discounted", accountnumber: "09123456789" },
  paymentSubmitted: { ...SAMPLE, submitted: "5 minutes ago" },
  closeDM: { ...SAMPLE, name: "Archie" },
  vouchCheck: { ...SAMPLE, list: "<@1> — **3** vouches • last 2 days ago", channel: "#vouches" },
  vouchCheckAll: { ...SAMPLE, list: "🥇 @Archie — **12**\n🥈 @Bea — **8**", total: "81", people: "40", channel: "#vouches" },
  vouchRequired: { ...SAMPLE, total: "₱350.00", count: "1" },
  orderRefunded: { ...SAMPLE, staff: "@Staff", reason: "Changed my mind", total: "₱350.00", tipnote: "Your tip of ₱50.00 was removed too." },
  tipPost: { ...SAMPLE, username: "Archie", amount: "50", tip: "₱50.00" },
  giveaway: { ...SAMPLE, description: "Join and win!", prize: "1,000 Robux", host: "@Owner", winners: "2", entries: "37", started: "2 hours ago", ends: "in 22 hours", winnerlist: "@Archie, @Bea", link: "https://discord.com" },
  giveawayEnded: { ...SAMPLE, prize: "1,000 Robux", host: "@Owner", winnerlist: "@Archie, @Bea", entries: "37", startedat: "Dec 9, 10:00 AM", endedat: "Dec 10, 10:00 AM" },
  giveawayWinners: { ...SAMPLE, prize: "1,000 Robux", host: "@Owner", winnerlist: "@Archie, @Bea", entries: "37", link: "https://discord.com" },
  giveawayReroll: { ...SAMPLE, prize: "1,000 Robux", winnerlist: "@Cara", replaced: "@Dan", link: "https://discord.com" },
  giveawayJoined: { ...SAMPLE, prize: "1,000 Robux" },
  giveawayLeft: { ...SAMPLE, prize: "1,000 Robux" },
  inviteStats: { ...SAMPLE, user: "@Archie", total: "12", joined: "9", left: "3", rank: "#2", joinedlist: "@Bea @Cara @Dan", leftlist: "**eli**, **fay**" },
  inviteBoard: { ...SAMPLE, list: "🥇 @Archie — **12** invites (9 here • 3 left)\\n🥈 @Bea — **8** invites (8 here • 0 left)" },
  inviteJoin: { ...SAMPLE, member: "@Newbie", inviter: "@Archie", total: "13" },
  inviteLeave: { ...SAMPLE, membername: "Newbie", inviter: "@Archie" },
  vouchPost: { ...SAMPLE, username: "Archie", roblox: "ArchieRBLX", item: "RBX Plus", paid: "₱250.00", feedback: "Fast and smooth transaction! Highly recommended." },
};
const ORDER_VARS = "{customer} {orderid} {type} {username} {displayname} {game} {item} {quantity} {amount} {robux} {status} {total} {staff} {fields}";
const VARS_HINT = {
  eligibleCheck: "{username} {displayname} {list} {eligible} {total}",
  orderDetails: ORDER_VARS, orderConfirmed: ORDER_VARS, orderForm: `{header} {formfields} ${ORDER_VARS}`,
  ticketCreated: "{ticket} {user}", reportCreated: "{ticket} {user}", orderWelcome: "{method} {user}",
  payment: "{method} {accountname} {accountnumber} {total} {orderid} {robux} {customer} {type}",
  paymentSubmitted: "{orderid} {customer} {total} {paidamount} {tip} {robux} {submitted} {type}",
  vouchPost: "{customer} {username} {name} {roblox} {type} {item} {purchased} {amount} {robux} {paid} {total} {feedback} {n} {shop}",
  closeDM: `${ORDER_VARS} {name} {ticket}`,
  orderRefunded: `${ORDER_VARS} {reason} {tipnote}`,
  vouchRequired: `${ORDER_VARS} {ticket} {count}`,
  vouchCheck: "{list} {channel} {count} {total}",
  vouchCheckAll: "{list} {total} {people} {channel}",
  tipPost: "{username} {customer} {amount} {tip} {total} {paid} {orderid} {type}",
  giveaway: "{prize} {description} {host} {hostname} {winners} {entries} {started} {startedat} {ends} {endsat} {id}",
  giveawayEnded: "{prize} {host} {winnerlist} {winners} {entries} {startedat} {endedat} {ends} {id}",
  giveawayWinners: "{winnerlist} {prize} {host} {winners} {entries} {link} {id}",
  giveawayReroll: "{winnerlist} {replaced} {prize} {host} {entries} {link} {id}",
  giveawayJoined: "{prize} {entries} {ends}",
  giveawayLeft: "{prize} {entries}",
  inviteStats: "{user} {total} {joined} {left} {rank} {joinedlist} {leftlist} {legacy}",
  inviteBoard: "{list}",
  inviteJoin: "{member} {membername} {inviter} {total}",
  inviteLeave: "{member} {membername} {inviter}",
};

const DEFAULT_BUTTONS = {
  fillform: { label: "Fill Out Order Form", emoji: "📝", style: "primary" },
  editdetails: { label: "Edit Details", emoji: "✏️", style: "secondary" },
  claim: { label: "Claim Order", emoji: "📋", style: "primary" },
  setprice: { label: "Set Price & Confirm", emoji: "💰", style: "primary" },
  claimed: { label: "Claimed", emoji: "✅", style: "secondary" },
  claimreport: { label: "Claim Report", emoji: "📋", style: "primary" },
  addentry: { label: "Add Another", emoji: "➕", style: "secondary" },
  removeentry: { label: "Remove Last", emoji: "➖", style: "secondary" },
  close: { label: "Close Ticket", emoji: "🔒", style: "danger" },
  reopen: { label: "Reopen", emoji: "🔓", style: "success" },
  delete: { label: "Delete Ticket", emoji: "🗑️", style: "danger" },
  pay: { label: "Proceed to Payment", emoji: "💳", style: "success" },
  copy: { label: "Copy Payment Details", emoji: "📋", style: "secondary" },
  proof: { label: "Submit Payment Proof", emoji: "📸", style: "primary" },
  verify: { label: "Verify Payment", emoji: "✅", style: "success" },
  reject: { label: "Reject Payment", emoji: "❌", style: "danger" },
  refund: { label: "Refund / Cancel", emoji: "↩️", style: "danger" },
  vouch: { label: "Leave a Vouch", emoji: "💙", style: "primary" },
  panel_orders: { label: "Orders", emoji: "🛒", style: "primary" },
  panel_reports: { label: "Reports", emoji: "📋", style: "secondary" },
  gw_join: { label: "Join", emoji: "🎉", style: "primary" },
  ordertype: { label: "RBX Plus", emoji: "💎", style: "primary" },
};
const BUTTON_KEYS = Object.keys(DEFAULT_BUTTONS);

module.exports = { DEFAULT_VOUCH_REACTIONS, DEFAULT_BUTTONS, BUTTON_KEYS, SHOP, DEFAULT_TEXTS, DEFAULT_ORDER_TYPES, TEXT_KEYS: Object.keys(DEFAULT_TEXTS), SAMPLE, SAMPLE_BY_KEY, VARS_HINT };
