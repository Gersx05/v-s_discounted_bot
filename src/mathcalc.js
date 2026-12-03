"use strict";
// Safe calculator (no eval). Supports + - * / ^ ( ) % and words: plus/add, minus/sub, times/x, divided by, of, power.
function normalize(input) {
  return String(input)
    .toLowerCase()
    .replace(/[,₱]/g, "")
    .replace(/\bphp\b/g, "")
    .replace(/divided by|divide by|divide|\bover\b/g, "/")
    .replace(/multiplied by|multiply|times/g, "*")
    .replace(/subtract|minus|\bsub\b/g, "-")
    .replace(/\bplus\b|\badd\b/g, "+")
    .replace(/\bof\b/g, "*")
    .replace(/to the power of|\bpower\b/g, "^")
    .replace(/[×✕]/g, "*")
    .replace(/÷/g, "/")
    .replace(/(\d|\))\s*x\s*(?=[\d(.])/g, "$1*");
}

function tokenize(s) {
  const t = [];
  const re = /\s*(\d+\.?\d*|\.\d+|[()+\-*/^%])/y;
  let m;
  let pos = 0;
  while (pos < s.length && (m = re.exec(s))) {
    t.push(m[1]);
    pos = re.lastIndex;
  }
  if (s.slice(pos).trim()) throw new Error(`I couldn’t understand “${s.slice(pos).trim().slice(0, 20)}”`);
  return t;
}

function evaluate(tokens) {
  let p = 0;
  const peek = () => tokens[p];
  const next = () => tokens[p++];
  function expr() {
    let l = term();
    while (peek() === "+" || peek() === "-") {
      const op = next();
      const r = term();
      const rv = r.pct ? l.v * r.v : r.v; // 100 + 10%  →  110
      l = { v: op === "+" ? l.v + rv : l.v - rv };
    }
    return l;
  }
  function term() {
    let l = power();
    while (peek() === "*" || peek() === "/") {
      const op = next();
      const r = power();
      if (op === "/") {
        if (r.v === 0) throw new Error("You can’t divide by zero");
        l = { v: l.v / r.v };
      } else l = { v: l.v * r.v };
    }
    return l;
  }
  function power() {
    const b = unary();
    if (peek() === "^") {
      next();
      return { v: Math.pow(b.v, power().v) };
    }
    return b;
  }
  function unary() {
    if (peek() === "-") { next(); const u = unary(); return { v: -u.v, pct: u.pct }; }
    if (peek() === "+") { next(); return unary(); }
    const pr = primary();
    if (peek() === "%") { next(); return { v: pr.v / 100, pct: true }; }
    return pr;
  }
  function primary() {
    const t = next();
    if (t === undefined) throw new Error("The expression ended too early");
    if (t === "(") {
      const e = expr();
      if (next() !== ")") throw new Error("Missing a closing )");
      return e;
    }
    if (/^[\d.]/.test(t)) return { v: parseFloat(t) };
    throw new Error(`Unexpected “${t}”`);
  }
  const r = expr();
  if (p < tokens.length) throw new Error(`Unexpected “${tokens[p]}”`);
  return r.v;
}

function calculate(input) {
  if (String(input).length > 200) throw new Error("That expression is too long");
  const tokens = tokenize(normalize(input));
  if (!tokens.length) throw new Error("Type something like `20 * 2`");
  const value = evaluate(tokens);
  if (!Number.isFinite(value) || Math.abs(value) > 1e15) throw new Error("That result is too large");
  const pretty = tokens.join(" ").replace(/\*/g, "×").replace(/\//g, "÷").replace(/ %/g, "%").replace(/\( /g, "(").replace(/ \)/g, ")");
  return { value, pretty };
}
const fmt = (n) => Number(n.toFixed(6)).toLocaleString("en-US", { maximumFractionDigits: 6 });

module.exports = { calculate, fmt };
