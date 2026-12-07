import pg from "pg";
import { config } from "./config";

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function makePool(url = config.appDatabaseUrl()): Db {
  return new pg.Pool({ connectionString: url, max: 10, idleTimeoutMillis: 30_000 });
}

/** Run `fn` in one transaction. `actorUserId` is set as a transaction-local setting for audit (DM 1: not an identity boundary). */
export async function tx<T>(db: Db, actorUserId: string | null, fn: (c: Tx) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    if (actorUserId) await c.query("SELECT set_config('conviction.actor_user_id', $1, true)", [actorUserId]);
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
