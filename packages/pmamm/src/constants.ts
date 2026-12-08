// Fixed protocol constants for Conviction V1 (Solana Devnet only).
// Source: docs/g2 (ARCH 7.1) and the G1 report. Never read these from user input or a UI selector.

export const NETWORK = "solana-devnet" as const;

/** Devnet genesis hash. Read from RPC on 2026-12-05; second-source confirmation is assumption A1 (G3 spike 2). */
export const GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" as const;

/** Canonical pm-AMM program (sparkfun-labs/pm-amm @ d5b407b). Same id exists on mainnet, so guards matter. */
export const PROGRAM_ID = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y" as const;

/** Devnet mock USDC (6 decimals, owner: SPL Token program). */
export const COLLATERAL_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ" as const;

export const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as const;
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" as const;

export const MARKET_ACCOUNT_SIZE = 443 as const;
/** Anchor discriminator of the Market account (idl/pm_amm.json). */
export const MARKET_DISCRIMINATOR = [219, 190, 213, 55, 0, 227, 198, 154] as const;

export const SWAP_FEE_BPS = 200 as const;
export const DEFAULT_PUBKEY = "11111111111111111111111111111111" as const;

/** Byte offsets of the Market account fields (state.rs; verified against the Anchor decoder in tests). */
export const MARKET_OFFSETS = {
  authority: 8,
  marketId: 40,
  collateralMint: 48,
  yesMint: 80,
  noMint: 112,
  vault: 144,
  startTs: 176,
  endTs: 184,
} as const;

export const SNAPSHOT_HASH_VERSION = 1 as const;
export const PMAMM_SIM_VERSION = "pmamm-sim/1.1.0" as const;
