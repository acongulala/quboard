// Runs against a scratch database: set TEST_DATABASE_URL. Never point it at real data.
import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import { qwap } from "../src/config.ts";
import { Core } from "../src/indexer/core.ts";
import { TOPIC } from "../src/decode.ts";
import { QTOPIC, Qwap } from "../src/modules/qwap.ts";
import type { FullBlock, RpcLog } from "../src/rpc.ts";

const url = process.env.TEST_DATABASE_URL;
const w = (n: bigint | number) => BigInt(n).toString(16).padStart(64, "0");
const pad = (a: string) => "0x" + a.slice(2).padStart(64, "0");
const alice = "0x" + "a".repeat(40), bob = "0x" + "b".repeat(40), pair = "0x" + "c".repeat(40), zero = "0x" + "0".repeat(40);
const E18 = 10n ** 18n, E6 = 10n ** 6n;
type L = Pick<RpcLog, "address" | "topics" | "data">;
const transfer = (from: string, to: string, v: bigint): L => ({ address: qwap.usdc, topics: [TOPIC.transfer, pad(from), pad(to)], data: "0x" + w(v) });
const sync = (r0: bigint, r1: bigint): L => ({ address: pair, topics: [QTOPIC.sync], data: "0x" + w(r0) + w(r1) });
const swap = (i0: bigint, o1: bigint): L => ({ address: pair, topics: [QTOPIC.swap, pad(qwap.router), pad(alice)], data: "0x" + w(i0) + w(0) + w(0) + w(o1) });

function block(n: number, fork: string, parentFork: string, logs: L[]): FullBlock {
  const h = (k: number, f: string) => "0x" + (f + Math.max(k, 0).toString(16).padStart(4, "0")).padStart(64, "0");
  const hash = h(n, fork), txHash = "0x" + (fork + "ee" + n.toString(16).padStart(4, "0")).padStart(64, "0");
  return { number: n, ts: 1_800_000_000 + n * 10, block: { number: "0x" + n.toString(16), hash, parentHash: h(n - 1, parentFork), timestamp: "0x1", miner: bob, gasUsed: "0x1", gasLimit: "0x2", baseFeePerGas: "0x7",
    transactions: [{ hash: txHash, from: alice, to: pair, value: "0x0", nonce: "0x0", type: "0x2", input: "0x38ed1739", transactionIndex: "0x0" }] },
    receipts: [{ transactionHash: txHash, blockHash: hash, status: "0x1", gasUsed: "0x1", effectiveGasPrice: "0x1", contractAddress: null, logs: logs.map((l, i) => ({ ...l, logIndex: "0x" + i.toString(16), transactionIndex: "0x0" })) }] };
}

test("a reorg leaves the same database as never having seen the old fork", { skip: !url && "TEST_DATABASE_URL not set" }, async () => {
  const pool = new pg.Pool({ connectionString: url, max: 3 });
  const base = [
    block(0, "aa", "aa", []),
    block(1, "aa", "aa", [{ address: qwap.factory, topics: [QTOPIC.pairCreated, pad(qwap.wqms), pad(qwap.usdc)], data: "0x" + pad(pair).slice(2) + w(1) }, transfer(zero, alice, 1000n * E6)]),
    block(2, "aa", "aa", [sync(1000n * E18, 500n * E6), { address: pair, topics: [QTOPIC.mint, pad(qwap.router)], data: "0x" + w(1000n * E18) + w(500n * E6) }]),
    block(3, "aa", "aa", [transfer(alice, bob, 100n * E6), sync(1100n * E18, 455n * E6), swap(100n * E18, 45n * E6)]),
  ];
  const old = [block(4, "bb", "aa", [transfer(alice, bob, 900n * E6), sync(9000n * E18, 60n * E6), swap(7900n * E18, 395n * E6)]), block(5, "bb", "bb", [])];
  const good = [block(4, "cc", "aa", [transfer(bob, alice, 100n * E6), sync(1200n * E18, 418n * E6), swap(100n * E18, 37n * E6)]), block(5, "cc", "cc", []), block(6, "cc", "cc", [])];
  const canonical = [...base, ...good];
  const rpc = { withBlock: async (_n: number, fn: (e: unknown) => unknown) => fn({
    batch: async (c: { params: [{ to: string }] }[]) => c.map((x) => ({ result: "0x" + w(x.params[0].to === qwap.usdc ? 6 : 18) })),
    calls: async (c: { params: [string] }[]) => c.map((x) => ({ hash: canonical[Number(x.params[0])]!.block.hash })),
  }) } as never;
  const TABLES = ["blocks", "transactions", "logs", "token_transfers", "tokens", "token_balances", "dex_pools", "dex_swaps", "dex_liquidity", "dex_candles"];
  const run = async (withFork: boolean) => {
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    const { readFile } = await import("node:fs/promises");
    for (const f of ["001_core.sql", "002_qwap.sql"]) await pool.query(await readFile(new URL("../migrations/" + f, import.meta.url), "utf8"));
    const core = new Core(pool, rpc, [new Qwap()]);
    await core.load();
    assert.equal(await core.store(base), true);
    await core.applyBalances(3);
    if (withFork) {
      assert.equal(await core.store(old), true);
      assert.equal(await core.store([good[2]!]), false);
      await core.reorg();
      assert.equal(core.cursor, 3);
    }
    assert.equal(await core.store(good), true);
    await core.applyBalances(6);
    const out: Record<string, unknown> = {};
    for (const t of TABLES) out[t] = (await pool.query(`SELECT to_jsonb(x) j FROM ${t} x ORDER BY to_jsonb(x)::text`)).rows;
    return out;
  };
  try {
    const clean = await run(false), forked = await run(true);
    assert.deepEqual(forked, clean);
    assert.equal((clean.dex_swaps as unknown[]).length, 2);
    const { rows } = await pool.query("SELECT holder_count, transfer_count FROM tokens");
    assert.deepEqual(rows, [{ holder_count: "1", transfer_count: "3" }]);
    const p = (await pool.query("SELECT tvl_usd, reserve1 FROM dex_pools")).rows[0];
    assert.equal(p.reserve1, (418n * E6).toString());
    assert.ok(Math.abs(p.tvl_usd - 836) < 1e-6);
  } finally { await pool.end(); }
});
