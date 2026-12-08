# G3 dependency reachability (plan S0 spike 10, SEC §18)

Assessed 2026-12-08 on commit `30f94a5` (lockfile unchanged since the G2 audit for the runtime packages below). Nothing was upgraded, patched or removed.

**Dispositions in this document are proposals.** SEC §18 assigns the decision to the Security reviewer. A40 (2026-12-08): **ema** is the Security reviewer; laole is accountable for engineering and product. Each row stays "Proposed" until ema records an explicit decision in `G3-security-review.md`. This assessment was prepared by the engineering side and is input to that review, not a substitute for it.

## Method

| Check | How | Result |
|---|---|---|
| Current advisories | `pnpm audit --json` on the locked tree | 18 advisories: the 13 G2 findings (F01–F13) plus 3 packages in test tooling (F14–F16 below) |
| What our code imports | `grep` of `packages/pmamm/src`, `apps/api/src`, `apps/web/src` | Engine/API: `BorshAccountsCoder` from `@anchor-lang/core`, `PublicKey` from `@solana/web3.js`, `@pm-amm/sdk/math`, `@pm-amm/sdk/idl/pm_amm.json`. Web: wallet-adapter packages only |
| What the API actually loads at runtime | Node `registerHooks` resolve hook under `tsx`, importing every route module, `markets.ts` and `rpc.ts` (the server's module graph) | Loaded: `@anchor-lang/core` (CJS, incl. `workspace.js`), `toml`, `@solana/web3.js` (`index.cjs.js`), `jayson` (`lib/client/browser`, `lib/generateRequest`), `uuid`, `@pm-amm/sdk` (`dist/math.js` + its chunk, IDL JSON). **Not loaded:** `@solana/spl-token`, `@solana/buffer-layout-utils`, `bigint-buffer`, `@solana/spl-token-group`, `@solana/spl-token-metadata`, `stream-json` |
| RPC client in the API | `apps/api/src/rpc.ts` | Plain `fetch` JSON-RPC. No `web3.js` `Connection` is constructed anywhere in our code, so jayson's client is never instantiated in the API |
| `@pm-amm/sdk/math` imports | `dist/math.js` and its chunk | No imports outside its own chunk |
| Browser bundle | `apps/web/dist/assets/*.js` searched for `stream-json`, `Assembler`, `toBigIntLE`, `TOML` | 0 matches (marker search; weaker than the runtime check). The browser's `web3.js` `Connection` (created by the wallet adapter's `ConnectionProvider`) uses `jayson/lib/client/browser`, which requires only `generateRequest` and `uuid` |
| Native code | `bigint-buffer` package directory | No `build/` directory: installs run with `ignore-scripts=true` (`.npmrc`, both Dockerfiles), so the native binding is never compiled and the pure-JS fallback is the only implementation present |

## Register

