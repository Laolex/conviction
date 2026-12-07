import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "./config";
import type { Db } from "./db";
import { tx } from "./db";
import { ApiError, bad, forbidden } from "./errors";

export const COOKIE = "__Host-cv_session";
const NONCE_TTL_MS = 5 * 60_000;
const MAX_SESSIONS = 5;

export interface Session { id: string; userId: string; wallet: string; expiresAt: Date }

const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest();

export function csrfToken(sessionId: string): string {
  return createHmac("sha256", config.csrfSecret()).update(sessionId).digest("base64url");
}

function decodeAddress(a: string): Uint8Array {
  let b: Uint8Array;
  try { b = bs58.decode(a); } catch { throw bad("address is not base58"); }
  if (b.length !== 32) throw bad("address must decode to 32 bytes");
  return b;
}

/** API 2: the exact text the wallet signs. LF endings, no trailing newline. */
export function renderMessage(domain: string, origin: string, address: string, nonce: string, issuedAt: Date): string {
  const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  return [
    `${domain} wants you to sign in with your Solana account:`,
    address,
    "",
    "Sign in to Conviction (Devnet). This signature does not authorize any transaction or transfer.",
    "",
    `URI: ${origin}`,
    "Version: 1",
    // Wallet-standard chain identifier. Phantom rejects other forms (A45, found in real use on 2026-12-07).
    "Chain ID: solana:devnet",
    `Nonce: ${nonce}`,
    `Issued At: ${iso(issuedAt)}`,
    `Expiration Time: ${iso(new Date(issuedAt.getTime() + NONCE_TTL_MS))}`,
  ].join("\n");
}

export async function issueNonce(db: Db, address: string) {
  decodeAddress(address);
  const origin = config.webOrigin;
  const domain = new URL(origin).host;
  const nonce = randomBytes(16).toString("base64url");
  const issuedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  const message = renderMessage(domain, origin, address, nonce, issuedAt);
  await db.query(
    "INSERT INTO auth_nonces(nonce, address, domain, message_text, issued_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6)",
    [nonce, address, domain, message, issuedAt, new Date(issuedAt.getTime() + NONCE_TTL_MS)],
  );
  return { nonce, message, expires_at: new Date(issuedAt.getTime() + NONCE_TTL_MS).toISOString() };
}

const NONCE_INVALID = () => new ApiError(401, "nonce_invalid", "Sign-in request is not valid. Request a new one.");

export async function verifySignIn(db: Db, address: string, nonce: string, signatureB64: string, presentedToken?: string) {
  const pub = decodeAddress(address);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signatureB64)) throw bad("signature must be standard base64");
  const sig = Buffer.from(signatureB64, "base64");
  if (sig.length !== 64) throw bad("signature must decode to 64 bytes");
  return tx(db, null, async (c) => {
    const r = await c.query("SELECT * FROM auth_nonces WHERE nonce = $1 FOR UPDATE", [nonce]);
    const n = r.rows[0];
    if (!n || n.address !== address || n.consumed_at || new Date(n.expires_at) <= new Date() || n.failed_attempts >= 5) throw NONCE_INVALID();
    const ok = nacl.sign.detached.verify(new TextEncoder().encode(n.message_text), sig, pub);
    if (!ok) {
      await c.query("UPDATE auth_nonces SET failed_attempts = failed_attempts + 1 WHERE nonce = $1", [nonce]);
      await c.query("INSERT INTO security_events(kind, wallet_address, detail) VALUES ('auth_failed', $1, '{}')", [address]);
      // commit the failure count, then report
      return { failed: true as const };
    }
    const u = await c.query("UPDATE auth_nonces SET consumed_at = now() WHERE nonce = $1 AND consumed_at IS NULL", [nonce]);
    if (u.rowCount !== 1) throw NONCE_INVALID();
    let w = (await c.query("SELECT user_id FROM wallets WHERE address = $1", [address])).rows[0];
    if (!w) {
      const user = (await c.query("INSERT INTO users DEFAULT VALUES RETURNING id")).rows[0];
      await c.query("INSERT INTO wallets(address, user_id) VALUES ($1,$2)", [address, user.id]);
      w = { user_id: user.id };
    }
    let replaced: string | null = null;
    if (presentedToken) {
      const old = await c.query("UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING id", [sha256(presentedToken)]);
      replaced = old.rows[0]?.id ?? null;
    }
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + config.sessionHours * 3600_000);
    const s = (await c.query(
      "INSERT INTO sessions(token_hash, user_id, wallet_address, expires_at, replaced_session_id) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [sha256(token), w.user_id, address, expiresAt, replaced],
    )).rows[0];
    await c.query(
      `UPDATE sessions SET revoked_at = now() WHERE id IN (
         SELECT id FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC OFFSET $2)`,
      [w.user_id, MAX_SESSIONS],
    );
    const user = (await c.query("SELECT id, display_name FROM users WHERE id = $1", [w.user_id])).rows[0];
    return { failed: false as const, token, sessionId: s.id as string, expiresAt, user, wallet: address };
  }).then((res) => {
    if (res.failed) throw new ApiError(401, "invalid_signature", "Signature did not verify.");
    return res;
  });
}

export async function loadSession(db: Db, token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  const r = await db.query(
    `UPDATE sessions SET last_seen_at = now()
       WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() AND last_seen_at > now() - ($2 || ' minutes')::interval
     RETURNING id, user_id, wallet_address, expires_at`,
    [sha256(token), String(config.sessionIdleMinutes)],
  );
  const s = r.rows[0];
  return s ? { id: s.id, userId: s.user_id, wallet: s.wallet_address, expiresAt: s.expires_at } : null;
}

export async function revokeSession(db: Db, token: string): Promise<void> {
  await db.query("UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [sha256(token)]);
}

export function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date) {
  reply.setCookie(COOKIE, token, { httpOnly: true, secure: true, sameSite: "lax", path: "/", expires: expiresAt });
}

/** API 1.1: strict Origin on every state-changing request; session-bound CSRF token on authenticated ones. */
export function checkOrigin(req: FastifyRequest): void {
  const origin = req.headers.origin;
  if (!origin || origin === "null" || origin !== config.webOrigin) throw forbidden("csrf", "Request origin is not allowed.");
}

export function checkCsrf(req: FastifyRequest, session: Session): void {
  const got = String(req.headers["x-conviction-csrf"] ?? "");
  const want = csrfToken(session.id);
  const a = Buffer.from(got), b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw forbidden("csrf", "Missing or invalid CSRF token.");
}
