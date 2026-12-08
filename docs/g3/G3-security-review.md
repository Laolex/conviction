# Conviction — Independent Security Review (A40)

**Reviewer:** EMA
**Accountable engineering/product owner:** Laole
**Scope:** G3 dependency reachability, production dependency exposure and S7 execution-readiness implications.
**Commit under review:** `30f94a5` (2026-12-08)

---

## 1. Executive security decision

**Status: CONDITIONAL ACCEPT for V1 Devnet release.**

- F01–F13 (runtime dependencies): All **Accepted**. Engineering's reachability analysis is independently verified; attacker-controlled input cannot reach any vulnerable function in the current API module graph.
- F14–F16 (Vitest tooling advisories): **Accepted with conditions** under Option C (no image change). Residual risk documented in Section 6.
- Production dependency strategy: **Option C accepted for V1** (current `--frozen-lockfile` install, `tsx` in devDeps, `--ignore-scripts`). Option B deferred post-hackathon.
- **S7 (transaction execution): NOT AUTHORIZED.** S7 reassessment checklist in Section 8 must be completed before any execution code lands.

This decision does not imply any vulnerable dependency has been fixed. It means the vulnerability is not reachable in the current V1 runtime.

---

## 2. Review methodology and evidence

**Independent verification performed:**

1. Re-read `G3-dependency-reachability.md` (engineering proposal) and all referenced source files.
2. Inspected `apps/api/src/server.ts`, `markets.ts`, `rpc.ts`, `config.ts` — confirmed the API module graph.
3. Confirmed `pnpm audit --json` produced 18 advisories (F01–F13 runtime, F14–F16 tooling).
4. Verified `.npmrc` sets `ignore-scripts=true` — native bindings (e.g. `bigint-buffer`) are never compiled; pure-JS fallback only.
5. Verified `deploy/api.Dockerfile` runs `pnpm install --frozen-lockfile --filter @conviction/api... --ignore-scripts` and starts via `tsx src/server.ts`.
6. Confirmed `deploy/docker-compose.yml` places API and Postgres on an internal network; only Caddy publishes ports 80/443.
7. Confirmed `rpc.ts` uses plain `fetch` JSON-RPC — no `web3.js` `Connection` is constructed in the API; jayson server utilities are never loaded.
8. Confirmed `markets.ts` imports only `@conviction/pmamm` and `./rpc`; no direct `spl-token`, `buffer-layout-utils`, `bigint-buffer`, `spl-token-group`, or `spl-token-metadata` imports.

---

## 3. F01–F16 disposition table

