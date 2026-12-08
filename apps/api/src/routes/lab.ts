import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  GENESIS_HASH, NETWORK, PROGRAM_ID, SNAPSHOT_HASH_VERSION, SWAP_DIRECTIONS,
  canonicalJson, engineVersion, identityEqual, identityFields, simulate, snapshotHash, snapshotPreimage, simInputHash, simOutputHash,
  SimulationInputError, DISCLOSURE_TRADE_OUTSIDE_RANGE, PRICE_MAX, PRICE_MIN, type SimulationInput,
} from "@conviction/pmamm";
import type { Db, Tx } from "../db";
import { clientRequestId, hex, membership, parse, requireSession, requireWrite, roomWrite, uuid } from "../common";
import { ApiError, bad, conflict, notFound } from "../errors";
import { decodedJson, eligible, freshRead } from "../markets";
import { getAccount, secondary, primary, healthy } from "../rpc";
import { verifyChain } from "../events";
import { groundingSchema, loadGroundings, recomputeGroundingHash, storeGrounding } from "./grounding";

const assumptionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hypothetical_price"), price: z.string().regex(/^0\.\d{1,9}$/), note: z.string().max(200).optional() }).strict(),
  z.object({ type: z.literal("liquidity_scale"), factor: z.string().regex(/^\d{1,3}(\.\d{1,9})?$/) }).strict(),
  z.object({ type: z.literal("trade"), direction: z.enum(SWAP_DIRECTIONS as unknown as [string, ...string[]]), amount_in_raw: z.string().regex(/^[1-9]\d{0,14}$/) }).strict(),
]);
const configSchema = z.object({ as_of_unix: z.number().int().optional(), slippage_bps: z.number().int().min(10).max(500).default(100) }).strict();

async function loadSnapshot(c: Db | Tx, id: string) {
  const r = (await c.query("SELECT * FROM market_snapshots WHERE id=$1", [id])).rows[0];
  if (!r) throw notFound();
  return r;
}

function runSim(snap: any, assumptions: any[], cfg: { as_of_unix?: number; slippage_bps: number }) {
  const asOf = cfg.as_of_unix ?? Math.floor(new Date(snap.retrieved_at).getTime() / 1000);
  const input: SimulationInput = {
    v: 1, snapshot_hash: Buffer.from(snap.hash).toString("hex"), engine_version: engineVersion(),
    assumptions, config: { as_of_unix: asOf, slippage_bps: cfg.slippage_bps },
  };
  const t0 = Date.now();
  try {
    const r = simulate(new Uint8Array(snap.raw_account), input);
    return { input, result: r, ms: Date.now() - t0 };
  } catch (e) {
    if (e instanceof SimulationInputError) throw new ApiError(e.code === "unsupported" ? 422 : 400, e.code, e.message);
    throw e;
  }
}

