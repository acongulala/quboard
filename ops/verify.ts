// Compares the database with the chain itself, at the exact block the data is valid for.
// Run: docker compose exec indexer node ops/verify.ts
import { qwap } from "../src/config.ts";
import { hex, makePool } from "../src/db.ts";
import { word } from "../src/decode.ts";
import { Endpoint } from "../src/rpc.ts";

const pool = makePool(1, "-c default_transaction_read_only=on");
const rpc = new Endpoint({ name: "public", url: "https://rpc.testnet.qms.finance", rate: 15, parallel: 1 });
let bad = 0;
const check = (what: string, ok: number, total: number, note = "") => { if (ok !== total || !total) bad++; console.log(`${ok === total && total ? "OK  " : "FAIL"} ${what}: ${ok}/${total} ${note}`); };
const c = await pool.connect();
await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ");       // one consistent snapshot
const cur = Object.fromEntries((await c.query("SELECT name, block_number FROM cursors")).rows.map((r) => [r.name, Number(r.block_number)]));
const tag = (n: number) => "0x" + n.toString(16);
const read = async (calls: { to: string; data: string }[], block: number) => {
  const out: unknown[] = [];
  for (let i = 0; i < calls.length; i += 20) out.push(...(await rpc.batch(calls.slice(i, i + 20).map((x) => ({ method: "eth_call", params: [x, tag(block)] })))).map((r) => r.result));
  return out;
};

const gaps = (await c.query("SELECT count(*) n, max(number) m, sum(tx_count) t FROM blocks")).rows[0];
check("no missing blocks", Number(gaps.n), Number(gaps.m) + 1);
const txs = (await c.query("SELECT count(*) n FROM transactions")).rows[0];
check("transactions match block headers", Number(txs.n), Number(gaps.t));

const some = (await c.query("SELECT number, hash, tx_count FROM blocks WHERE tx_count > 0 ORDER BY random() LIMIT 20")).rows;
const chain = (await rpc.calls(some.map((b) => ({ method: "eth_getBlockByNumber", params: [tag(Number(b.number)), false] })))) as { hash: string; transactions: string[] }[];
check("random block hashes and tx counts", some.filter((b, i) => hex(b.hash) === chain[i]!.hash && b.tx_count === chain[i]!.transactions.length).length, some.length);

const pools = (await c.query("SELECT address, reserve0, reserve1 FROM dex_pools ORDER BY tvl_usd DESC NULLS LAST LIMIT 40")).rows;
const res = await read(pools.map((p) => ({ to: hex(p.address)!, data: "0x0902f1ac" })), cur.core!);
check("pool reserves vs getReserves()", pools.filter((p, i) => { const r = res[i] as string; return r && word(r, 0) === BigInt(p.reserve0) && word(r, 1) === BigInt(p.reserve1); }).length, pools.length, `at block ${cur.core}`);
const n = Number(BigInt((await read([{ to: qwap.factory, data: "0x574f2ba3" }], cur.core!))[0] as string));
check("pool count vs allPairsLength()", Number((await c.query("SELECT count(*) n FROM dex_pools")).rows[0].n), n);

const holders = (await c.query(`SELECT token, holder, balance FROM (
  (SELECT b.* FROM token_balances b WHERE token = ANY($1) ORDER BY random() LIMIT 40) UNION (SELECT b.* FROM token_balances b WHERE token = ANY($1) ORDER BY balance DESC LIMIT 20)) s`,
  [[qwap.usdc, qwap.usdt, qwap.wqms, qwap.weth, qwap.wbtc].map((a) => Buffer.from(a.slice(2), "hex"))])).rows;
const bal = await read(holders.map((h) => ({ to: hex(h.token)!, data: "0x70a08231" + hex(h.holder)!.slice(2).padStart(64, "0") })), cur.balances!);
check("balances vs balanceOf()", holders.filter((h, i) => typeof bal[i] === "string" && word(bal[i] as string, 0) === BigInt(h.balance)).length, holders.length, `at block ${cur.balances}`);
await c.query("COMMIT"); c.release(); await pool.end();
process.exit(bad ? 1 : 0);
