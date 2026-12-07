import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { config } from "./config";

const dir = join(dirname(fileURLToPath(import.meta.url)), "../migrations");

export async function migrate(url = config.migratorDatabaseUrl()): Promise<string[]> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const applied: string[] = [];
  try {
    const exists = await c.query("SELECT to_regclass('public.schema_migrations') AS t");
    const done = new Set<string>(exists.rows[0].t ? (await c.query("SELECT version FROM schema_migrations")).rows.map((r) => r.version) : []);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
      if (done.has(f)) continue;
      await c.query("BEGIN");
      try {
        await c.query(readFileSync(join(dir, f), "utf8"));
        await c.query("INSERT INTO schema_migrations(version) VALUES ($1)", [f]);
        await c.query("COMMIT");
        applied.push(f);
      } catch (e) {
        await c.query("ROLLBACK");
        throw new Error(`migration ${f} failed: ${(e as Error).message}`);
      }
    }
  } finally {
    await c.end();
  }
  return applied;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  migrate().then((a) => console.log("applied:", a.length ? a.join(", ") : "nothing new")).catch((e) => { console.error(e.message); process.exit(1); });
}
