import type pg from "pg";
import { config } from "../config.ts";
import { buf, hex, insertRows, tx, type Db } from "../db.ts";
import { decodeTransfers, ZERO } from "../decode.ts";
import { log } from "../log.ts";
import type { Module } from "../modules/types.ts";
import type { FullBlock, Rpc } from "../rpc.ts";

const PARTITION = 50_000;
export class ChainResetError extends Error {}

export class Core {
  cursor = -1;                      // last stored block
  cursorHash = "";
  balancesAt = -1;                  // last block applied to token_balances
  private partitions = new Set<number>();
  private pool: pg.Pool;
  private rpc: Rpc;
  private modules: Module[];

  constructor(pool: pg.Pool, rpc: Rpc, modules: Module[]) { this.pool = pool; this.rpc = rpc; this.modules = modules; }

  /** Refuses to mix two chains: the testnet may be restarted from a new genesis at any time. */
  async checkChain() {
    const [id, genesis] = (await this.rpc.withBlock(0, (e) => e.calls([
      { method: "eth_chainId", params: [] }, { method: "eth_getBlockByNumber", params: ["0x0", false] },
    ]))) as [string, { hash: string }];
    if (Number(id) !== config.chainId) throw new ChainResetError(`RPC serves chain ${Number(id)}, expected ${config.chainId}`);
    await this.pool.query("INSERT INTO chain_meta (chain_id, genesis_hash) VALUES ($1,$2) ON CONFLICT DO NOTHING", [config.chainId, buf(genesis.hash)]);
    const stored = hex((await this.pool.query("SELECT genesis_hash FROM chain_meta")).rows[0].genesis_hash);
    if (stored !== genesis.hash) throw new ChainResetError(`genesis changed from ${stored} to ${genesis.hash}: the testnet was reset. Existing data is untouched; point DATABASE_URL at a new database.`);
  }

  async load() {
    const { rows } = await this.pool.query("SELECT name, block_number, block_hash FROM cursors");
    this.cursor = -1; this.cursorHash = ""; this.balancesAt = -1;
    for (const r of rows) {
      if (r.name === "core") { this.cursor = Number(r.block_number); this.cursorHash = hex(r.block_hash)!; }
      if (r.name === "balances") this.balancesAt = Number(r.block_number);
    }
    for (const m of this.modules) await m.load(this.pool);
  }

  fetch(from: number, to: number) { return this.rpc.withBlock(to, (e) => e.blocks(from, to)); }

  /** Store a run of blocks. Returns false if they don't extend what we have (a reorg). */
  async store(blocks: FullBlock[]): Promise<boolean> {
    let parent = this.cursorHash;
    for (const b of blocks) {
      if (parent && b.block.parentHash !== parent) {
        if (b === blocks[0]) return false;
        throw new Error(`chain changed while reading block ${b.number}`);
      }
      parent = b.block.hash;
    }
    for (const m of this.modules) await m.prepare(blocks, this.rpc);
    const last = blocks.at(-1)!;
    await tx(this.pool, async (c) => {
      await this.ensurePartitions(c, blocks[0]!.number, last.number);
      await writeCore(c, blocks);
      for (const m of this.modules) await m.apply(c, blocks);
      await setCursor(c, "core", last.number, last.block.hash);
    });
    this.cursor = last.number; this.cursorHash = last.block.hash;
    return true;
  }

  private async ensurePartitions(c: Db, from: number, to: number) {
    for (let p = Math.floor(from / PARTITION); p <= Math.floor(to / PARTITION); p++) {
      if (this.partitions.has(p)) continue;
      await c.query(`CREATE TABLE IF NOT EXISTS logs_p${p} PARTITION OF logs FOR VALUES FROM (${p * PARTITION}) TO (${(p + 1) * PARTITION})`);
      this.partitions.add(p);
    }
  }

  /** Walk back to the last block both sides agree on, then drop everything after it. */
  async reorg() {
    const tip = this.cursor;
    let n = tip - 1, ancestorHash = "";
    for (; n >= 0; n--) {
      const ours = hex((await this.pool.query("SELECT hash FROM blocks WHERE number=$1", [n])).rows[0]?.hash ?? null);
      const [theirs] = (await this.rpc.withBlock(n, (e) => e.calls([{ method: "eth_getBlockByNumber", params: ["0x" + n.toString(16), false] }]))) as [{ hash: string } | null];
      if (theirs && ours === theirs.hash) { ancestorHash = ours; break; }
    }
    await this.rollback(n, ancestorHash);
    log.warn("reorg handled", { oldTip: tip, ancestor: n, depth: tip - n });
  }

  async rollback(ancestor: number, ancestorHash: string) {
    if (ancestor < this.balancesAt) throw new ChainResetError(`reorg to block ${ancestor} goes below finalized block ${this.balancesAt}`);
    const tip = this.cursor;
    await tx(this.pool, async (c) => {
      for (const m of this.modules) await m.rollback(c, ancestor);
      for (const t of ["token_transfers", "logs", "transactions"]) await c.query(`DELETE FROM ${t} WHERE block_number > $1`, [ancestor]);
      await c.query("DELETE FROM blocks WHERE number > $1", [ancestor]);
      await c.query("DELETE FROM tokens WHERE first_block > $1", [ancestor]);
      await c.query("INSERT INTO reorgs (from_block, ancestor) VALUES ($1,$2)", [tip, ancestor]);
      await setCursor(c, "core", ancestor, ancestorHash);
    });
    this.partitions.clear();
    this.cursor = ancestor; this.cursorHash = ancestorHash;
  }