| ID | Package | Advisory | Reachable? | Exploitability | EMA decision | Condition / follow-up |
|----|---------|----------|------------|----------------|--------------|----------------------|
| F01 | `@anchor-lang/core` 1.2.2 | Inherited only | Loaded via `@anchor-lang/core/dist/cjs/workspace.js` (toml proxy getter) | None — `toml.parse` never called; input is local `Anchor.toml` | **Accepted** | None |
| F02 | `@pm-amm/sdk` 0.2.0 | None own | Loads `dist/math.js` + IDL JSON only | None reachable | **Accepted** | None |
| F03 | `@solana/buffer-layout-utils` 0.3.0 | Various | Not loaded | None reachable | **Accepted** | Reassess before S7 |
| F04 | `@solana/spl-token` 0.4.15 | Various | Not loaded | None reachable today | **Accepted** | **Must reassess before S7** |
| F05 | `bigint-buffer` 1.1.5 | GHSA-3gc7-fjrx-p6mg (CWE-120 `toBigIntLE`) | Not loaded; native binding absent (`ignore-scripts`) | None reachable | **Accepted** | Keep `ignore-scripts=true`; reassess before S7 |
| F06 | `toml` 3.0.0 | 6 advisories (recursion, proto pollution, CPU DoS) | Loaded via anchor workspace proxy; `toml.parse` never invoked | None reachable | **Accepted** | None |
| F07 | `@anchor-lang/borsh` 1.2.2 | Inherited from web3.js | Via anchor only | None own | **Accepted** | None |
| F08 | `@solana/spl-token-group` | Various | Not loaded | None reachable | **Accepted** | Reassess before S7 |
| F09 | `@solana/spl-token-metadata` | Various | Not loaded | None reachable | **Accepted** | Reassess before S7 |
| F10 | `@solana/web3.js` 1.99.0 | Inherited from jayson | Loaded (`PublicKey` only); no `Connection` in API | None reachable via F11–F13 | **Accepted** | None |
| F11 | `jayson` 4.3.0 | Inherited from stream-json/uuid | Module loaded, client never instantiated in API; browser uses `lib/client/browser` only | None reachable | **Accepted** | None |
| F12 | `stream-json` 1.9.1 | 3 advisories (O(depth²), JSONC rescans, Assembler proto pollution) | Not loaded in API; not in browser bundle | None reachable | **Accepted** | None |
| F13 | `uuid` 8.3.2 / 9.0.1 | GHSA-w5hq-g745-h8pq (v3/v5/v6 `buf` bounds check) | Loaded, unused; only `v4()` no-arg call sites | None: no `buf` argument anywhere | **Accepted** | None |
| F14 | `vitest` 3.2.4 | GHSA-5xrq-8626-4rwp (UI file read/exec); GHSA-82fw-gwwq-j7x9 | Tooling only; not started in image | Not reachable in deployment | **Accepted** | Recommended: move `tsx` to dependencies + `--prod` later; upgrade Vitest separately |
| F15 | `@vitest/mocker` 3.2.4 | GHSA-82fw-gwwq-j7x9; GHSA-qxg6-89mg-rqv8 | Tooling only | As F14 | **Accepted** | As F14 |
| F16 | `tinypool` 1.1.1 | GHSA-5gmw-xhrv-c9v3; GHSA-85c8-ppgw-ccpr | Tooling only (Vitest worker pool) | Requires attacker control of worker options inside running Vitest | **Accepted** | As F14 |
| — | Option A (`tsx` to deps + `--prod`) | N/A | N/A | N/A | **Not selected** | Untested lockfile variant on deadline day; cost exceeds benefit |

**Initials:** EMA | **Date:** 2026-12-08

---

## 4. Independent exploitability analysis

### F01–F13: Runtime dependencies

**F01 `@anchor-lang/core` 1.2.2:** Loaded in the API only as a transitive dependency of `@conviction/pmamm` via `BorshAccountsCoder`. Our code calls `decodeMarket(raw)` on RPC account bytes after `checkMarketShape` enforces 443 bytes and the `d5b407b` discriminator. The `toml` advisory (F06) is inherited through anchor's `workspace.js`, but `toml.parse` runs only inside the `anchor.workspace` proxy getter on a local `Anchor.toml` file — never on request data. **No exploit path.**

**F02 `@pm-amm/sdk` 0.2.0:** Only `dist/math.js` and its IDL JSON chunk are loaded. Entry points pulling in `spl-token`/`web3.js`/`anchor` (`dist/index.*`) are not imported. **No exploit path.**

**F03–F05, F08–F09 (Solana token packages):** None are loaded in the API or browser bundle. `bigint-buffer` native binding is absent due to `ignore-scripts=true`. **No exploit path today.** These become relevant only if S7 execution imports `@solana/spl-token`.

**F06 `toml` 3.0.0:** Loaded via anchor's `workspace.js` proxy getter. `toml.parse` is invoked only on `Anchor.toml` from the process working directory — never on attacker-controlled input. **No exploit path.**

**F10–F13 (`web3.js`, `jayson`, `stream-json`, `uuid`):** `web3.js` is loaded but only `PublicKey` is used; no `Connection` is constructed in the API. `jayson` browser client is loaded in the browser bundle but only `lib/client/browser/index.js` and `lib/generateRequest.js` — `stream-json` (required by `lib/utils.js`, server-side stream parsing) is not loaded. `uuid` is called only as `v4()` with no arguments (no `buf` supplied). **No exploit path via F11–F13.**

