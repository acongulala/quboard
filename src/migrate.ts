import { readdir, readFile } from "node:fs/promises";
import { makePool, tx } from "./db.ts";
import { log } from "./log.ts";

const dir = new URL("../migrations/", import.meta.url);
const pool = makePool(1);
await pool.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())");
const done = new Set((await pool.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
  if (done.has(name)) continue;
  const sql = await readFile(new URL(name, dir), "utf8");
  await tx(pool, async (c) => {
    await c.query(sql);
    await c.query("INSERT INTO schema_migrations(name) VALUES ($1)", [name]);
  });
  log.info("migration applied", { name });
}
await pool.end();
