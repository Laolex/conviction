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
export interface GroundingHashParts {
  /** Hex input_hash of the scenario revision this grounding is attached to (binds the grounding to exact engine inputs). */
  revisionInputHash: string;
  thesisId: string | null;
  thesisRevNo: number | null;
  items: Array<{ engineAssumptionIndex: number; thesisAssumptionId: string | null; evidenceIds: string[]; rationale: string }>;
}
/**
 * Hash of a scenario grounding (G5). Kept apart from input_hash on purpose: grounding is a participant's claim about why
 * an input was chosen, so identical engine inputs must keep identical input hashes. Items are ordered by engine index and
 * evidence ids are sorted, so the hash does not depend on submission order. Rationale text is hashed exactly as stored.
 */
export function groundingHash(p: GroundingHashParts): string {
  const items = [...p.items]
    .sort((a, b) => a.engineAssumptionIndex - b.engineAssumptionIndex)
    .map((i) => ({
      engine_assumption_index: i.engineAssumptionIndex,
      thesis_assumption_id: i.thesisAssumptionId,
      evidence_ids: [...i.evidenceIds].sort(),
      rationale: i.rationale,
    }));
  return sha256Hex("conviction.grounding.v1\n" + canonicalJson({ v: 1, revision_input_hash: p.revisionInputHash, thesis_id: p.thesisId, thesis_rev_no: p.thesisRevNo, items }));
}
