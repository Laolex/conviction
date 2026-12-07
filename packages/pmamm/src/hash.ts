import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical";
import { NETWORK, PROGRAM_ID, SNAPSHOT_HASH_VERSION } from "./constants";

export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export interface SnapshotHashParts {
  genesisHash: string;
  marketPda: string;
  slot: number | bigint;
  accountData: Uint8Array; // raw 443 bytes exactly as returned by RPC
  programId?: string;
}

/** ARCH 8.2: hash = SHA-256("conviction.snapshot.v1\n" || canonical_json(preimage)). Retrieval metadata is not in the preimage. */
export function snapshotPreimage(p: SnapshotHashParts): string {
  return canonicalJson({
    v: SNAPSHOT_HASH_VERSION,
    network: NETWORK,
    genesis_hash: p.genesisHash,
    program_id: p.programId ?? PROGRAM_ID,
    market_pda: p.marketPda,
    slot: p.slot,
    account_data_b64: Buffer.from(p.accountData).toString("base64"),
  });
}

export function snapshotHash(p: SnapshotHashParts): string {
  return sha256Hex("conviction.snapshot.v1\n" + snapshotPreimage(p));
}

export function simInputHash(input: unknown): string {
  return sha256Hex("conviction.sim.v1\n" + canonicalJson(input));
}

export function simOutputHash(output: unknown): string {
  return sha256Hex("conviction.simout.v1\n" + canonicalJson(output));
}
