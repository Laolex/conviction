// UI smoke test: seeds a two-participant room through the real API (ephemeral test keys sign the sign-in text only),
// then drives headless Chrome over CDP with participant A's session, visits each surface, records JS errors and screenshots.
// No wallet, no funds, no transaction.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";

const WEB = process.env.WEB ?? "http://localhost:5173";
const OUT = process.env.OUT ?? new URL("../../../docs/g3/screens/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

async function call(user, method, path, body) {
  const headers = { origin: WEB, "content-type": "application/json" };
  if (user) { headers.cookie = user.cookie; headers["x-conviction-csrf"] = user.csrf; }
  const r = await fetch(WEB + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 200)}`);
  return { json: t ? JSON.parse(t) : null, headers: r.headers };
}
async function signIn(name) {
  const kp = nacl.sign.keyPair(); const address = bs58.encode(kp.publicKey);
  const { json: n } = await call(null, "POST", "/v1/auth/nonce", { address });
  const signature = Buffer.from(nacl.sign.detached(new TextEncoder().encode(n.message), kp.secretKey)).toString("base64");
  const { json, headers } = await call(null, "POST", "/v1/auth/verify", { address, nonce: n.nonce, signature });
  const raw = headers.get("set-cookie"); const token = raw.split(";")[0].split("=").slice(1).join("=");
  const u = { address, cookie: `__Host-cv_session=${token}`, token, csrf: json.csrf_token };
  await call(u, "PATCH", "/v1/me", { display_name: name });
  await call(u, "POST", "/v1/me/notices/retention_and_visibility/ack", { version: "1" });
  return u;
}

const A = await signIn("laole (test key)"), B = await signIn("ema (test key)");
const markets = (await call(A, "GET", "/v1/markets")).json.items;
const m = markets.find((x) => x.question.includes("Ocasio")) ?? markets[0];
const room = (await call(A, "POST", "/v1/rooms", { client_request_id: randomUUID(), market_pda: m.pda, title: "Is AOC really at 17%?" })).json;
const inv = (await call(A, "POST", `/v1/rooms/${room.id}/invites`, { client_request_id: randomUUID(), max_uses: 1 })).json;
await call(B, "POST", "/v1/invites/accept", { token: inv.url.split("#")[1] });
const snap = (await call(A, "POST", `/v1/rooms/${room.id}/snapshots`, { client_request_id: randomUUID(), label: "S1 shared" })).json;
const ta = (await call(A, "POST", `/v1/rooms/${room.id}/theses`, { client_request_id: randomUUID(), side: "YES", title: "Underpriced at 17%", body: "Highest name recognition among younger primary voters; early-state field is splitting the establishment vote.", confidence_bps: 6000, snapshot_id: snap.id, assumptions: [{ text: "Primary calendar stays as currently scheduled" }, { text: "No major candidate consolidation before Iowa" }] })).json;
await call(B, "POST", `/v1/rooms/${room.id}/theses`, { client_request_id: randomUUID(), side: "NO", title: "Overpriced: governors win nominations", body: "Recent nominees came with broad coalitions; the pool here is thin (about 0.5 mUSDC), so the price moves on tiny trades.", confidence_bps: 7000, snapshot_id: snap.id, assumptions: [{ text: "Pool depth is too thin to treat the price as a forecast" }] });
const ev = (await call(B, "POST", `/v1/rooms/${room.id}/evidence`, { client_request_id: randomUUID(), kind: "sourced", title: "Example poll write-up", summary: "Placeholder source used for the UI smoke test.", source_url: "https://example.org/poll", author_stated_retrieved_at: new Date().toISOString(), quoted_content: "Example text quoted by the author for testing." })).json;
await call(A, "POST", `/v1/rooms/${room.id}/evidence`, { client_request_id: randomUUID(), kind: "observed", title: "Price at the shared snapshot", summary: "YES probability from S1.", snapshot_id: snap.id, observed_field: "probability_yes" });
await call(B, "POST", `/v1/rooms/${room.id}/challenges`, { client_request_id: randomUUID(), kind: "challenge_assumption", target_kind: "assumption", target_id: ta.assumption_ids[0], body: "Several states are already discussing calendar changes." });
await call(A, "POST", `/v1/rooms/${room.id}/challenges`, { client_request_id: randomUUID(), kind: "dispute_evidence", target_kind: "evidence", target_id: ev.evidence_id, body: "Single poll, unknown method." });
await call(A, "POST", `/v1/rooms/${room.id}/stated-updates`, { client_request_id: randomUUID(), thesis_id: ta.thesis_id, items: [{ evidence_id: ev.evidence_id, lr: "2", rationale: "Smoke-test ratio: this placeholder poll is twice as likely if YES." }] });
const sa = (await call(A, "POST", `/v1/rooms/${room.id}/scenarios`, { client_request_id: randomUUID(), name: "Poll shift to 25%", parent: { kind: "snapshot", id: snap.id }, assumptions: [{ type: "hypothetical_price", price: "0.25" }, { type: "trade", direction: "usdcToYes", amount_in_raw: "100000" }],
  grounding: { thesis_id: ta.thesis_id, items: [{ engine_assumption_index: 0, thesis_assumption_id: ta.assumption_ids[0], evidence_ids: [ev.evidence_id], rationale: "Smoke-test reason: 25% is where this placeholder poll would put the price." }] } })).json;
await call(B, "POST", `/v1/rooms/${room.id}/scenarios`, { client_request_id: randomUUID(), name: "Same trade at observed price", parent: { kind: "snapshot", id: snap.id }, assumptions: [{ type: "trade", direction: "usdcToYes", amount_in_raw: "100000" }] });
console.log("seeded room", room.id, "scenario", sa.scenario.id);

// --------------------------------------------------------------- headless Chrome over CDP
const port = 9333;
const chrome = spawn("google-chrome", ["--headless=new", `--remote-debugging-port=${port}`, "--no-first-run", "--no-default-browser-check", `--user-data-dir=/tmp/conviction-chrome-${Date.now()}`, "--window-size=1440,1000", "about:blank"], { stdio: "ignore" });
let target;
for (let i = 0; i < 50 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} if (!target) await new Promise((r) => setTimeout(r, 200)); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0; const pending = new Map(); const errors = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
});
const cdp = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
await cdp("Runtime.enable"); await cdp("Page.enable"); await cdp("Network.enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: Number(process.env.VH ?? 1000), deviceScaleFactor: 1, mobile: false });
await cdp("Network.setCookie", { name: "__Host-cv_session", value: A.token, url: WEB, path: "/", secure: true, httpOnly: true, sameSite: "Lax" });

const R = `/rooms/${room.id}`;
const pages = [
  ["discover", "/"], ["rooms", "/rooms"], ["room-overview", R], ["room-theses", `${R}/theses`], ["room-evidence", `${R}/evidence`],
  ["room-lab", `${R}/scenarios`], ["room-snapshot", `${R}/snapshot`], ["room-activity", `${R}/activity`], ["room-verify", `${R}/verify`],
  ["room-execute", `${R}/execute`], ["portfolio", "/portfolio"], ["classic-ui", `${R}?ui=classic`], ["back-to-new", "/?ui=new"],
];
// Text each surface must show (real data + provenance labels).
const expect = {
  "discover": ["Markets worth investigating", "CACHE", "Curated creators"],
  "rooms": ["Is AOC really at 17%?"],
  "room-overview": ["Room summary", "Market trust", "Room theses", "Where the room disagrees", "Evidence in this room", "Room activity", "Latest snapshot", "Research progress", "OBSERVED", "CLAIM"],
  "room-theses": ["YES theses", "NO theses", "Underpriced at 17%", "ASSUMPTIONS", "challenges this assumption", "Stated likelihood updates", "NOT A MARKET PROBABILITY", "Result of these stated numbers", "Outcome scorecard", "The market is not resolved"],
  "room-evidence": ["Add evidence", "SOURCED", "Conviction did not verify this content"],
  "room-lab": ["Scenario forks", "SCENARIO CONFIGURATION", "How far one trade moves the price", "Liquidity drains toward expiry", "Simulation results", "Scenario family tree", "From starting price to price after the trade", "HYPOTHETICAL", "SIMULATED", "Why these inputs?", "GROUNDING HASH", "cites disputed evidence", "UNGROUNDED", "Grounded on", "How much does this result depend on the starting price?", "AUTHOR'S VALUE", "Across 20.0% to 30.0%"],
  "room-snapshot": ["Snapshot metadata", "Captured market fields", "Integrity assessment", "Hash recompute: consistent", "Source provenance"],
  "room-activity": ["Every contribution, in order", "RECORDED"],
  "room-verify": ["consistent over", "Identity consistency", "Intent matched"],
  "room-execute": ["not enabled in this build"],
  "portfolio": ["Conviction holds no funds and no keys"],
  "classic-ui": ["YES theses", "Where the room disagrees"],
  "back-to-new": ["Markets worth investigating"],
};
const results = [];
for (const [name, path] of pages) {
  const before = errors.length;
  await cdp("Page.navigate", { url: WEB + path });
  await new Promise((r) => setTimeout(r, Number(process.env.WAIT ?? 3500) + (results.length === 0 ? 8000 : 0))); // first load also compiles/caches the bundle
  if (name === "room-lab") {
    await cdp("Runtime.evaluate", { expression: `[...document.querySelectorAll(".chip-wrap input.rev-pick")].slice(0,2).forEach(c=>c.click())` });
    await new Promise((r) => setTimeout(r, 500));
    await cdp("Runtime.evaluate", { expression: `[...document.querySelectorAll("button")].find(b=>/^Compare [0-9]/.test(b.textContent.trim()))?.click()` });
    await new Promise((r) => setTimeout(r, 3000));
    await cdp("Runtime.evaluate", { expression: `[...document.querySelectorAll(".fork-item")].find(b=>b.textContent.includes("Poll shift"))?.click()` }); // grounded scenario's card
    await new Promise((r) => setTimeout(r, 800));
    const setVal = (ph, v) => `(()=>{const el=[...document.querySelectorAll("input")].find(i=>i.placeholder==="${ph}"); if(!el) return; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"${v}"); el.dispatchEvent(new Event("input",{bubbles:true}));})()`;
    await cdp("Runtime.evaluate", { expression: setVal("e.g. 60", "20") });
    await cdp("Runtime.evaluate", { expression: setVal("e.g. 80", "30") });
    await new Promise((r) => setTimeout(r, 400));
    await cdp("Runtime.evaluate", { expression: `[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Run sweep")?.click()` }); // sensitivity sweep on the grounded price
    await new Promise((r) => setTimeout(r, 3000));
  }
  if (name === "room-verify") {
    await cdp("Runtime.evaluate", { expression: `[...document.querySelectorAll("button")].find(b=>/Run all checks/.test(b.textContent))?.click()` });
    await new Promise((r) => setTimeout(r, 6000));
  }
  if (process.env.DEBUG_EVAL && name === (process.env.DEBUG_PAGE ?? "room-lab")) console.log("debug", JSON.stringify((await cdp("Runtime.evaluate", { expression: process.env.DEBUG_EVAL, returnByValue: true })).result.result.value));
  const text = (await cdp("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true })).result.result.value ?? "";
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(`${OUT}${name}.png`, Buffer.from(shot.result.data, "base64"));
  const missing = (expect[name] ?? []).filter((t) => !text.includes(t));
  results.push({ name, path, chars: text.length, newErrors: errors.slice(before), missing });
}
writeFileSync(`${OUT}results.json`, JSON.stringify({ room: room.id, results, errors }, null, 1));
for (const r of results) console.log(r.name.padEnd(14), "chars", String(r.chars).padStart(5), "errors", r.newErrors.length, r.missing.length ? `MISSING ${JSON.stringify(r.missing)}` : "ok");
const failed = results.filter((r) => r.missing.length);
if (errors.length) console.log("JS errors:\n" + errors.slice(0, 10).join("\n"));
ws.close(); chrome.kill();
process.exit(errors.length || failed.length ? 1 : 0);
