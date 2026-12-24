import { errText, log, sleep } from "./log.ts";

export interface RpcLog { address: string; topics: string[]; data: string; logIndex: string; transactionIndex: string }
export interface RpcTx { hash: string; from: string; to: string | null; value: string; nonce: string; type: string; input: string; transactionIndex: string }
export interface RpcReceipt { transactionHash: string; blockHash: string; status: string; gasUsed: string; effectiveGasPrice: string; contractAddress: string | null; logs: RpcLog[] }
export interface RpcBlock {
  number: string; hash: string; parentHash: string; timestamp: string; miner: string; gasUsed: string; gasLimit: string;
  baseFeePerGas?: string; size?: string; transactions: RpcTx[];
}
export interface FullBlock { number: number; ts: number; block: RpcBlock; receipts: RpcReceipt[] }
export interface Call { method: string; params: unknown[] }
type Reply = { id: number; result?: unknown; error?: { code: number; message: string } };

/** One JSON-RPC server, with its own request budget that shrinks when it pushes back. */
export class Endpoint {
  readonly name: string;
  readonly url: string;
  readonly parallel: number;
  head = -1;
  finalized = -1;
  downUntil = 0;
  private maxRate: number;
  private rate: number;
  private nextSlot = 0;

  constructor(o: { name: string; url: string; rate: number; parallel: number }) {
    this.name = o.name; this.url = o.url; this.parallel = o.parallel;
    this.maxRate = this.rate = o.rate;
  }

  private async budget(calls: number) {
    const now = Date.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + (calls / this.rate) * 1000;
    if (at > now) await sleep(at - now);
  }

  private slowDown(wait: number) {
    this.rate = Math.max(1, this.rate / 2);
    this.nextSlot = Math.max(this.nextSlot, Date.now() + wait);
    log.warn("rpc is throttling, slowing down", { rpc: this.name, callsPerSecond: this.rate, waitMs: wait });
  }

  async batch(calls: Call[], tries = 5): Promise<Reply[]> {
    const body = JSON.stringify(calls.map((c, id) => ({ jsonrpc: "2.0", id, ...c })));
    for (let i = 1; ; i++) {
      await this.budget(calls.length);
      try {
        const res = await fetch(this.url, {
          method: "POST", body, signal: AbortSignal.timeout(30_000),
          headers: { "content-type": "application/json", "user-agent": "qms-data-indexer" },
        });
        if (res.status === 429) {
          this.slowDown(Math.max(Number(res.headers.get("retry-after") ?? 0) * 1000, 2000 * i));
          throw new Error("HTTP 429");
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const json = (await res.json()) as Reply[] | Reply;
        if (!Array.isArray(json)) throw new Error(json.error?.message ?? "batch reply is not an array");
        const out: Reply[] = [];
        for (const r of json) out[r.id] = r;
        for (let k = 0; k < calls.length; k++) if (!out[k]) throw new Error("batch reply is missing entries");
        if (out.some((r) => r.error && /rate|limit|too many|timeout/i.test(r.error.message))) {
          this.slowDown(2000 * i);
          throw new Error("rate limited inside batch");
        }
        this.rate = Math.min(this.maxRate, this.rate * 1.01);
        return out;
      } catch (e) {
        if (i >= tries) throw new Error(`${this.name}: ${errText(e)}`);
        await sleep(300 * 2 ** i);
      }
    }
  }

  async calls(calls: Call[], tries?: number): Promise<unknown[]> {
    return (await this.batch(calls, tries)).map((r) => {
      if (r.error) throw new Error(`${this.name}: ${r.error.message}`);
      return r.result;
    });
  }

  async refresh() {
    const [head, fin] = (await this.calls([
      { method: "eth_blockNumber", params: [] },
      { method: "eth_getBlockByNumber", params: ["finalized", false] },
    ], 2)) as [string, { number: string } | null];
    this.head = Number(head);
    this.finalized = fin ? Number(fin.number) : 0;
  }

  /** Blocks from..to with receipts. Throws if any block and its receipts disagree. */
  async blocks(from: number, to: number): Promise<FullBlock[]> {
    const PER_REQUEST = 5;
    const starts: number[] = [];
    for (let n = from; n <= to; n += PER_REQUEST) starts.push(n);
    const parts: FullBlock[][] = [];
    let next = 0;
    const worker = async () => {
      while (next < starts.length) {
        const i = next++;
        const a = starts[i]!, b = Math.min(to, a + PER_REQUEST - 1);
        const calls: Call[] = [];
        for (let n = a; n <= b; n++) {
          const h = "0x" + n.toString(16);
          calls.push({ method: "eth_getBlockByNumber", params: [h, true] }, { method: "eth_getBlockReceipts", params: [h] });
        }
        const r = await this.calls(calls);
        const out: FullBlock[] = [];
        for (let k = 0; k < r.length; k += 2) out.push(joinBlock(a + k / 2, r[k] as RpcBlock | null, r[k + 1] as RpcReceipt[] | null));
        parts[i] = out;
      }
    };
    await Promise.all(Array.from({ length: this.parallel }, worker));
    return parts.flat();
  }
}

export function joinBlock(number: number, block: RpcBlock | null, receipts: RpcReceipt[] | null): FullBlock {
  if (!block || !receipts) throw new Error(`block ${number} is not available yet`);
  if (Number(block.number) !== number) throw new Error(`asked for block ${number}, got ${Number(block.number)}`);
  if (receipts.length !== block.transactions.length) throw new Error(`block ${number}: receipt count mismatch`);
  receipts.forEach((r, i) => {
    if (r.blockHash !== block.hash || r.transactionHash !== block.transactions[i]!.hash) throw new Error(`block ${number}: receipts belong to another block`);
  });
  return { number, ts: Number(block.timestamp), block, receipts };
}

/** Prefers the first endpoint that already has the data; falls through to the next. */
export class Rpc {
  readonly endpoints: Endpoint[];
  constructor(list: { name: string; url: string; rate: number; parallel: number }[]) {
    this.endpoints = list.map((e) => new Endpoint(e));
  }

  async refresh(): Promise<{ head: number; finalized: number; rpc: string }> {
    await Promise.all(this.endpoints.map((e) => e.refresh().catch((err) => {
      if (e.head !== -1) log.warn("rpc unreachable", { rpc: e.name, error: errText(err) });
      e.head = e.finalized = -1;
    })));
    const best = this.endpoints.reduce((a, b) => (b.head > a.head + 2 ? b : a));
    if (best.head < 0) throw new Error("no RPC endpoint is reachable");
    return { head: best.head, finalized: best.finalized, rpc: best.name };
  }

  async withBlock<T>(needed: number, fn: (e: Endpoint) => Promise<T>): Promise<T> {
    let last: unknown = new Error(`no RPC endpoint has block ${needed}`);
    for (const e of this.endpoints) {
      if (e.head < needed || e.downUntil > Date.now()) continue;
      try { return await fn(e); } catch (err) {
        last = err;
        e.downUntil = Date.now() + 15_000;
        log.warn("rpc request failed, trying the next endpoint", { rpc: e.name, error: errText(err) });
      }
    }
    throw last;
  }
}
