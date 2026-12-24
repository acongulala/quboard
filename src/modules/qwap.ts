import { qwap } from "../config.ts";
import { buf, hex, insertRows, type Db } from "../db.ts";
import { addr, decodeUint, word } from "../decode.ts";
import type { FullBlock, Rpc } from "../rpc.ts";
import type { Module } from "./types.ts";

export const QTOPIC = {
  pairCreated: "0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9",
  sync: "0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1",
  swap: "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822",
  mint: "0x4c209b5fc8ad50758f13e2e1088ba56a560dff690a1c6fef26394f4c03821c4f",
  burn: "0xdccd412f0b1252819cb1fd330b93224ca42612892bb3f4f789976e6d81936496",
};

export interface Pool { address: string; token0: string; token1: string; dec0: number | null; dec1: number | null; r0: bigint; r1: bigint }
const units = (raw: bigint, dec: number) => Number(raw) / 10 ** dec;
const finite = (n: number | null) => (n !== null && Number.isFinite(n) ? n : null);

/**
 * Values are in testnet USDC. Only the five tokens QWAP launched with are trusted to carry
 * a price, so a self-minted token can never inflate volume or TVL: it is worth what the
 * trusted side of its pool is worth.
 */
export class Pricing {
  readonly pools = new Map<string, Pool>();
  private byPair = new Map<string, Pool>();

  add(p: Pool) {
    this.pools.set(p.address, p);
    this.byPair.set(p.token0 + p.token1, p);
    this.byPair.set(p.token1 + p.token0, p);
  }
  clear() { this.pools.clear(); this.byPair.clear(); }

  /** How much `quote` one `base` buys at the pool's current reserves. */
  private spot(base: string, quote: string): number | null {
    const p = this.byPair.get(base + quote);
    if (!p || !p.r0 || !p.r1 || p.dec0 === null || p.dec1 === null) return null;
    const x = units(p.r1, p.dec1) / units(p.r0, p.dec0);
    return p.token0 === base ? x : 1 / x;
  }

  trusted(token: string): number | null {
    if (token === qwap.usdc) return 1;
    if (token === qwap.usdt || token === qwap.wqms) return this.spot(token, qwap.usdc);
    if (token === qwap.weth || token === qwap.wbtc) {
      const q = this.spot(token, qwap.wqms), w = this.trusted(qwap.wqms);
      return q !== null && w !== null ? q * w : null;
    }
    return null;
  }

  price(p: Pool): number | null {
    if (!p.r0 || !p.r1 || p.dec0 === null || p.dec1 === null) return null;
    return finite(units(p.r1, p.dec1) / units(p.r0, p.dec0));
  }

  private sides(p: Pool, a0: bigint, a1: bigint): [number | null, number | null] {
    const v = (t: string, a: bigint, d: number | null) => {
      const usd = this.trusted(t);
      return usd !== null && d !== null ? units(a, d) * usd : null;
    };
    return [v(p.token0, a0, p.dec0), v(p.token1, a1, p.dec1)];
  }
  /** Value of a trade: one side of it, or the mean when both sides are priced. */
  tradeUsd(p: Pool, a0: bigint, a1: bigint): number | null {
    const [x, y] = this.sides(p, a0, a1);
    return finite(x !== null && y !== null ? (x + y) / 2 : x ?? y);
  }
  /** Value of both sides together; an unpriced side counts the same as the priced one. */
  bothUsd(p: Pool, a0: bigint, a1: bigint): number | null {
    const [x, y] = this.sides(p, a0, a1);
    if (x === null && y === null) return null;
    return finite((x ?? y!) + (y ?? x!));
  }
}

