"use strict";
const all = [
  ...require("./admin"),
  ...require("./announce"),
  ...require("./embedCmds"),
  ...require("./ticketCmds"),
  ...require("./calc"),
  ...require("./community"),
];
module.exports = new Map(all.map((c) => [c.data.name, c]));
