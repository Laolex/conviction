import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function loadDotEnv(): Record<string, string> {
  const p = join(REPO_ROOT, ".env");
  const out: Record<string, string> = {};
  if (!existsSync(p)) return out;
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || line.trimStart().startsWith("#")) continue;
    out[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
  return out;
}

const fileEnv = loadDotEnv();
const get = (k: string, d?: string): string | undefined => process.env[k] ?? fileEnv[k] ?? d;
const need = (k: string): string => {
  const v = get(k);
  if (!v) throw new Error(`missing configuration: ${k} (set it in .env)`);
  return v;
};

export interface RpcProvider { label: string; operator: string; url: string; headers: Record<string, string> }

function providers(): RpcProvider[] {
  const list: RpcProvider[] = [];
  const helius = get("primary_rpc") ?? get("RPC_PRIMARY_KEY");
  if (helius) list.push({ label: "primary", operator: "Helius", url: `https://devnet.helius-rpc.com/?api-key=${helius}`, headers: {} });
  const orbit = get("secondary_rpc") ?? get("RPC_SECONDARY_KEY");
  if (orbit) list.push({ label: "secondary", operator: "OrbitFlare", url: "https://devnet.rpc.orbitflare.com", headers: { "x-api-key": orbit } });
  // Public Solana Devnet RPC: a third operator, used as a fallback when a configured provider is unreachable.
  list.push({ label: "fallback", operator: "Solana Foundation public RPC", url: "https://api.devnet.solana.com", headers: {} });
  return list;
}

export const config = {
  port: Number(get("API_PORT", "8787")),
  webOrigin: get("WEB_ORIGIN", "http://localhost:5173")!,
  appDatabaseUrl: () => need("APP_DATABASE_URL"),
  migratorDatabaseUrl: () => need("DATABASE_URL"),
  csrfSecret: () => need("CSRF_SECRET"),
  builderAuthority: get("BUILDER_AUTHORITY"),
  providers: providers(),
  allowUnlistedMarketRooms: false,
  sessionHours: 12,
  sessionIdleMinutes: 60,
};

/** Never log a provider URL: it can contain an API key. */
export const redact = (s: string) => s.replace(/(api[-_]key=)[^&\s"]+/gi, "$1REDACTED");