const abs = (n: bigint) => (n < 0n ? -n : n);
const CANDLES = `
  INSERT INTO dex_candles (pool,bucket,open,high,low,close,volume0,volume1,volume_usd,swaps,tvl_usd)
  SELECT pool, date_bin('5 minutes', ts, 'epoch') b,
    (array_agg(price ORDER BY block_number, log_index))[1], max(price), min(price),
    (array_agg(price ORDER BY block_number DESC, log_index DESC))[1],
    sum(abs(amount0)), sum(abs(amount1)), coalesce(sum(volume_usd),0), count(*),
    (array_agg(tvl_usd ORDER BY block_number DESC, log_index DESC))[1]
  FROM dex_swaps WHERE ts >= date_bin('5 minutes', to_timestamp($1), 'epoch') GROUP BY pool, b`;

/** Rebuild every 5 minute bucket from the one containing `ts` onwards. Always runs at the tip. */
async function rebuildCandles(db: Db, ts: number) {
  await db.query("DELETE FROM dex_candles WHERE bucket >= date_bin('5 minutes', to_timestamp($1), 'epoch')", [ts]);
  await db.query(CANDLES, [ts]);
}

export class Qwap implements Module {
  name = "qwap";
  readonly pricing = new Pricing();
  private decimals = new Map<string, number | null>();

  async load(db: Db) {
    this.pricing.clear();
    const { rows } = await db.query("SELECT address,token0,token1,decimals0,decimals1,reserve0,reserve1 FROM dex_pools");
    for (const r of rows)
      this.pricing.add({ address: hex(r.address)!, token0: hex(r.token0)!, token1: hex(r.token1)!, dec0: r.decimals0, dec1: r.decimals1, r0: BigInt(r.reserve0), r1: BigInt(r.reserve1) });
  }

  async prepare(blocks: FullBlock[], rpc: Rpc) {
    const need = new Set<string>();
    for (const b of blocks) for (const r of b.receipts) for (const l of r.logs)
      if (l.address === qwap.factory && l.topics[0] === QTOPIC.pairCreated)
        for (const t of [addr(l.topics[1]!), addr(l.topics[2]!)]) if (!this.decimals.has(t)) need.add(t);
    if (!need.size) return;
    const list = [...need], last = blocks.at(-1)!.number;
    const replies = await rpc.withBlock(last, (e) => e.batch(list.map((to) => ({ method: "eth_call", params: [{ to, data: "0x313ce567" }, "latest"] }))));
    list.forEach((t, i) => {
      const d = decodeUint(replies[i]!.result);
      this.decimals.set(t, d !== null && d <= 77n ? Number(d) : null);
    });
  }