async function storeRevision(c: Tx, scenarioId: string, revNo: number, userId: string, assumptions: any[], cfg: any, sim: ReturnType<typeof runSim>) {
  const rev = (await c.query(
    "INSERT INTO scenario_revisions(scenario_id, rev_no, assumptions, config, engine_version, input, input_hash, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
    [scenarioId, revNo, JSON.stringify(assumptions), JSON.stringify(sim.input.config), sim.input.engine_version, JSON.stringify(sim.input), Buffer.from(sim.result.input_hash, "hex"), userId],
  )).rows[0];
  const s = (await c.query("INSERT INTO simulations(revision_id, engine_version, output, output_hash, duration_ms) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    [rev.id, sim.input.engine_version, JSON.stringify(sim.result.output), Buffer.from(sim.result.output_hash, "hex"), sim.ms])).rows[0];
  void cfg;
  return { revision_id: rev.id, simulation_id: s.id };
}

export function labRoutes(app: FastifyInstance, db: Db) {
  // ------------------------------------------------------------------ snapshots (ARCH 8.2, TERM 5)
  app.post<{ Params: { id: string } }>("/v1/rooms/:id/snapshots", async (req, reply) => {
    const b = parse(z.object({ client_request_id: clientRequestId, label: z.string().trim().max(80).optional() }).strict(), req.body);
    const roomId = req.params.id;
    const s = requireWrite(req); // Origin + CSRF before any network I/O
    const m = await membership(db, roomId, s.userId);
    if (m.roomStatus !== "open") throw conflict("room_closed", "This room is closed.");
    // Fresh reads happen outside the DB transaction (no locks held during network I/O). Never from the cache.
    const p = primary();
    const a = await freshRead(m.marketPda);
    const e = eligible(a.owner, a.data);
    if (!e.ok) throw conflict("market_not_eligible", e.reason);
    const sec = secondary();
    let secondaryObs: any = { label: null, operator: null, answered: false };
    let corroboration: "two_provider" | "single_source" = "single_source";
    if (sec) {
      try {
        const b2 = await getAccount(sec, m.marketPda, "confirmed");
        const same = !!b2.data && b2.owner === a.owner && identityEqual(identityFields(a.data!), identityFields(b2.data));
        secondaryObs = { label: sec.label, operator: sec.operator, answered: true, slot: b2.slot, identity_fields_match: same };
        if (!same) {
          await db.query("INSERT INTO security_events(kind, user_id, detail) VALUES ('identity_disagreement',$1,$2)", [s.userId, JSON.stringify({ market: m.marketPda, primary: p.label, secondary: sec.label })]);
          throw conflict("identity_disagreement", "The two RPC providers returned different identity fields for this market. Nothing was recorded.");
        }
        corroboration = "two_provider";
      } catch (err) {
        if (err instanceof ApiError) throw err;
        secondaryObs = { label: sec.label, operator: sec.operator, answered: false, error: (err as Error).message.slice(0, 120) };
      }
    }
    const raw = a.data!;
    const hash = snapshotHash({ genesisHash: GENESIS_HASH, marketPda: m.marketPda, slot: a.slot, accountData: raw });
    const retrievedAt = new Date();
    return roomWrite(db, req, reply, roomId, b.client_request_id, b, async (c, actor) => {
      const row = (await c.query(
        `INSERT INTO market_snapshots(room_id, market_pda, program_id, network, genesis_hash, slot, retrieved_at, rpc_label, commitment, corroboration, secondary_observation, raw_account, decoded, hash_version, hash, label, captured_by, captured_wallet)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'confirmed',$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id, created_at`,
        [roomId, m.marketPda, PROGRAM_ID, NETWORK, GENESIS_HASH, a.slot, retrievedAt, `${p.label} (${p.operator})`, corroboration, JSON.stringify(secondaryObs), raw,
         JSON.stringify(decodedJson(e.m)), SNAPSHOT_HASH_VERSION, Buffer.from(hash, "hex"), b.label ?? null, actor.userId, actor.wallet],
      )).rows[0];
      return {
        event: { type: "snapshot_captured", subjectKind: "snapshot", subjectId: row.id, payload: { slot: a.slot, hash, corroboration, label: b.label ?? null } },
        response: {
          id: row.id, market_pda: m.marketPda, program_id: PROGRAM_ID, network: NETWORK, genesis_hash: GENESIS_HASH, slot: String(a.slot),
          retrieved_at: retrievedAt.toISOString(), rpc_label: `${p.label} (${p.operator})`, commitment: "confirmed", corroboration, secondary_observation: secondaryObs,
          assurance: { integrity: "hash_recorded", identity: corroboration === "two_provider" ? "corroborated_at_capture" : "single_source_at_capture", authenticity: "not_established_for_volatile_fields" },
          hash, hash_version: SNAPSHOT_HASH_VERSION, label: b.label ?? null, decoded: decodedJson(e.m), provenance: { class: "observed", slot: String(a.slot) },
        },
      };
    });
  });

  app.get<{ Params: { sid: string } }>("/v1/snapshots/:sid/raw", async (req) => {
    const s = requireSession(req);
    const sn = await loadSnapshot(db, req.params.sid);
    await membership(db, sn.room_id, s.userId);
    const parts = { genesisHash: sn.genesis_hash, marketPda: sn.market_pda, slot: Number(sn.slot), accountData: new Uint8Array(sn.raw_account) };
    return { raw_account_b64: Buffer.from(sn.raw_account).toString("base64"), preimage: JSON.parse(snapshotPreimage(parts)), hash: hex(sn.hash), hash_rule: 'SHA-256("conviction.snapshot.v1\\n" || canonical_json(preimage))' };
  });

  // ------------------------------------------------------------------ scenarios (ARCH 8.3, 8.4)
  app.post<{ Params: { id: string } }>("/v1/rooms/:id/scenarios", async (req, reply) => {
    const b = parse(z.object({
      client_request_id: clientRequestId, name: z.string().trim().min(1).max(120),
      parent: z.object({ kind: z.enum(["snapshot", "scenario_revision"]), id: uuid }).strict(),
      assumptions: z.array(assumptionSchema).max(5), config: configSchema.default({ slippage_bps: 100 }), grounding: groundingSchema.optional(),
    }).strict(), req.body);
    const roomId = req.params.id;
    return roomWrite(db, req, reply, roomId, b.client_request_id, b, async (c, actor) => {
      let rootSnapshotId: string, parentSnap: string | null = null, parentRev: string | null = null;
      if (b.parent.kind === "snapshot") {
        const sn = await loadSnapshot(c, b.parent.id);
        if (sn.room_id !== roomId) throw notFound();
        rootSnapshotId = sn.id; parentSnap = sn.id;
      } else {
        const r = (await c.query("SELECT r.id, s.root_snapshot_id, s.room_id FROM scenario_revisions r JOIN scenarios s ON s.id=r.scenario_id WHERE r.id=$1", [b.parent.id])).rows[0];
        if (!r || r.room_id !== roomId) throw notFound();
        rootSnapshotId = r.root_snapshot_id; parentRev = r.id;
      }
      const snap = await loadSnapshot(c, rootSnapshotId);
      const sim = runSim(snap, b.assumptions, b.config);
      const sc = (await c.query("INSERT INTO scenarios(room_id, name, author_user_id, author_wallet, parent_snapshot_id, parent_revision_id, root_snapshot_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
        [roomId, b.name, actor.userId, actor.wallet, parentSnap, parentRev, rootSnapshotId])).rows[0];
      const ids = await storeRevision(c, sc.id, 1, actor.userId, b.assumptions, b.config, sim);
      const grounding = b.grounding ? await storeGrounding(c, { roomId, revisionId: ids.revision_id, revisionInputHash: sim.result.input_hash, engineAssumptionCount: b.assumptions.length, userId: actor.userId, grounding: b.grounding }) : null;
      return {
        event: { type: parentRev ? "scenario_forked" : "scenario_created", subjectKind: "scenario", subjectId: sc.id, payload: { name: b.name, root_snapshot_id: rootSnapshotId, parent_revision_id: parentRev, output_hash: sim.result.output_hash, ...(grounding ? { grounding_hash: grounding.grounding_hash } : {}) } },
        response: {
          scenario: { id: sc.id, name: b.name, parent: b.parent, root_snapshot_id: rootSnapshotId },
          revision: { id: ids.revision_id, rev_no: 1, assumptions: b.assumptions, config: sim.input.config, engine_version: sim.input.engine_version, input_hash: sim.result.input_hash, grounding_hash: grounding?.grounding_hash ?? null },
          simulation: { id: ids.simulation_id, output: sim.result.output, output_hash: sim.result.output_hash, provenance: { class: "simulated", inputs_observed_ref: { snapshot_id: rootSnapshotId, hash: sim.input.snapshot_hash } } },
        },
      };
    });
  });

  app.post<{ Params: { id: string; scid: string } }>("/v1/rooms/:id/scenarios/:scid/revisions", async (req, reply) => {
    const b = parse(z.object({ client_request_id: clientRequestId, assumptions: z.array(assumptionSchema).max(5), config: configSchema.default({ slippage_bps: 100 }), grounding: groundingSchema.optional() }).strict(), req.body);
    const roomId = req.params.id;
    return roomWrite(db, req, reply, roomId, b.client_request_id, b, async (c, actor) => {
      const sc = (await c.query("SELECT * FROM scenarios WHERE id=$1", [req.params.scid])).rows[0];
      if (!sc || sc.room_id !== roomId) throw notFound();
      if (sc.author_user_id !== actor.userId) throw new ApiError(403, "not_author", "Only the author can revise this scenario. Fork it to explore your own assumptions.");
      const next = (await c.query("SELECT coalesce(max(rev_no),0)+1 AS n FROM scenario_revisions WHERE scenario_id=$1", [sc.id])).rows[0].n;
      const sim = runSim(await loadSnapshot(c, sc.root_snapshot_id), b.assumptions, b.config);
      const ids = await storeRevision(c, sc.id, next, actor.userId, b.assumptions, b.config, sim);
      const grounding = b.grounding ? await storeGrounding(c, { roomId, revisionId: ids.revision_id, revisionInputHash: sim.result.input_hash, engineAssumptionCount: b.assumptions.length, userId: actor.userId, grounding: b.grounding }) : null;
      return {
        event: { type: "scenario_revised", subjectKind: "scenario", subjectId: sc.id, payload: { rev_no: next, output_hash: sim.result.output_hash, ...(grounding ? { grounding_hash: grounding.grounding_hash } : {}) } },
        response: { revision: { id: ids.revision_id, rev_no: next, input_hash: sim.result.input_hash, grounding_hash: grounding?.grounding_hash ?? null }, simulation: { id: ids.simulation_id, output: sim.result.output, output_hash: sim.result.output_hash } },
      };
    });
  });

  app.get<{ Params: { id: string }; Querystring: { ids?: string } }>("/v1/rooms/:id/scenarios/compare", async (req) => {
    const s = requireSession(req);
    await membership(db, req.params.id, s.userId);
    const ids = (req.query.ids ?? "").split(",").filter(Boolean);
    if (ids.length < 2 || ids.length > 3 || !ids.every((i) => uuid.safeParse(i).success)) throw bad("ids must be 2 or 3 revision ids");
    const rows = (await db.query(
      `SELECT r.id AS revision_id, r.rev_no, r.assumptions, encode(r.input_hash,'hex') AS input_hash, s.name AS scenario_name, s.author_wallet, s.root_snapshot_id, s.room_id,
              m.output, encode(m.output_hash,'hex') AS output_hash
         FROM scenario_revisions r JOIN scenarios s ON s.id=r.scenario_id JOIN simulations m ON m.revision_id=r.id WHERE r.id = ANY($1::uuid[])`, [ids])).rows;
    if (rows.length !== ids.length || rows.some((r) => r.room_id !== req.params.id)) throw notFound();
    const ordered = ids.map((i) => rows.find((r) => r.revision_id === i)!);
    const same = new Set(ordered.map((r) => r.root_snapshot_id)).size === 1;
    if (!same) throw new ApiError(422, "unsupported", "Compare requires scenarios from a common snapshot.");
    const base = ordered[0]!;
    const flat = (o: any, p = ""): Record<string, string> => Object.entries(o ?? {}).reduce((acc, [k, v]) => {
      const key = p ? `${p}.${k}` : k;
      if (v && typeof v === "object" && !Array.isArray(v)) Object.assign(acc, flat(v, key));
      else if (Array.isArray(v)) v.forEach((x, i) => (x && typeof x === "object" ? Object.assign(acc, flat(x, `${key}[${i}]`)) : (acc[`${key}[${i}]`] = String(x))));
      else acc[key] = String(v);
      return acc;
    }, {} as Record<string, string>);
    const deltas = ordered.slice(1).map((r) => {
      const a = flat({ trades: base.output.trades, hypothetical_state: base.output.hypothetical_state }), b2 = flat({ trades: r.output.trades, hypothetical_state: r.output.hypothetical_state });
      const keys = [...new Set([...Object.keys(a), ...Object.keys(b2)])];
      return { against: base.revision_id, revision_id: r.revision_id, output_diff: keys.filter((k) => a[k] !== b2[k]).map((k) => ({ path: k, from: a[k] ?? null, to: b2[k] ?? null })) };
    });
    const snap = (await db.query("SELECT id, encode(hash,'hex') AS hash, slot::text FROM market_snapshots WHERE id=$1", [base.root_snapshot_id])).rows[0];
    const groundings = await loadGroundings(db, ordered.map((r) => r.revision_id));
    const items = ordered.map((r) => ({ ...r, grounding: groundings.get(r.revision_id) ?? null }));
    return { snapshot: snap, all_same_snapshot: true, items, deltas };
  });

  // ------------------------------------------------------------------ curve preview (not stored, not hashed; labeled SIMULATED PREVIEW)
  // Price-impact curve for one direction from a snapshot, for the observed state and (optionally) a hypothetical state,
  // plus the pool depth decay L_eff(t) = L0 * sqrt(T - t) from the snapshot to market end. Same pinned engine as scenarios.
  app.post<{ Params: { id: string } }>("/v1/rooms/:id/scenarios/curve", async (req) => {
    const s = requireSession(req);
    const b = parse(z.object({
      snapshot_id: uuid,
      direction: z.enum(["usdcToYes", "usdcToNo"]).default("usdcToYes"),
      max_amount_raw: z.string().regex(/^[1-9]\d{0,12}$/).default("10000000"),
      points: z.number().int().min(8).max(48).default(32),
      hypothetical: z.array(assumptionSchema).max(2).default([]),
      as_of_unix: z.number().int().optional(),
    }).strict(), req.body);
    const m = await membership(db, req.params.id, s.userId);
    const snap = await loadSnapshot(db, b.snapshot_id);
    if (snap.room_id !== req.params.id || snap.market_pda !== m.marketPda) throw notFound();
    if (b.hypothetical.some((a: any) => a.type === "trade")) throw bad("hypothetical must not contain trades");
    const max = Number(b.max_amount_raw);
    const sizes = Array.from({ length: b.points }, (_, i) => Math.max(1000, Math.round((max * (i + 1)) / b.points)));
    const series = (assumptions: any[]) => sizes.map((amt) => {
      const r = runSim(snap, [...assumptions, { type: "trade", direction: b.direction, amount_in_raw: String(amt) }], { as_of_unix: b.as_of_unix, slippage_bps: 100 });
      const t = r.result.output.trades[0]!;
      return { amount_in_raw: String(amt), out: t.out, min_output: t.min_output, price_before: t.price_before, price_after: t.price_after, avg_price: t.avg_price };
    });
    const observed = series([]);
    const hypothetical = b.hypothetical.length ? series(b.hypothetical) : null;
    const d = snap.decoded;
    const asOf = b.as_of_unix ?? Math.floor(new Date(snap.retrieved_at).getTime() / 1000);
    const start = Math.min(asOf, d.end_ts - 1), end = d.end_ts;
    const lz = Number(d.l_zero);
    const decay = Array.from({ length: 41 }, (_, i) => {
      const t = Math.round(start + ((end - start) * i) / 40);
      return { t, l_eff: (lz * Math.sqrt(Math.max(end - t, 1))).toFixed(2) };
    });
    return {
      provenance: { class: "simulated", preview: true, snapshot_id: snap.id, snapshot_hash: hex(snap.hash), slot: String(snap.slot) },
      direction: b.direction, as_of_unix: asOf, observed, hypothetical, decay,
      note: "Simulated preview from the snapshot with the pinned pm-AMM engine (2% fee, time-decaying liquidity). Not stored, not a market price, not a forecast.",
    };
  });

  // ------------------------------------------------------------------ sensitivity sweep (G5 step 2; not stored, not hashed)
  // Re-runs one stored revision with the same snapshot, config, trade and other inputs, changing only the hypothetical price,
  // across a band the caller states. Requires the revision to be grounded on that price input (design: grounded inputs only).
  // It reports how the simulated result moves; it does not say which value is right, and it is not a forecast.
  app.post<{ Params: { id: string } }>("/v1/rooms/:id/scenarios/sensitivity", async (req) => {
    const s = requireSession(req);
    const dec = z.string().regex(/^0\.\d{1,9}$/);
    const b = parse(z.object({ revision_id: uuid, band: z.object({ low: dec, high: dec, steps: z.number().int().min(3).max(21) }).strict() }).strict(), req.body);
    await membership(db, req.params.id, s.userId);
    const rev = (await db.query("SELECT r.id, r.assumptions, r.config, r.input_hash, sc.room_id, sc.root_snapshot_id FROM scenario_revisions r JOIN scenarios sc ON sc.id=r.scenario_id WHERE r.id=$1", [b.revision_id])).rows[0];
    if (!rev || rev.room_id !== req.params.id) throw notFound();
    const low = Number(b.band.low), high = Number(b.band.high);
    if (!(low >= PRICE_MIN && high <= PRICE_MAX && low < high)) throw bad(`band must satisfy ${PRICE_MIN} <= low < high <= ${PRICE_MAX}`);
    const assumptions: any[] = rev.assumptions;
    const priceIdx = assumptions.findIndex((a) => a.type === "hypothetical_price");
    if (priceIdx < 0) throw new ApiError(422, "unsupported", "This revision has no hypothetical price to vary.");
    if (!assumptions.some((a) => a.type === "trade")) throw new ApiError(422, "unsupported", "This revision has no trade; there is nothing to compare across the band.");
    const g = (await loadGroundings(db, [rev.id])).get(rev.id);
    if (!g || !g.items.some((i: any) => i.engine_assumption_index === priceIdx)) throw conflict("not_grounded", "Ground the hypothetical price first (record why you chose it), then test how much the result depends on it.");
    const snap = await loadSnapshot(db, rev.root_snapshot_id);
    const authors = String(assumptions[priceIdx].price);
    // Grid in integer nano-units so the same band always gives the same prices.
    const nano = (x: string) => Math.round(Number(x) * 1e9);
    const lo = nano(b.band.low), hi = nano(b.band.high);
    const grid = new Set<number>(Array.from({ length: b.band.steps }, (_, i) => lo + Math.round(((hi - lo) * i) / (b.band.steps - 1))));
    grid.add(nano(authors));
    const fmt = (n: number) => (n / 1e9).toFixed(9);
    const points = [...grid].sort((x, y) => x - y).map((n) => {
      const varied = assumptions.map((a, i) => (i === priceIdx ? { ...a, price: fmt(n) } : a));
      const r = runSim(snap, varied, { as_of_unix: rev.config.as_of_unix, slippage_bps: rev.config.slippage_bps });
      const t = r.result.output.trades[0]!;
      return {
        price: fmt(n), is_authors_value: n === nano(authors),
        trade: { out: t.out, min_output: t.min_output, fee: t.fee, avg_price: t.avg_price, price_before: t.price_before, price_after: t.price_after, post_state_status: t.post_state_status },
        outside_modeled_range: r.result.output.disclosures.includes(DISCLOSURE_TRADE_OUTSIDE_RANGE),
      };
    });
    const outs = points.map((p) => BigInt(p.trade.out)), after = points.map((p) => Number(p.trade.price_after));
    const big = (xs: bigint[], f: (a: bigint, b: bigint) => bigint) => String(xs.reduce(f));
    return {
      provenance: { class: "simulated", preview: true, revision_id: rev.id, input_hash: hex(rev.input_hash), snapshot_hash: hex(snap.hash), slot: String(snap.slot), grounding_hash: g.grounding_hash },
      varied: { engine_assumption_index: priceIdx, type: "hypothetical_price", authors_value: authors },
      band: b.band,
      held_fixed: assumptions.filter((_, i) => i !== priceIdx),
      points,
      summary: {
        out: { min: big(outs, (a, c) => (a < c ? a : c)), max: big(outs, (a, c) => (a > c ? a : c)) },
        price_after: { min: Math.min(...after).toFixed(9), max: Math.max(...after).toFixed(9) },
        points_outside_modeled_range: points.filter((p) => p.outside_modeled_range).length,
      },
      note: "Simulated preview. Same snapshot, trade and other inputs as the stored revision; only the hypothetical starting price changes. It shows how much the result moves across the band you chose. It does not say which starting price is right and is not a forecast.",
    };
  });
  // ------------------------------------------------------------------ verification (TERM 3 to 5; API 8.3, 8.4)
  app.get<{ Params: { sid: string } }>("/v1/verification/snapshots/:sid", async (req) => {
    const s = requireSession(req);
    const sn = await loadSnapshot(db, req.params.sid);
    await membership(db, sn.room_id, s.userId);
    const raw = new Uint8Array(sn.raw_account);
    const recomputed = snapshotHash({ genesisHash: sn.genesis_hash, marketPda: sn.market_pda, slot: Number(sn.slot), accountData: raw });
    const integrity = recomputed === hex(sn.hash) ? "consistent" : "inconsistent";
    await db.query("INSERT INTO verifications(subject_kind, subject_id, verifier_version, fact_basis, corroboration, result, checks) VALUES ('snapshot_integrity',$1,'api-1',$2,NULL,$3,$4)",
      [sn.id, "conviction_recorded", integrity, JSON.stringify([{ name: "hash_recompute", result: integrity === "consistent" ? "pass" : "fail", observed: recomputed, expected: hex(sn.hash) }])]);
    // Identity consistency: current reads from the configured providers, immutable fields only.
    const stored = identityFields(raw);
    const reads: any[] = [];
    for (const p of healthy.filter((x, i, arr) => arr.findIndex((y) => y.operator === x.operator) === i).slice(0, 2)) {
      try { const r = await getAccount(p, sn.market_pda, "confirmed"); reads.push({ label: p.label, operator: p.operator, answered: true, slot: r.slot, owner: r.owner, id: r.data ? identityFields(r.data) : null }); }
      catch (e) { reads.push({ label: p.label, operator: p.operator, answered: false, error: (e as Error).message.slice(0, 120) }); }
    }
    const answered = reads.filter((r) => r.answered && r.id);
    let corroboration: string, result: string;
    if (answered.length === 0) { corroboration = "none"; result = "unavailable"; }
    else if (answered.length === 2 && !identityEqual(answered[0].id, answered[1].id)) { corroboration = "disagree"; result = "identity_unverifiable"; }
    else { corroboration = answered.length === 2 ? "two_provider" : "single_source"; result = identityEqual(answered[0].id, stored) && answered[0].owner === PROGRAM_ID ? "identity_match" : "identity_mismatch"; }
    const providers = reads.map(({ id, ...rest }) => rest);
    await db.query("INSERT INTO verifications(subject_kind, subject_id, verifier_version, fact_basis, corroboration, result, checks, providers) VALUES ('market_identity',$1,'api-1','chain',$2,$3,$4,$5)",
      [sn.market_pda, corroboration, result, JSON.stringify(Object.keys(stored).map((k) => ({ name: k, expected: (stored as any)[k], observed: answered[0]?.id?.[k] ?? null }))), JSON.stringify(providers)]);
    return {
      integrity: { subject_kind: "snapshot_integrity", result: integrity, fact_basis: "conviction_recorded", recomputed_hash: recomputed, stored_hash: hex(sn.hash),
        meaning: "The stored bytes and slot still hash to the stored hash. This shows Conviction's record is unchanged, not what the chain held." },
      identity: { subject_kind: "market_identity", result, corroboration, providers, checked_fields: Object.keys(stored),
        meaning: result === "identity_unverifiable" ? "The providers disagree with each other, so nothing was compared with the stored record." : "Immutable identity fields compared with a current chain read. Says nothing about reserves or about resolution." },
      authenticity: { status: "not_established_for_volatile_fields", not_checkable: ["reserve_yes", "reserve_no", "l_zero", "last_accrual_ts", "total_lp_shares", "resolved", "winning_side"],
        text: "OBSERVED @slot. Volatile fields came from one provider read at capture and cannot be re-verified from public RPC." },
      capture: { corroboration: sn.corroboration, primary: sn.rpc_label, primary_slot: String(sn.slot), secondary: sn.secondary_observation },
    };
  });

  app.get<{ Params: { scid: string } }>("/v1/verification/scenarios/:scid/lineage", async (req) => {
    const s = requireSession(req);
    const sc = (await db.query("SELECT * FROM scenarios WHERE id=$1", [req.params.scid])).rows[0];
    if (!sc) throw notFound();
    await membership(db, sc.room_id, s.userId);
    const chain: any[] = [];
    let cur: any = sc;
    const checks: any[] = [];
    for (let depth = 0; depth < 50 && cur; depth++) {
      const revs = (await db.query("SELECT r.*, m.output, m.output_hash, m.engine_version AS sim_engine FROM scenario_revisions r JOIN simulations m ON m.revision_id=r.id WHERE r.scenario_id=$1 ORDER BY rev_no", [cur.id])).rows;
      const snap = await loadSnapshot(db, cur.root_snapshot_id);
      for (const r of revs) {
        const inOk = simInputHash(r.input) === hex(r.input_hash);
        const outRecorded = simOutputHash(r.output) === hex(r.output_hash);
        let rerun: string = "engine_unavailable";
        if (r.engine_version === engineVersion()) {
          try { rerun = simulate(new Uint8Array(snap.raw_account), r.input).output_hash === hex(r.output_hash) ? "pass" : "fail"; } catch { rerun = "fail"; }
        }
        const g = await recomputeGroundingHash(db, r.id, hex(r.input_hash)!);
        const grounding_hash = !g ? "none" : g.stored === g.recomputed ? "pass" : "fail";
        checks.push({ scenario_id: cur.id, rev_no: r.rev_no, input_hash: inOk ? "pass" : "fail", output_hash_recorded: outRecorded ? "pass" : "fail", grounding_hash, engine_rerun: rerun });
      }
      chain.unshift({ kind: "scenario", id: cur.id, name: cur.name, author_wallet: cur.author_wallet, revisions: revs.map((r) => ({ id: r.id, rev_no: r.rev_no, input_hash: hex(r.input_hash), output_hash: hex(r.output_hash) })) });
      if (cur.parent_revision_id) {
        cur = (await db.query("SELECT s.* FROM scenarios s JOIN scenario_revisions r ON r.scenario_id=s.id WHERE r.id=$1", [cur.parent_revision_id])).rows[0];
      } else {
        chain.unshift({ kind: "snapshot", id: snap.id, slot: String(snap.slot), hash: hex(snap.hash) });
        cur = null;
      }
    }
    const snapCheck = chain[0]?.kind === "snapshot";
    const anyFail = checks.some((c) => c.input_hash === "fail" || c.output_hash_recorded === "fail" || c.grounding_hash === "fail" || c.engine_rerun === "fail");
    const anyUnavailable = checks.some((c) => c.engine_rerun === "engine_unavailable");
    const result = !snapCheck || anyFail ? "inconsistent" : anyUnavailable ? "engine_unavailable" : "consistent";
    await db.query("INSERT INTO verifications(subject_kind, subject_id, verifier_version, fact_basis, corroboration, result, checks) VALUES ('scenario_lineage',$1,'api-1','conviction_recorded',NULL,$2,$3)",
      [sc.id, result, JSON.stringify(checks)]);
    return { subject_kind: "scenario_lineage", result, fact_basis: "conviction_recorded", label: "RECORDED", chain, checks,
      meaning: "Parent links, input hashes, output hashes and grounding hashes were recomputed by Conviction. This is a check of Conviction's records, not a chain fact." };
  });

  app.get<{ Params: { id: string } }>("/v1/verification/rooms/:id/chain", async (req) => {
    const s = requireSession(req);
    await membership(db, req.params.id, s.userId);
    const r = await verifyChain(db, req.params.id);
    return { subject: "room_event_log", ...r, label: "RECORDED", meaning: "The room's event log hash chain recomputes. It detects edits to Conviction's records; it is not anchored outside Conviction." };
  });

  void canonicalJson;
}
