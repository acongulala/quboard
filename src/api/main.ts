import { config } from "../config.ts";
import { makePool } from "../db.ts";
import { errText, log } from "../log.ts";
import { buildApp } from "./app.ts";

// Read-only connections with a hard time limit: one expensive request can't hurt the indexer.
const pool = makePool(10, "-c default_transaction_read_only=on -c statement_timeout=8000");
pool.on("error", (e) => log.error("database connection error", { error: errText(e) }));
const app = await buildApp(pool);
await app.listen({ port: config.apiPort, host: config.apiHost });
log.info("api listening", { port: config.apiPort });
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, async () => { await app.close(); await pool.end(); process.exit(0); });