| ID | Package | Bundle (API / browser / tooling) | Can attacker-influenced data reach the vulnerable function? | Exploitability | Proposed disposition |
|---|---|---|---|---|---|
| F01 | `@anchor-lang/core` 1.2.2 | API (loaded); not in browser | No own advisory; inherited only. Our only call: `BorshAccountsCoder.decode("Market", raw)` on RPC account bytes, after `checkMarketShape` enforces size 443 and the discriminator | None of its own; see F06, F10 | Accept; rationale = inherited findings assessed individually |
| F02 | `@pm-amm/sdk` 0.2.0 | API loads `dist/math.js` + IDL JSON only | No own advisory. The entry points that pull in `spl-token`/`web3.js`/`anchor` (`dist/index.*`) are not loaded | None reachable | Accept |
| F03 | `@solana/buffer-layout-utils` 0.3.0 | Not loaded in API; not in browser bundle | No: never loaded | None reachable | Accept; recheck if `spl-token` is ever imported (execution path S7 will) |
| F04 | `@solana/spl-token` 0.4.15 | Not loaded in API; not in browser | No: never loaded | None reachable today | Accept now; **must be reassessed before S7** (transaction building will import it) |
| F05 | `bigint-buffer` 1.1.5 (GHSA-3gc7-fjrx-p6mg, CWE-120 in `toBigIntLE`) | Not loaded in API; not in browser | No: never loaded. Additionally the native binding is absent (`ignore-scripts`), so only the pure-JS path exists | None reachable | Accept; keep `ignore-scripts=true`; reassess before S7 |
| F06 | `toml` 3.0.0 (6 advisories: recursion, prototype pollution, quadratic/CPU DoS) | API: **loaded** (required by `@anchor-lang/core/dist/cjs/workspace.js` at import) | No. `toml.parse` runs only inside the `anchor.workspace` proxy getter, on `fs.readFileSync("Anchor.toml")` from the process's working directory. Conviction never references `workspace`, and no request data reaches that path | None reachable | Accept; rationale = parse never called, input is a local file |
| F07 | `@anchor-lang/borsh` 1.2.2 | API (via anchor) | No own advisory; inherited from `web3.js` (F10) | None of its own | Accept |
| F08 | `@solana/spl-token-group` | Not loaded | No | None reachable | Accept; reassess before S7 |
| F09 | `@solana/spl-token-metadata` | Not loaded | No | None reachable | Accept; reassess before S7 |
| F10 | `@solana/web3.js` 1.99.0 | API (loaded; we use `PublicKey` only); browser (wallet adapter `Connection` to `api.devnet.solana.com`) | No own advisory; inherited from `jayson`. API never constructs a `Connection`. Browser `Connection` uses only jayson's browser client | None reachable via F11–F13 (below) | Accept |
| F11 | `jayson` 4.3.0 | API (module loaded, client never instantiated); browser (client used) | No own advisory; inherited from `stream-json` and `uuid`. The only files loaded are `lib/client/browser/index.js` and `lib/generateRequest.js`; `stream-json` is required only by `lib/utils.js` (server-side stream parsing), which neither bundle loads | None reachable | Accept |
| F12 | `stream-json` 1.9.1 (3 advisories: O(depth²) filters, JSONC rescans, prototype pollution in `Assembler`) | Not loaded in API (runtime check); not in browser bundle (marker search) | No: never loaded | None reachable | Accept |
| F13 | `uuid` 8.3.2 / 9.0.1 (GHSA-w5hq-g745-h8pq: missing bounds check in **v3/v5/v6 when a `buf` is provided**) | API (loaded, unused); browser (jayson request ids; Solflare SDK) | No. The web graph has exactly two `uuid` importers (from the audit paths): jayson, which calls `uuid.v4()` with no arguments (`lib/generateRequest.js:49`), and `@solflare-wallet/sdk` 1.4.2, whose only call site is `lib/{cjs,esm}/adapters/iframe.js` (`messageId = v4()`, no arguments). Conviction never calls `uuid` | None: no v3/v5/v6 call and no caller-supplied buffer anywhere | Accept |
| F14 | `vitest` 3.2.4 (GHSA-5xrq-8626-4rwp critical, UI server file read/exec; GHSA-82fw-gwwq-j7x9) | Tooling only. Present in the API image because the image installs dev dependencies (`tsx` is a dev dependency and is the API's runtime launcher) | No: the vulnerable paths need the Vitest UI/browser server to be listening. The image entrypoint runs `tsx src/server.ts`; Vitest is never started in the image, and tests run only on developer machines | Not reachable in deployment; on a developer machine only if `vitest --ui` is run | Accept for V1; **recommended:** move `tsx` to dependencies and install the API image with `--prod`, which drops Vitest from the image. Upgrade Vitest separately |
| F15 | `@vitest/mocker` 3.2.4 (GHSA-82fw-gwwq-j7x9, GHSA-qxg6-89mg-rqv8) | Tooling only (as F14) | No (as F14) | As F14 | As F14 |
| F16 | `tinypool` 1.1.1 (GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr critical: prototype-pollution gadget in worker options) | Tooling only (Vitest's worker pool) | No: requires attacker control of worker options inside a running Vitest process | As F14 | As F14 |

## F14–F16: critical assessment of the `--prod` recommendation

Measured 2026-12-08 in a scratch clone of `30f94a5` (not committed):

| Question | Measurement |
|---|---|
| Does `--prod` remove the flagged tooling? | Yes. After moving `tsx` to `dependencies` and running `pnpm install --frozen-lockfile --prod --filter @conviction/api... --ignore-scripts`: `vitest`, `tinypool`, `@vitest/mocker` absent |
| What remains flagged in the production tree? | `pnpm audit --prod`: 0 critical, 7 high, 5 moderate, all in `bigint-buffer`, `stream-json`, `toml` and `uuid` (F05, F06, F12, F13, assessed above) |
| Does the API still work? | Yes. From that install the full route graph loads and the server starts against PostgreSQL, answers `/v1/healthz` and serves `/v1/markets` |
| Side effects | **The lockfile changes far more than one line.** Moving `tsx` made pnpm re-resolve peer variants (`utf-8-validate`/`bufferutil` combinations for `ws`, `web3.js` and the wallet adapters): about 150 changed lines, with peer-suffix changes but no package version changes seen in the diff. The installed graph is therefore not byte-identical to the one assessed and tested |
| What `tsx` brings into production | Runtime TypeScript transpilation: `tsx` 4.20.6, `get-tsconfig`, and `esbuild` 0.25.12 with its platform binary, started as a child process (`esbuild --service`). No advisories against these versions in the audit. This is extra runtime surface compared with running compiled JavaScript |

Options for the reviewer:

| Option | Removes F14–F16 from the image | Change size and risk | Notes |
|---|---|---|---|
| **C. No change** (current) | No | None | Vitest is present but never executed in the image; the container exposes only 8787 on the internal network; the vulnerable code needs the Vitest UI or browser server to be started inside the container. Developer machines remain exposed only if someone runs `vitest --ui` |
| **A. `tsx` to dependencies + `--prod`** | Yes | Small code change, lockfile churn | Requires re-running the full suite, a fresh audit and the smoke test on the changed lockfile before it ships. Keeps runtime transpilation |
| **B. Compile to JavaScript at image build** (`tsc` emit or an esbuild bundle), run `node`, install `--prod` without `tsx` | Yes, and drops `tsx`/`esbuild` from runtime | Larger change (workspace package entry points, JSON import of the IDL, ESM paths); not prototyped | Smallest runtime surface; best done after the hackathon |

Engineering view, for the reviewer to accept or reject: option A works as measured, but its benefit is removing code that never runs, and its cost is shipping an untested lockfile variant on deadline day. The lower-risk path is C now and B after the hackathon, with a Vitest upgrade (≥ 4.1.12; a major version) as a separate change tested on developer machines.

## What changes this assessment

- **S7 (execution).** Building a swap transaction will import `@solana/spl-token` (ATA derivation and token-account decoding), which loads F03, F04, F05, F08 and F09. Those rows must be reassessed against the real call sites before S7 merges, including whether any decoded token-account bytes come from an attacker-controlled account.
- Any use of `anchor.workspace`, a `web3.js` `Connection` in the API, or jayson's server utilities.
- A lockfile change to any package above.
