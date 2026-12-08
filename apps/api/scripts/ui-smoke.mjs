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
const sa = (await call(A, "POST", `/v1/rooms/${room.id}/scenarios`, { client_request_id: randomUUID(), name: "Poll shift to 25%", parent: { kind: "snapshot", id: snap.id }, assumptions: [{ type: "hypothetical_price", price: "0.25" }, { type: "trade", direction: "usdcToYes", amount_in_raw: "100000" }] })).json;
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
await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await cdp("Network.setCookie", { name: "__Host-cv_session", value: A.token, url: WEB, path: "/", secure: true, httpOnly: true, sameSite: "Lax" });

const pages = [
  ["discover", "/"], ["rooms", "/rooms"], ["room-dissent", `/rooms/${room.id}`], ["room-evidence", `/rooms/${room.id}/evidence`],
  ["room-lab", `/rooms/${room.id}/scenarios`], ["room-timeline", `/rooms/${room.id}/timeline`], ["room-verify", `/rooms/${room.id}/verify`], ["room-execute", `/rooms/${room.id}/execute`],
];
const results = [];
for (const [name, path] of pages) {
  const before = errors.length;
  await cdp("Page.navigate", { url: WEB + path });
  await new Promise((r) => setTimeout(r, Number(process.env.WAIT ?? 3500)));
  if (name === "room-lab") {
    await cdp("Runtime.evaluate", { expression: `[...document.querySelectorAll(".rev input[type=checkbox]")].slice(0,2).forEach(c=>c.click())` });
    await new Promise((r) => setTimeout(r, 500));
    await cdp("Runtime.evaluate", { expression: `[...document.querySelectorAll("button")].find(b=>/Compare/.test(b.textContent))?.click()` });
    await new Promise((r) => setTimeout(r, 2500));
  }
  if (name === "room-verify") {
    await cdp("Runtime.evaluate", { expression: `[...document.querySelectorAll("button")].filter(b=>/Check|Recompute/.test(b.textContent)).forEach(b=>b.click())` });
    await new Promise((r) => setTimeout(r, 4000));
  }
  const text = (await cdp("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true })).result.result.value ?? "";
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(`${OUT}${name}.png`, Buffer.from(shot.result.data, "base64"));
  results.push({ name, path, chars: text.length, newErrors: errors.slice(before), has: {
    signedIn: text.includes("Signed in as"), yesCol: text.includes("YES theses"), observed: text.includes("OBSERVED"), hypothetical: text.includes("HYPOTHETICAL"),
    simulated: text.includes("SIMULATED"), arrows: text.includes("From starting price to price after the trade"), impact: text.includes("How far one trade moves the price"), decay: text.includes("Liquidity drains toward expiry"), tree: text.includes("Scenario family tree"), disagree: text.includes("Where the room disagrees"), strip: text.includes("Observed price at each snapshot"), activity: text.includes("Room activity"), consistent: text.includes("consistent"), notEnabled: text.includes("not enabled"),
  } });
}
writeFileSync(`${OUT}results.json`, JSON.stringify({ room: room.id, results, errors }, null, 1));
for (const r of results) console.log(r.name.padEnd(14), "chars", String(r.chars).padStart(5), "errors", r.newErrors.length, JSON.stringify(r.has));
if (errors.length) console.log("JS errors:\n" + errors.slice(0, 10).join("\n"));
ws.close(); chrome.kill();
process.exit(errors.length ? 1 : 0);