  async apply(db: Db, blocks: FullBlock[]) {
    const created: object[] = [], swaps: object[] = [], liquidity: object[] = [];
    const touched = new Set<Pool>();
    for (const b of blocks) b.receipts.forEach((r, txIndex) => {
      for (const l of r.logs) {
        const t0 = l.topics[0];
        if (l.address === qwap.factory && t0 === QTOPIC.pairCreated) {
          const token0 = addr(l.topics[1]!), token1 = addr(l.topics[2]!), address = "0x" + l.data.slice(26, 66);
          const p: Pool = { address, token0, token1, dec0: this.decimals.get(token0) ?? null, dec1: this.decimals.get(token1) ?? null, r0: 0n, r1: 0n };
          this.pricing.add(p);
          created.push({ address, factory: qwap.factory, token0, token1, decimals0: p.dec0, decimals1: p.dec1, created_block: b.number, created_at: b.ts });
          continue;
        }
        const p = this.pricing.pools.get(l.address);
        if (!p) continue;
        const base = { block_number: b.number, log_index: Number(l.logIndex), tx_index: txIndex, ts: b.ts, pool: p.address };
        const sender = b.block.transactions[txIndex]!.from;
        if (t0 === QTOPIC.sync) {
          // Emitted right before Swap/Mint/Burn, so reserves are already current for those.
          p.r0 = word(l.data, 0); p.r1 = word(l.data, 1);
          touched.add(p);
        } else if (t0 === QTOPIC.swap) {
          const amount0 = word(l.data, 0) - word(l.data, 2), amount1 = word(l.data, 1) - word(l.data, 3);
          swaps.push({ ...base, trader: sender, recipient: addr(l.topics[2]!), amount0, amount1, price: this.pricing.price(p),
            volume_usd: this.pricing.tradeUsd(p, abs(amount0), abs(amount1)), tvl_usd: this.pricing.bothUsd(p, p.r0, p.r1) });
        } else if (t0 === QTOPIC.mint || t0 === QTOPIC.burn) {
          const amount0 = word(l.data, 0), amount1 = word(l.data, 1);
          liquidity.push({ ...base, provider: sender, kind: t0 === QTOPIC.mint ? "mint" : "burn", amount0, amount1, value_usd: this.pricing.bothUsd(p, amount0, amount1) });
        }
      }
    });
    await insertRows(db, "dex_pools", { address: "bytes", factory: "bytes", token0: "bytes", token1: "bytes", decimals0: "int", decimals1: "int", created_block: "int", created_at: "ts" }, created);
    await insertRows(db, "dex_swaps", { block_number: "int", log_index: "int", tx_index: "int", ts: "ts", pool: "bytes", trader: "bytes", recipient: "bytes", amount0: "num", amount1: "num", price: "float", volume_usd: "float", tvl_usd: "float" }, swaps);
    await insertRows(db, "dex_liquidity", { block_number: "int", log_index: "int", tx_index: "int", ts: "ts", pool: "bytes", provider: "bytes", kind: "text", amount0: "num", amount1: "num", value_usd: "float" }, liquidity);
    if (touched.size) await this.saveReserves(db);
    if (swaps.length) await rebuildCandles(db, blocks[0]!.ts);
  }

  /** Every pool, because one anchor price moving changes the TVL of all pools quoted in it. */
  private async saveReserves(db: Db) {
    const rows = [...this.pricing.pools.values()].map((p) => ({ a: p.address.slice(2), r0: p.r0.toString(), r1: p.r1.toString(), tvl: this.pricing.bothUsd(p, p.r0, p.r1) }));
    await db.query(`UPDATE dex_pools p SET reserve0=x.r0, reserve1=x.r1, tvl_usd=x.tvl
      FROM json_to_recordset($1::json) AS x(a text, r0 numeric, r1 numeric, tvl double precision)
      WHERE p.address=decode(x.a,'hex') AND (p.reserve0,p.reserve1,p.tvl_usd) IS DISTINCT FROM (x.r0,x.r1,x.tvl)`, [JSON.stringify(rows)]);
  }

  async rollback(db: Db, ancestor: number) {
    const dirty = (await db.query("SELECT DISTINCT address FROM logs WHERE block_number > $1 AND topic0 = $2 AND address IN (SELECT address FROM dex_pools)", [ancestor, buf(QTOPIC.sync)])).rows;
    for (const t of ["dex_swaps", "dex_liquidity"]) await db.query(`DELETE FROM ${t} WHERE block_number > $1`, [ancestor]);
    await db.query("DELETE FROM dex_pools WHERE created_block > $1", [ancestor]);
    for (const { address } of dirty) {
      const { rows } = await db.query("SELECT data FROM logs WHERE address=$1 AND topic0=$2 AND block_number <= $3 ORDER BY block_number DESC, log_index DESC LIMIT 1", [address, buf(QTOPIC.sync), ancestor]);
      const data = rows[0] ? hex(rows[0].data)! : "0x" + "0".repeat(128);
      await db.query("UPDATE dex_pools SET reserve0=$2, reserve1=$3 WHERE address=$1", [address, word(data, 0).toString(), word(data, 1).toString()]);
    }
    const { rows } = await db.query("SELECT extract(epoch FROM ts)::bigint AS ts FROM blocks WHERE number=$1", [ancestor]);
    if (rows[0]) await rebuildCandles(db, Number(rows[0].ts));
    await this.load(db);
    await this.saveReserves(db);
  }
}
