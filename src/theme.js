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
    title: "♡・ ORDER DETAILS",
    description: "Please wait for a staff member to process your order. Avoid unnecessary or repeated pings.",
  },
  orderConfirmed: {
    title: "୨ৎ・ ORDER CONFIRMED",
    description: "Your order has been reviewed and confirmed! Please proceed with your payment to continue.",
  },
  payment: {
    title: "𓂃・ PAYMENT DETAILS",
    description: "Please send the exact amount to the payment account below.",
  },
  paymentSubmitted: {
    title: "♡・ PAYMENT SUBMITTED",
    description: "Your payment proof has been submitted successfully. Please wait for staff verification.",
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
    description: "*Thank you for trusting {shop}! ♡*",
  },
};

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

module.exports = { SHOP, DEFAULT_TEXTS, DEFAULT_ORDER_TYPES, TEXT_KEYS: Object.keys(DEFAULT_TEXTS) };
