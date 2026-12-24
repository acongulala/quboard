import { createServer } from "node:http";
import { config } from "../config.ts";
import { makePool } from "../db.ts";
import { errText, log, sleep } from "../log.ts";
import { Qwap } from "../modules/qwap.ts";
import { Rpc, type FullBlock } from "../rpc.ts";
import { ChainResetError, Core } from "./core.ts";
import { refreshTokens } from "./tokens.ts";

// Losing the last commits in a crash is fine (they are re-read from the chain); each commit is still atomic.
const pool = makePool(5, "-c synchronous_commit=off");
const rpc = new Rpc(config.rpcs);
const core = new Core(pool, rpc, [new Qwap()]);

const lock = await pool.connect();
if (!(await lock.query("SELECT pg_try_advisory_lock(19480) AS ok")).rows[0].ok) {
  log.error("another indexer is already running on this database");
  process.exit(1);
}
lock.on("error", (e) => { log.error("lost the database lock", { error: errText(e) }); process.exit(1); });

let stopping = false, lastOk = Date.now(), fatal = "";
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { stopping = true; });

createServer((_, res) => {
  const idle = Math.round((Date.now() - lastOk) / 1000);
  const ok = !fatal && idle < 180;
  res.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok, cursor: core.cursor, balances: core.balancesAt, secondsSinceProgress: idle, error: fatal || undefined }));
}).listen(config.healthPort);

let net = { head: -1, finalized: -1, rpc: "" }, netAt = 0;
async function refreshNetwork() {
  net = await rpc.refresh();
  netAt = Date.now();
  await pool.query(`INSERT INTO chain_status (head, finalized, rpc) VALUES ($1,$2,$3)
    ON CONFLICT (id) DO UPDATE SET head=$1, finalized=$2, rpc=$3, updated_at=now()`, [net.head, net.finalized, net.rpc]);
}

let ahead: { from: number; blocks: Promise<FullBlock[]> } | null = null;
const range = (from: number) => ({ from, to: Math.min(net.head, from + config.chunk - 1) });
function read(from: number) {
  if (ahead?.from === from) { const p = ahead.blocks; ahead = null; return p; }
  ahead = null;
  return core.fetch(from, range(from).to);
}

async function step(): Promise<boolean> {
  if (Date.now() - netAt >= config.pollMs) await refreshNetwork();
  if (core.cursor >= net.head) return false;
  const blocks = await read(core.cursor + 1);
  // Read the next chunk while this one is being written.
  const next = blocks.at(-1)!.number + 1;
  if (next + config.chunk <= net.head) {
    ahead = { from: next, blocks: core.fetch(next, range(next).to) };
    ahead.blocks.catch(() => {});
  }
  if (!(await core.store(blocks))) { ahead = null; await core.reorg(); }
  return true;
}

let started = false, mark = { t: Date.now(), n: 0 }, tokensAt = 0;
while (!stopping) {
  try {
    if (!started) {
      await refreshNetwork();
      await core.checkChain();
      await core.load();
      mark = { t: Date.now(), n: core.cursor };
      started = true;
      log.info("indexer started", { cursor: core.cursor, ...net });
    }
    const moved = await step();
    const folded = await core.applyBalances(net.finalized);
    lastOk = Date.now();
    if (Date.now() - tokensAt > 5000) { tokensAt = Date.now(); await refreshTokens(pool, rpc, net.head, rpc.endpoints[0]!.head >= net.head && rpc.endpoints.length > 1 ? 100 : 15).catch((e) => log.warn("token metadata failed", { error: errText(e) })); }
    if (Date.now() - mark.t > 30_000) {
      const perSecond = ((core.cursor - mark.n) * 1000) / (Date.now() - mark.t);
      log.info("progress", { cursor: core.cursor, head: net.head, behind: net.head - core.cursor, blocksPerSecond: +perSecond.toFixed(1), balances: core.balancesAt, heads: Object.fromEntries(rpc.endpoints.map((e) => [e.name, e.head])) });
      mark = { t: Date.now(), n: core.cursor };
      await core.checkChain();
    }
    if (!moved && !folded) await sleep(config.pollMs);
  } catch (e) {
    ahead = null;
    if (e instanceof ChainResetError) {
      fatal = e.message;
      log.error("stopped: " + e.message);
      while (!stopping) await sleep(1000);   // stay up and unhealthy instead of restart-looping
      break;
    }
    log.error("step failed, retrying", { error: errText(e) });
    started = false;                          // reload state from the database
    await sleep(5000);
  }
}
log.info("indexer stopped", { cursor: core.cursor });
process.exit(0);
