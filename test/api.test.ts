import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";
import { buildApp } from "../src/api/app.ts";
import { refreshTokens } from "../src/indexer/tokens.ts";

const url = process.env.TEST_DATABASE_URL, skip = !url && "TEST_DATABASE_URL not set";
const at = (n: number) => Buffer.from(n.toString(16).padStart(40, "0"), "hex");
async function scratch(schema: string) {
  const pool = new pg.Pool({ connectionString: url, max: 3, options: `-c search_path=${schema}` });
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema}`);
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of (await readdir(dir)).sort()) await pool.query(await readFile(new URL(f, dir), "utf8"));
  return pool;
}

test("odd input is refused, never an internal error", { skip }, async () => {
  const pool = await scratch("api_test"), app = await buildApp(pool);
  await pool.query("INSERT INTO dex_pools (address,factory,token0,token1,decimals0,decimals1,created_block,created_at) VALUES ($1,$1,$1,$1,18,18,1,now())", [at(7)]);
  const pair = "0x" + at(7).toString("hex");
  for (const u of ["/v1/search?q=%00", "/v1/tokens?search=a%00b", "/v1/txs?block=99999999999999999999999", "/v1/txs?block=9223372036854775808", `/v1/qwap/pools/${pair}/candles?before=0000-01-01T00:00:00Z`, "/v1/qwap/pools?offset=99999999999999"]) {
    const r = await app.inject(u);
    assert.equal(r.statusCode, 400, `${u} -> ${r.statusCode}`);
    assert.ok(r.json().error);
  }
  for (const u of ["/v1/search?q=%25", "/v1/search?q=%F0%9F%98%80", "/v1/tokens?search=%5C"]) assert.equal((await app.inject(u)).statusCode, 200, u);
  assert.equal((await app.inject("/wallet/" + pair)).headers.location, "/#/wallet/" + pair);
  assert.equal((await app.inject({ url: "/some-old-page", headers: { accept: "text/html" } })).headers.location, "/");
  for (let i = 0; i < 700; i++) await app.inject({ url: "/v1/blocks/bad", remoteAddress: "203.0.113.9" });
  assert.equal((await app.inject({ url: "/v1/usage", remoteAddress: "203.0.113.9" })).statusCode, 429);
  assert.equal((await app.inject({ url: "/%761/usage", remoteAddress: "203.0.113.9" })).statusCode, 429, "encoding the path is no way around the limit");
  assert.equal((await app.inject({ url: "/", remoteAddress: "203.0.113.9" })).statusCode, 200, "the page still opens for a busy address");
  const lost = await app.inject("/v1/nope");
  assert.deepEqual([lost.statusCode, typeof lost.json().error], [404, "string"]);
  await app.close(); await pool.end();
});

test("a wallet lists every token it holds", { skip }, async () => {
  const pool = await scratch("wallet_test"), app = await buildApp(pool);
  await pool.query("INSERT INTO tokens (address,standard,symbol,decimals,first_block) VALUES ($1,'erc20','OLD',18,1), ($2,'erc20','GONE',18,1)", [at(1), at(2)]);
  await pool.query("INSERT INTO token_balances VALUES ($1,$3,5), ($2,$3,0)", [at(1), at(2), at(9)]);
  const r = (await app.inject(`/v1/addresses/0x${at(9).toString("hex")}/tokens`)).json();
  assert.deepEqual(r.items.map((t: { symbol: string }) => t.symbol), ["OLD"]);
  await app.close(); await pool.end();
});

test("a flood of new tokens doesn't hold back supply refreshes, and popular ones are named first", { skip }, async () => {
  const pool = await scratch("tokens_test");
  await pool.query("INSERT INTO tokens (address,standard,first_block,holder_count) SELECT decode(lpad(to_hex(g),40,'0'),'hex'),'erc20',1,g FROM generate_series(1,200) g");
  await pool.query("INSERT INTO tokens (address,standard,first_block,holder_count,total_supply,meta_at) VALUES ($1,'erc20',1,500,1,now()-interval '1 day')", [at(999)]);
  const rpc = { withBlock: async (_n: number, fn: (e: unknown) => unknown) => fn({ batch: async (c: unknown[]) => c.map(() => ({ result: "0x" + (7).toString(16).padStart(64, "0") })) }) } as never;
  await refreshTokens(pool, rpc, 1, 60);
  assert.equal((await pool.query("SELECT total_supply FROM tokens WHERE address=$1", [at(999)])).rows[0].total_supply, "7");
  assert.deepEqual((await pool.query("SELECT count(*)::int AS n, min(holder_count)::int AS least FROM tokens WHERE meta_at IS NOT NULL")).rows[0], { n: 61, least: 141 });
  await pool.end();
});
