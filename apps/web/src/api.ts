// Typed-enough client for the Conviction API (docs/g2/G2-api-contracts.md). Same origin; cookie session; CSRF header.
let csrf: string | null = null;
export const setCsrf = (t: string | null) => { csrf = t; };

export class ApiFailure extends Error {
  constructor(public status: number, public body: any) { super(body?.title ?? `HTTP ${status}`); }
  get code(): string { return this.body?.code ?? "error"; }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (method !== "GET" && csrf) headers["x-conviction-csrf"] = csrf;
  const r = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin" });
  if (r.status === 204) return null as T;
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { title: text }; }
  if (!r.ok) throw new ApiFailure(r.status, data);
  return data as T;
}

export const crid = () => crypto.randomUUID();

export const short = (a?: string | null, n = 4) => (a ? `${a.slice(0, n)}…${a.slice(-n)}` : "");
export const fmtTime = (t?: string | number | null) => {
  if (t === null || t === undefined) return "";
  const d = typeof t === "number" ? new Date(t * 1000) : new Date(t);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), hour: "2-digit", minute: "2-digit" });
};
export const pct = (s?: string | null) => (s === null || s === undefined ? "—" : `${(Number(s) * 100).toFixed(1)}%`);
export const usdc = (raw?: string | number | null) => (raw === null || raw === undefined ? "—" : (Number(raw) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 6 }));

/** The program stores names in 64 bytes. A name that fills all 64 and does not end like a sentence was probably cut off. */
export const question = (q: string, filled: boolean) => {
  const cut = filled && !/[?.!)]$/.test(q.trim());
  return { text: cut ? `${q.trimEnd()}…` : q, cut };
};
