# G3 security review: dependency dispositions and release gate

| Role (A40, assigned 2026-12-08) | Person | Scope |
|---|---|---|
| Security reviewer | **ema** | Independent review of `G3-dependency-reachability.md`; explicit accept / reject / defer per finding; sign-off on the release checks below |
| Engineering and product owner | **laole** | Accountable for the implementation, the evidence in the reachability record and fixing any rejected item |

Limits of this assignment, as decided by the team:
- It is **not** blanket security approval of Conviction.
- It is **not** authorization to implement S7 (execution) or to run the wallet-transaction spikes (3, 6). Those still need their own written authorization.
- Until ema records a decision below, every disposition in the reachability record remains a proposal.

## How to review

1. Read `G3-dependency-reachability.md` (method, register, F14–F16 assessment). Re-run any check you want; the commands are in the Method table.
2. For each finding, write **ACCEPT**, **REJECT** or **DEFER**, a one-line rationale in your own words, and any condition (for example "reassess before S7").
3. REJECT means the finding must be fixed before release. DEFER means it does not block this release but needs a dated follow-up.
4. Initial and date each row. Commit the file yourself (the commit author is part of the record).

## Decisions

| ID | Package | Proposed (engineering) | ema decision | Rationale (ema) | Condition / follow-up | Initials, date |
|---|---|---|---|---|---|---|
| F01 | `@anchor-lang/core` | Accept | | | | |
| F02 | `@pm-amm/sdk` | Accept | | | | |
| F03 | `@solana/buffer-layout-utils` | Accept; reassess before S7 | | | | |
| F04 | `@solana/spl-token` | Accept; reassess before S7 | | | | |
| F05 | `bigint-buffer` | Accept; keep `ignore-scripts`; reassess before S7 | | | | |
| F06 | `toml` | Accept | | | | |
| F07 | `@anchor-lang/borsh` | Accept | | | | |
| F08 | `@solana/spl-token-group` | Accept; reassess before S7 | | | | |
| F09 | `@solana/spl-token-metadata` | Accept; reassess before S7 | | | | |
| F10 | `@solana/web3.js` | Accept | | | | |
| F11 | `jayson` | Accept | | | | |
| F12 | `stream-json` | Accept | | | | |
| F13 | `uuid` (Solflare trace now done) | Accept | | | | |
| F14 | `vitest` | Option C now (no image change); option B after the hackathon; Vitest upgrade separately | | | | |
| F15 | `@vitest/mocker` | As F14 | | | | |
| F16 | `tinypool` | As F14 | | | | |
| — | Option A (`tsx` to dependencies + `--prod`) | Not recommended for today (untested lockfile variant) | | | | |

## Release checks for the next deploy

| # | Check | Owner | State |
|---|---|---|---|
| R1 | ema has recorded a decision for F01–F16 above, and no row is REJECT (or each REJECT is fixed and re-reviewed) | ema | **Open** |
| R2 | Clean-clone install, typechecks, engine tests (224), API tests (14), web build and copy lint pass on the exact commit to deploy | laole | Passed on `30f94a5`; to re-run on the release commit |
| R3 | UI smoke test (13 surfaces) passes against the production build of the release commit | laole | Passed on `30f94a5` (local production build); to re-run |
| R4 | Domain: `clearcrew.xyz` and `www.clearcrew.xyz` A records point to `32.198.170.150` | team (Namecheap) | **Open**: both currently resolve to `141.227.131.22` |
| R5 | Deploy access: an SSH path that is not invalidated by the operator's rotating ISP address | team decision | **Open**: see the access note below |
| R6 | After deploy: smoke test against `https://clearcrew.xyz`, `/v1/healthz` shows both named providers, sign-in message shows `clearcrew.xyz` | laole | After deploy |
| R7 | Two-wallet run (Phantom, and Solflare if available) on the live URL by two people | laole + ema | After deploy |

Access note (R5): the operator's ISP rotates public IPv4 addresses within `102.88.0.0/16` (observed three addresses on 2026-12-07/08). The SSH rule currently allows `102.89.0.0/16` and `102.88.105.51/32`. Options: allow `102.88.0.0/16` (the server accepts only the deploy key; same pattern as the existing `/16`), use Lightsail browser-based SSH for each deploy, or deploy from a host with a fixed address. Widening the rule is a permission change for the team to decide.