  /** Fold finalized transfers into balances, holder counts and transfer counts. */
  async applyBalances(finalized: number, maxBlocks = 2000): Promise<boolean> {
    const to = Math.min(finalized, this.cursor, this.balancesAt + maxBlocks);
    if (to <= this.balancesAt) return false;
    await tx(this.pool, async (c) => {
      await c.query(`
        WITH moves AS (
          SELECT token, from_addr, to_addr, value FROM token_transfers WHERE block_number > $1 AND block_number <= $2
        ), d AS (
          SELECT token, holder, sum(v) AS v FROM (
            SELECT token, to_addr AS holder, value AS v FROM moves
            UNION ALL SELECT token, from_addr, -value FROM moves) s
          WHERE holder <> $3 GROUP BY token, holder HAVING sum(v) <> 0
        ), old AS (
          SELECT b.token, b.holder, b.balance FROM d JOIN token_balances b USING (token, holder)
        ), up AS (
          INSERT INTO token_balances AS b (token, holder, balance) SELECT token, holder, v FROM d
          ON CONFLICT (token, holder) DO UPDATE SET balance = b.balance + excluded.balance
          RETURNING b.token, b.holder, b.balance
        ), holders AS (
          SELECT up.token, sum((up.balance > 0)::int - (coalesce(old.balance,0) > 0)::int) AS n
          FROM up LEFT JOIN old USING (token, holder) GROUP BY up.token
        ), counts AS (SELECT token, count(*) AS n FROM moves GROUP BY token)
        UPDATE tokens t SET holder_count = t.holder_count + coalesce(h.n,0), transfer_count = t.transfer_count + counts.n
        FROM counts LEFT JOIN holders h USING (token) WHERE t.address = counts.token`, [this.balancesAt, to, buf(ZERO)]);
      await setCursor(c, "balances", to, null);
    });
    this.balancesAt = to;
    return true;
  }
}

const setCursor = (c: Db, name: string, n: number, hash: string | null) => c.query(
  `INSERT INTO cursors (name, block_number, block_hash) VALUES ($1,$2,$3)
   ON CONFLICT (name) DO UPDATE SET block_number=$2, block_hash=$3, updated_at=now()`, [name, n, hash ? buf(hash) : null]);

async function writeCore(c: Db, blocks: FullBlock[]) {
  const rows = { blocks: [] as object[], txs: [] as object[], logs: [] as object[], transfers: [] as object[] };
  const tokens = new Map<string, object>();
  for (const { number: n, ts, block: b, receipts } of blocks) {
    rows.blocks.push({ number: n, hash: b.hash, parent_hash: b.parentHash, ts, miner: b.miner, gas_used: Number(b.gasUsed), gas_limit: Number(b.gasLimit),
      base_fee: b.baseFeePerGas ? BigInt(b.baseFeePerGas) : null, size: b.size ? Number(b.size) : null, tx_count: receipts.length });
    receipts.forEach((r, i) => {
      const t = b.transactions[i]!;
      rows.txs.push({ block_number: n, tx_index: i, hash: t.hash, from_addr: t.from, to_addr: t.to, created: r.contractAddress, value: BigInt(t.value), nonce: BigInt(t.nonce),
        type: Number(t.type), status: Number(r.status), gas_used: Number(r.gasUsed), gas_price: BigInt(r.effectiveGasPrice), selector: t.input.length >= 10 ? t.input.slice(0, 10) : null });
      for (const l of r.logs) {
        const log_index = Number(l.logIndex);
        rows.logs.push({ block_number: n, log_index, tx_index: i, address: l.address, topic0: l.topics[0] ?? null, topic1: l.topics[1] ?? null, topic2: l.topics[2] ?? null, topic3: l.topics[3] ?? null, data: l.data });
        decodeTransfers(l).forEach((m, sub_index) => {
          rows.transfers.push({ block_number: n, log_index, sub_index, tx_index: i, token: l.address, from_addr: m.from, to_addr: m.to, value: m.value, token_id: m.tokenId });
          if (!tokens.has(l.address)) tokens.set(l.address, { address: l.address, standard: m.standard, first_block: n });
        });
      }
    });
  }
  await insertRows(c, "blocks", { number: "int", hash: "bytes", parent_hash: "bytes", ts: "ts", miner: "bytes", gas_used: "int", gas_limit: "int", base_fee: "num", size: "int", tx_count: "int" }, rows.blocks);
  await insertRows(c, "transactions", { block_number: "int", tx_index: "int", hash: "bytes", from_addr: "bytes", to_addr: "bytes", created: "bytes", value: "num", nonce: "int", type: "int", status: "int", gas_used: "int", gas_price: "num", selector: "bytes" }, rows.txs);
  await insertRows(c, "logs", { block_number: "int", log_index: "int", tx_index: "int", address: "bytes", topic0: "bytes", topic1: "bytes", topic2: "bytes", topic3: "bytes", data: "bytes" }, rows.logs);
  await insertRows(c, "tokens", { address: "bytes", standard: "text", first_block: "int" }, [...tokens.values()], "ON CONFLICT (address) DO NOTHING");
  await insertRows(c, "token_transfers", { block_number: "int", log_index: "int", sub_index: "int", tx_index: "int", token: "bytes", from_addr: "bytes", to_addr: "bytes", value: "num", token_id: "num" }, rows.transfers);
}
