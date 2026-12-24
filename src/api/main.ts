import { config } from "../config.ts";
import { makePool } from "../db.ts";
import { errText, log } from "../log.ts";
import { buildApp } from "./app.ts";
import { Usage } from "./usage.ts";

// Read-only connections with a hard time limit: one expensive request can't hurt the indexer.
const pool = makePool(10, "-c default_transaction_read_only=on -c statement_timeout=8000");
pool.on("error", (e) => log.error("database connection error", { error: errText(e) }));
// The only thing the API writes: visitor counts, on a connection of their own.
const writer = makePool(1, "-c statement_timeout=8000");
writer.on("error", (e) => log.error("database connection error", { error: errText(e) }));
const usage = new Usage(writer);
await usage.load();
const flush = () => usage.flush().catch((e) => log.error("could not save usage", { error: errText(e) }));
const timer = setInterval(flush, 30_000);
const app = await buildApp(pool, usage);
await app.listen({ port: config.apiPort, host: config.apiHost });
log.info("api listening", { port: config.apiPort });
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, async () => { clearInterval(timer); await app.close(); await flush(); await pool.end(); await writer.end(); process.exit(0); });