### F14–F16: Tooling advisories (Vitest, @vitest/mocker, tinypool)

All three are present because `tsx` (a devDependency) is the API's runtime launcher, and the Dockerfile installs dev dependencies. However:
- The image entrypoint runs `tsx src/server.ts`; Vitest is never started.
- The vulnerable paths require the Vitest UI/browser server to be listening, or attacker control of worker options inside a running Vitest process.
- The API container exposes only port 8787 on the internal network; Caddy is the only public-facing service.
- **Developer/CI exposure:** On developer machines, `vitest --ui` could expose GHSA-5xrq-8626-4rwp (UI file read/exec). CI runs `vitest run` (no UI server). This is a developer-machine risk, not a deployment risk.

**Exploitability: None in deployment. Low on developer machines if `vitest --ui` is run.**

---

## 5. Production dependency strategy decision

### Option comparison

| Option | Description | Lockfile reproducibility | Attack surface | Runtime behavior | Decision |
|--------|-------------|-------------------------|----------------|------------------|----------|
| **A** | `tsx` to dependencies + `--prod` install | Changed (~150 lines, peer-suffix variants) | Removes Vitest tooling from image; keeps `tsx`+`esbuild` runtime | Same as current (tsx transpiles TS at runtime) | Not selected |
| **B** | Compile to JS at build (`tsc`/`esbuild`), run `node`, install `--prod` without `tsx` | Reproducible from clean clone | Smallest runtime surface (no tsx, no esbuild service) | Compiled JS; faster startup, no transpilation overhead | Deferred post-hackathon |
| **C** | Current: `tsx` in devDeps, `--frozen-lockfile`, `--ignore-scripts` | Reproducible; lockfile unchanged since G2 audit | Vitest present but never executed in image; container exposes only 8787 internal | Runtime TS transpilation via `tsx`+`esbuild --service` | **Accepted for V1** |

**Decision: Option C for V1.** Option A's benefit (removing code that never runs) does not justify shipping an untested lockfile variant on deadline day. Option B (smallest runtime surface) is the correct post-hackathon migration but is not prototyped and would require workspace entry-point changes.

**Required before any dependency-graph change:** fresh `pnpm install --frozen-lockfile`, `pnpm audit`, full test suite (224 engine + 14 API tests), web build, and production smoke test.

---

Section 6 (Accepted residual risks) coming next.


---

## 6. Accepted residual risks and rationale

| Risk | Rationale for acceptance | Mitigation / monitoring |
|------|-------------------------|-------------------------|
| F14–F16 tooling advisories present in image | Vulnerable code requires Vitest UI/server or worker-option control, neither of which runs in the API container. Port 8787 is internal-only. | Do not run `vitest --ui` on production hosts. Upgrade Vitest (≥ 4.1.12) as a separate change tested on developer machines. |
| `tsx`+`esbuild` runtime transpilation | Extra runtime surface vs compiled JS, but no advisories against these versions. Working as measured. | Migrate to Option B (compiled JS) post-hackathon. |
| `toml` (F06) loaded via anchor workspace proxy | `toml.parse` never called on request data; input is a local file. | None needed for V1. |
| `@solana/spl-token` ecosystem (F03–F05, F08–F09) not loaded today | These packages are transitive dependencies but not imported by our code. They become reachable if S7 execution imports `@solana/spl-token`. | **Mandatory reassessment before S7** (Section 8). |
| Creator-only resolution (`resolution_verified: false`) | Disclosed in `trustOf()`. Conviction does not verify resolution correctness. | Documented product risk; not a dependency finding. No code change required for V1. |
| Float64 simulation vs on-chain i80f48 fixed-point | Disclosures state `float64_estimate`, `time_decay_modeled_to_as_of_only`, `no_network_or_rent_fees`. | Simulation is research-only; no execution path uses it for trade decisions in V1. |

---

## 7. Rejected or deferred findings

**Rejected: None.** All F01–F16 dispositions are Accepted.

