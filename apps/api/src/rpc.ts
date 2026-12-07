import { GENESIS_HASH } from "@conviction/pmamm";
import { config, redact, type RpcProvider } from "./config";

export class RpcError extends Error {
  constructor(public provider: string, message: string, public code?: number) { super(message); }
}

interface Bucket { tokens: number; last: number }
const RATE_PER_SEC = 5;
const buckets = new Map<string, Bucket>();
async function take(label: string): Promise<void> {
  for (;;) {
    const now = Date.now();
    const b = buckets.get(label) ?? { tokens: RATE_PER_SEC, last: now };
    b.tokens = Math.min(RATE_PER_SEC, b.tokens + ((now - b.last) / 1000) * RATE_PER_SEC);
    b.last = now;
    buckets.set(label, b);
    if (b.tokens >= 1) { b.tokens -= 1; return; }
    await new Promise((r) => setTimeout(r, 100));
  }
}

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export async function call<T = any>(p: RpcProvider, method: string, params: unknown[] = [], timeoutMs = 10_000): Promise<T> {
  let attempt = 0;
  for (;;) {
    await take(p.label);
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(p.url, {
        method: "POST",
        headers: { "content-type": "application/json", ...p.headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: ctl.signal,
      });
      const text = await res.text();
      if (text.length > MAX_RESPONSE_BYTES) throw new RpcError(p.label, "response too large");
      if (res.status === 429 && attempt < 3) { attempt++; await new Promise((r) => setTimeout(r, 300 * 2 ** attempt + Math.random() * 200)); continue; }
      let j: any;
      try { j = JSON.parse(text); } catch { throw new RpcError(p.label, `HTTP ${res.status} non-JSON response`); }
      if (j.error) throw new RpcError(p.label, redact(String(j.error.message ?? "rpc error")), j.error.code);
      if (!res.ok) throw new RpcError(p.label, `HTTP ${res.status}`);
      return j.result as T;
    } catch (e) {
      if (e instanceof RpcError) throw e;
      if (attempt < 2) { attempt++; await new Promise((r) => setTimeout(r, 300 * 2 ** attempt)); continue; }
      throw new RpcError(p.label, redact((e as Error).name === "AbortError" ? "timeout" : (e as Error).message));
    } finally {
      clearTimeout(t);
    }
  }
}

export interface ProviderStatus { label: string; operator: string; ok: boolean; genesisOk: boolean; error?: string }

/** Providers that answered with the Devnet genesis hash at startup. Anything else is excluded (ARCH 7.1). */
export const healthy: RpcProvider[] = [];
export const providerStatus: ProviderStatus[] = [];

export async function checkProviders(): Promise<ProviderStatus[]> {
  healthy.length = 0;
  providerStatus.length = 0;
  for (const p of config.providers) {
    try {
      const g = await call<string>(p, "getGenesisHash");
      const ok = g === GENESIS_HASH;
      providerStatus.push({ label: p.label, operator: p.operator, ok, genesisOk: ok, ...(ok ? {} : { error: "genesis hash is not Devnet" }) });
      if (ok) healthy.push(p);
    } catch (e) {
      providerStatus.push({ label: p.label, operator: p.operator, ok: false, genesisOk: false, error: (e as Error).message });
    }
  }
  return providerStatus;
}

/** Primary = first healthy provider; secondary = next healthy provider of a different operator. */
export function primary(): RpcProvider {
  const p = healthy[0];
  if (!p) throw new RpcError("none", "no Devnet RPC provider is available");
  return p;
}
export function secondary(): RpcProvider | undefined {
  const a = healthy[0];
  return healthy.find((p) => p !== a && p.operator !== a?.operator);
}

export interface AccountRead { slot: number; data: Buffer | null; owner: string | null; provider: string; operator: string }

export async function getAccount(p: RpcProvider, pubkey: string, commitment: "confirmed" | "finalized" = "confirmed"): Promise<AccountRead> {
  const r = await call<any>(p, "getAccountInfo", [pubkey, { encoding: "base64", commitment }]);
  const v = r?.value;
  return { slot: r.context.slot, data: v ? Buffer.from(v.data[0], "base64") : null, owner: v?.owner ?? null, provider: p.label, operator: p.operator };
}
