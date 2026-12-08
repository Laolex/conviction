# RPC providers (A8, A39)

Declared by the team, **not proven**. "Two providers agree" in Conviction means two configured endpoints returned the same data. It is not proof of independent consensus.

| Label | Operator | Role | Used for | Auth |
|---|---|---|---|---|
| `primary` | Helius (Devnet) | Account reads, snapshots, market cache | Every snapshot's account bytes and slot | API key in the server environment |
| `secondary` | OrbitFlare (Devnet) | Identity cross-check at capture and in verification | `two_provider` corroboration of identity fields (`authority`, `market_id`, mints, `vault`, `start_ts`, `end_ts`) | `x-api-key` header; the licence also whitelists the server IP `32.198.170.150` |
| `fallback` | Solana Foundation public RPC | Used as the second provider when `secondary` does not answer, and labelled by name in every result | Same as `secondary` | None |

Independence: Helius and OrbitFlare are different companies with separate infrastructure, as stated by the team. Conviction does not verify this. Both could still share an upstream such as a validator or cloud region.

Observed state (2026-12-08 12:15 UTC, `GET /v1/healthz` on the live deployment): Helius ok, OrbitFlare ok, Solana Foundation public RPC ok. Snapshots captured on the server record `two_provider` (Helius + OrbitFlare).

Developer machines: OrbitFlare rejects requests from non-whitelisted IPs (`-32404 IP not whitelisted`), so local runs fall back to the Solana Foundation public RPC and are labelled accordingly.

Not yet established: comparability of `getTransaction` content between the two operators (A39, A43). This is needed only for execution verification (S8).