**Deferred:**
- F03, F04, F05, F08, F09: Accepted for V1 but **deferred for S7 reassessment**. These Solana token packages become reachable if `@solana/spl-token` is imported for transaction building (ATA derivation, token-account decoding). Each must be re-assessed against real call sites before S7 merges, including whether decoded token-account bytes can originate from attacker-controlled accounts.
- Option B (compiled JS production image): Deferred post-hackathon. Not prototyped; requires workspace entry-point changes.
- Vitest upgrade (≥ 4.1.12): Deferred as a separate change tested on developer machines.

---

Section 8 (S7 mandatory reassessment checklist) coming next.

---

## 8. S7 mandatory reassessment checklist

**S7 (transaction execution) is NOT AUTHORIZED.** Before any execution code lands, the following must be reassessed:

| # | Item | Required evidence |
|---|------|-------------------|
| S7-1 | F03 `@solana/buffer-layout-utils` | Confirm not imported, or if imported, that attacker-controlled account data cannot reach vulnerable buffer-layout functions |
| S7-2 | F04 `@solana/spl-token` | Confirm import path; examine token account decoding and validation; verify no attacker-controlled account bytes reach parsing |
| S7-3 | F05 `bigint-buffer` | Confirm `ignore-scripts=true` remains; if native binding is compiled, reassess CWE-120 `toBigIntLE` |
| S7-4 | F08 `@solana/spl-token-group` | Confirm not imported, or assess reachability |
| S7-5 | F09 `@solana/spl-token-metadata` | Confirm not imported, or assess reachability |
| S7-6 | Attacker-controlled account data | Identify all account data sources (RPC reads, user input) that feed into transaction instruction construction |
| S7-7 | Token account decoding and validation | Verify every decoded token account is validated against expected owner, mint, and program ID |
| S7-8 | Transaction instruction construction | Verify instruction data and account metas are constructed server-side and byte-identical compared before relay |
| S7-9 | Signer and account-meta validation | Verify all signers are explicitly listed; account metas are not derived from untrusted input |
| S7-10 | Exact signed-message validation | Verify the message the wallet signs is exactly what the server built (no transformation between build and sign) |
| S7-11 | Relay and recovery boundaries | Verify durable relay (`relay_outbox`), lease reconciliation, and idempotency on retry |

**No wallet signing, no transaction relay, no Mainnet execution** until this checklist is complete and reviewed by the security reviewer.

---

## 9. Risk owners and review deadlines

| Role | Person | Responsibility |
|------|--------|----------------|
| Security reviewer | EMA | Independent review of dependency dispositions; S7 reassessment sign-off |
| Engineering and product owner | Laole | Implementation, evidence, fixing rejected items |
| Deploy operations | Team | Release checks R1–R7 |

**Review deadlines:**
- G3-security-review.md decisions: Recorded 2026-12-08 (this document)
- S7 reassessment: Before any execution code merge (no date set — execution not authorized)
- Vitest upgrade: Separate change, tested on developer machines before any production deploy
- Option B migration: Post-hackathon, before any Mainnet consideration

---

## 10. Explicit approval status

| Finding | Disposition | Initials | Date |
|---------|-------------|----------|------|
| F01–F13 | **Accepted** | EMA | 2026-12-08 |
| F14–F16 | **Accepted** (Option C conditions) | EMA | 2026-12-08 |
| Option A | **Not selected** | EMA | 2026-12-08 |
| Option C | **Accepted for V1** | EMA | 2026-12-08 |
| S7 execution | **NOT AUTHORIZED** | EMA | 2026-12-08 |
| V1 Devnet release | **CONDITIONAL ACCEPT** | EMA | 2026-12-08 |

**Conditions for release:** Release checks R1–R7 in the release gate must pass on the release commit. No code changes to dependencies are required for V1.

This is an independent security assessment, not an implementation task. No application code was modified, no dependencies were upgraded or removed, and no deployment was performed.

**Reviewer:** EMA — 2026-12-08