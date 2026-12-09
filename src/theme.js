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
      "♐︎・𝗢𝗥𝗗𝗘𝗥 𝗗𝗘𝗧𝗔𝗜𝗟𝗦\n⠀⠀⠀⠀✦ ─────── ✦\n𖤐 𝐂𝐮𝐬𝐭𝐨𝐦𝐞𝐫: {customer}\n𖤐 𝐎𝐫𝐝𝐞𝐫 𝐈𝐃: {orderid}\n𖤐 𝐎𝐫𝐝𝐞𝐫 𝐓𝐲𝐩𝐞: {type}\n╭・𝐎𝐫𝐝𝐞𝐫 𝐈𝐧𝐟𝐨𝐫𝐦𝐚𝐭𝐢𝐨𝐧\n│ ✦ Username: {username}\n│ ✦ Display Name: {displayname}\n│ ✦ Game Name: {game}\n│ ✦ Item Name: {item}\n│ ✦ Robux Amount: {amount} RBX\n╰────────────────\n⏳ 𝐒𝐭𝐚𝐭𝐮𝐬: {status}\n𓂃 Your order is now in queue, Archie!\n-# Kindly ping us once and patiently wait for confirmation.",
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
      "Your payment proof has been submitted successfully. Please wait for staff verification.\n\n**Order Reference:** {orderid}\n**Customer:** {customer}\n**Amount Paid:** {total}\n**Submitted:** {submitted}",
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
  payment: { ...SAMPLE, method: "GCash", accountname: "V. Discounted", accountnumber: "09123456789" },
  paymentSubmitted: { ...SAMPLE, submitted: "5 minutes ago" },
  closeDM: { ...SAMPLE, name: "Archie" },
  vouchPost: { ...SAMPLE, username: "Archie", roblox: "ArchieRBLX", item: "RBX Plus", paid: "₱250.00", feedback: "Fast and smooth transaction! Highly recommended." },
};
const ORDER_VARS = "{customer} {orderid} {type} {username} {displayname} {game} {item} {amount} {robux} {status} {total} {staff} {fields}";
const VARS_HINT = {
  orderDetails: ORDER_VARS, orderConfirmed: ORDER_VARS, orderForm: `{header} {formfields} ${ORDER_VARS}`,
  ticketCreated: "{ticket} {user}", reportCreated: "{ticket} {user}", orderWelcome: "{method} {user}",
  payment: "{method} {accountname} {accountnumber} {total} {orderid} {robux} {customer} {type}",
  paymentSubmitted: "{orderid} {customer} {total} {robux} {submitted} {type}",
  vouchPost: "{customer} {username} {roblox} {type} {amount} {robux} {paid} {total} {feedback} {n} {shop}",
  closeDM: `${ORDER_VARS} {name} {ticket}`,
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
  vouch: { label: "Leave a Vouch", emoji: "💙", style: "primary" },
  panel_orders: { label: "Orders", emoji: "🛒", style: "primary" },
  panel_reports: { label: "Reports", emoji: "📋", style: "secondary" },
  ordertype: { label: "RBX Plus", emoji: "💎", style: "primary" },
};
const BUTTON_KEYS = Object.keys(DEFAULT_BUTTONS);

module.exports = { DEFAULT_VOUCH_REACTIONS, DEFAULT_BUTTONS, BUTTON_KEYS, SHOP, DEFAULT_TEXTS, DEFAULT_ORDER_TYPES, TEXT_KEYS: Object.keys(DEFAULT_TEXTS), SAMPLE, SAMPLE_BY_KEY, VARS_HINT };
