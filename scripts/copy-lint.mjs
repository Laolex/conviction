// Banned-phrase lint for product text (TERM section 7). Scans app source and API schemas; not the design documents.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
const roots = ["apps", "packages"].filter(existsSync);
const banned = [/on[- ]chain[- ]verified/i, /\bchain_verified\b/, /\btrustless\b/i, /verified outcome/i, /correct outcome/i, /trusted market/i, /safe market/i, /\bguaranteed\b/i, /independent (rpc|provider)s?/i, /\bauthentic\b/i];
const skip = new Set(["node_modules", "dist", ".next", "coverage", "fixtures", "vendor"]);
const files = [];
const walk = (d) => { for (const n of readdirSync(d)) { if (skip.has(n)) continue; const p = join(d, n); statSync(p).isDirectory() ? walk(p) : /\.(tsx?|jsx?|json|md|css|html)$/.test(n) && !/\.test\./.test(n) && files.push(p); } };
roots.forEach(walk);
let hits = 0;
for (const f of files) readFileSync(f, "utf8").split("\n").forEach((line, i) => {
  if (/copy-lint:\s*allow/.test(line)) return;
  for (const b of banned) if (b.test(line)) { hits++; console.log(`${f}:${i + 1}: ${b} :: ${line.trim().slice(0, 120)}`); }
});
console.log(`copy-lint: ${files.length} files, ${hits} banned phrase(s)`);
process.exit(hits ? 1 : 0);
