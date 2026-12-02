"use strict";
const all = [
  ...require("./admin"),
  ...require("./announce"),
  ...require("./embedCmds"),
  ...require("./ticketCmds"),
];
module.exports = new Map(all.map((c) => [c.data.name, c]));
