"use strict";
const { SlashCommandBuilder } = require("discord.js");
const { calculate, fmt } = require("../mathcalc");
const { EPH, php, themed, deny } = require("../util");

const calc = {
  data: new SlashCommandBuilder()
    .setName("calc")
    .setDescription("🧮 Calculator — try 20 * 2, 20/2, 100 + 10%, 500 minus 50")
    .setDMPermission(false)
    .addStringOption((o) => o.setName("expression").setDescription("e.g. 20 * 2  •  20 / 2  •  15 + 5  •  (10 + 5) * 3").setRequired(true))
    .addBooleanOption((o) => o.setName("private").setDescription("Only show the answer to me")),
  async execute(i) {
    let r;
    try {
      r = calculate(i.options.getString("expression"));
    } catch (e) {
      return deny(i, e.message);
    }
    const e = themed({ accent: true, thumb: false })
      .setTitle("🧮・ Calculator")
      .setDescription(`\`${r.pretty}\`\n\n**= ${fmt(r.value)}**${Math.abs(r.value) < 1e12 ? `\n-# ${php(r.value)}` : ""}`);
    return i.reply({ embeds: [e], ...(i.options.getBoolean("private") ? { flags: EPH } : {}) });
  },
};
module.exports = [calc];
