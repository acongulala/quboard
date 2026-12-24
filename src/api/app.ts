import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import Fastify, { type FastifyRequest } from "fastify";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { config, coreTokens, qwap } from "../config.ts";
import { buf, hex } from "../db.ts";
import { errText, log } from "../log.ts";
import { docsUi } from "./docs-theme.ts";
import { type Usage, usageReport } from "./usage.ts";

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
type Row = Record<string, any>;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

const ADDRESS = { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" };
const HASH = { type: "string", pattern: "^0x[0-9a-fA-F]{64}$" };
const LIMIT = { type: "integer", minimum: 1, maximum: 100, default: 25 };
const CURSOR = { type: "string", pattern: "^[0-9]{1,15}(-[0-9]{1,9}){0,2}$", description: "`next` from the previous page" };
const TEXT = { type: "string", minLength: 1, pattern: "^[^\\u0000]*$" };
const obj = (properties: Row, required: string[] = []) => ({ type: "object", properties, required });
const doc = (tag: string, summary: string, more: Row = {}) => ({ schema: { tags: [tag], summary, ...more } });

class Problem extends Error { statusCode: number; constructor(code: number, m: string) { super(m); this.statusCode = code; } }

/** Has liquidity worth at least a cent (or of unknown value), or traded in the last 24 hours. */
export const isActivePool = (p: { tvl_usd: number | null; swaps_24h: number; token0: { reserve: string }; token1: { reserve: string } }) =>
  p.swaps_24h > 0 || (p.tvl_usd === null ? Number(p.token0.reserve) > 0 && Number(p.token1.reserve) > 0 : p.tvl_usd >= 0.01);

/** "core": one of QWAP's launch tokens. "lookalike": uses the symbol of one, at another address. */
export function tokenLabel(address: string, symbol: string | null): "core" | "lookalike" | null {
  if (coreTokens.has(address)) return "core";
  const s = symbol?.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
  return s && [...coreTokens.values(), "QMS"].includes(s) ? "lookalike" : null;
}
/** What a search box entry could mean, before looking anything up. */
export function searchKind(q: string): "address" | "hash" | "block" | "text" {
  return /^0x[0-9a-f]{40}$/i.test(q) ? "address" : /^0x[0-9a-f]{64}$/i.test(q) ? "hash" : /^[0-9]{1,15}$/.test(q) ? "block" : "text";
}

export async function buildApp(pool: pg.Pool, usage?: Usage) {
  const app = Fastify({ logger: false, trustProxy: config.trustProxy, routerOptions: { maxParamLength: 100 } });
  const q = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows as Row[];

  // Small in-process cache for the aggregate queries every dashboard visitor triggers.
  const cache = new Map<string, { until: number; value: Promise<unknown> }>();
  const cached = <T>(key: string, seconds: number, fn: () => Promise<T>): Promise<T> => {
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return hit.value as Promise<T>;
    if (cache.size > 2000) cache.clear();
    const value = fn();
    cache.set(key, { until: Date.now() + seconds * 1000, value });
    value.catch(() => cache.delete(key));
    return value;
  };

  await app.register(cors, { origin: true, methods: ["GET"] });
  // Only data requests count. Phone networks put many people behind one address, and page files are cheap to serve.
  await app.register(rateLimit, { max: config.apiRatePerMinute, timeWindow: "1 minute", allowList: (req) => !(req.routeOptions.url ?? "/v1/").startsWith("/v1/") });
  await app.register(swagger, { openapi: {
    openapi: "3.1.0",
    info: { title: "Quboard API", version: "0.1.0", description:
      "Open chain and QWAP data for QMS Testnet (chain ID 19480). Independent community project, not affiliated with QMS Network.\n\n" +
      "- Token amounts are raw integer strings; divide by 10^decimals.\n" +
      "- `*_usd` values are in **testnet USDC**, which has no real value.\n" +
      "- Lists are newest first. Pass `next` back as `before` to page.\n" +
      "- Holder counts and balances cover finalized blocks only." },
    tags: ["Network", "Tokens", "Wallets", "QWAP", "Service"].map((name) => ({ name })),
  } });
  await app.register(swaggerUi, docsUi);

  app.setErrorHandler((e: Error & { statusCode?: number; validation?: unknown; code?: string }, req, reply) => {
    // Class 22 is Postgres refusing a value it can't represent, such as a date in year 0.
    const code = e.validation || /^22...$/.test(e.code ?? "") ? 400 : e.code === "57014" ? 503 : e.statusCode ?? 500;
    if (code >= 500) log.error("request failed", { url: req.url, error: errText(e) });
    reply.code(code).send({ error: code === 503 ? "query took too long" : code >= 500 ? "internal error" : e.validation || !e.code?.startsWith("22") ? e.message : "a value in the request is out of range" });
  });
  // People type or share addresses without the "#": take them to the page they meant.
  app.setNotFoundHandler((req, reply) => {
    const page = /^\/(pools|tokens|wallet|usage|about|(?:pool|token|wallet)\/0x[0-9a-fA-F]{40})\/?(?:\?.*)?$/.exec(req.url);
    if (page && req.method === "GET") return reply.redirect("/#/" + page[1]);
    if (!req.url.startsWith("/v1/") && req.headers.accept?.includes("text/html")) return reply.redirect("/");
    return reply.code(404).send({ error: "not found; see /docs for the list of endpoints" });
  });
  app.addHook("onSend", async (_req, reply) => {
    reply.header("x-content-type-options", "nosniff").header("referrer-policy", "no-referrer").header("x-frame-options", "DENY");
  });

  app.addHook("onResponse", async (req, reply) => {
    if (reply.statusCode < 400 && req.url.startsWith("/v1/")) usage?.record(req.ip, req.headers);
  });

  const parts = (cursor?: string) => (cursor ? cursor.split("-").map(Number) : []);
  const page = <T>(items: T[], limit: number, next: (last: T) => string) => ({ items, next: items.length === limit ? next(items.at(-1)!) : null });
  const Q = <T>(r: FastifyRequest) => r.query as T;
  const P = <T>(r: FastifyRequest) => r.params as T;

  // ---- Network
  const blockJson = (b: Row, finalized: number) => ({
    number: Number(b.number), hash: hex(b.hash), parent_hash: hex(b.parent_hash), timestamp: iso(b.ts), miner: hex(b.miner),
    gas_used: Number(b.gas_used), gas_limit: Number(b.gas_limit), base_fee: b.base_fee, size: b.size, tx_count: b.tx_count, finalized: Number(b.number) <= finalized,
  });
  const txJson = (t: Row) => ({
    hash: hex(t.hash), block: Number(t.block_number), index: t.tx_index, timestamp: iso(t.ts), from: hex(t.from_addr), to: hex(t.to_addr), created_contract: hex(t.created),
    value: t.value, nonce: Number(t.nonce), type: t.type, success: t.status === 1, gas_used: Number(t.gas_used), gas_price: t.gas_price, selector: hex(t.selector),
  });
  const status = () => cached("status", 2, async () => {
    const [r] = await q(`SELECT s.head, s.finalized, s.updated_at, c.block_number AS core, c.updated_at AS core_at, b.block_number AS balances, k.ts AS core_ts
      FROM chain_status s LEFT JOIN cursors c ON c.name='core' LEFT JOIN cursors b ON b.name='balances' LEFT JOIN blocks k ON k.number=c.block_number`);
    const head = n(r?.head) ?? 0, indexed = n(r?.core) ?? -1;
    return { chain_id: config.chainId, head, finalized: n(r?.finalized) ?? 0, indexed, balances_at: n(r?.balances) ?? -1, behind: head - indexed,
      synced: head > 0 && head - indexed <= 10, indexed_time: iso(r?.core_ts ?? null), checked_at: iso(r?.updated_at ?? null) };
  });

  const traders = () => cached("traders", 120, async () => {
    const [r] = await q("SELECT count(DISTINCT trader) AS n FROM dex_swaps WHERE ts > $1::timestamptz - interval '24 hours'", [(await status()).indexed_time]);
    return n(r!.n)!;
  });
  app.get("/v1/stats", doc("Network", "Network and indexing summary"), () => cached("stats", 15, async () => {
    const s = await status();
    // Windows end at the last indexed block, so figures stay meaningful while catching up.
    const [d] = await q(`SELECT count(*) AS blocks, coalesce(sum(tx_count),0) AS txs, extract(epoch FROM max(ts)-min(ts)) AS span FROM blocks WHERE ts > $1::timestamptz - interval '24 hours'`, [s.indexed_time]);
    const [t] = await q("SELECT count(*) AS tokens FROM tokens");
    const [x] = await q("SELECT coalesce(sum(volume_usd),0) AS v, coalesce(sum(swaps),0) AS s FROM dex_candles WHERE bucket > $1::timestamptz - interval '24 hours'", [s.indexed_time]);
    const [p] = await q("SELECT count(*) AS n, coalesce(sum(tvl_usd),0) AS tvl FROM dex_pools");
    return { status: s, last_24h: { blocks: n(d!.blocks), transactions: n(d!.txs), average_block_seconds: Number(d!.blocks) > 1 ? Number(d!.span) / (Number(d!.blocks) - 1) : null },
      tokens: n(t!.tokens), qwap: { pools: n(p!.n), tvl_usd: p!.tvl, volume_24h_usd: x!.v, swaps_24h: n(x!.s), traders_24h: await traders() } };
  }));

  app.get("/v1/stats/history", doc("Network", "Transactions and blocks per hour or day", {
    querystring: obj({ interval: { type: "string", enum: ["1h", "1d"], default: "1h" }, points: { type: "integer", minimum: 1, maximum: 168, default: 48 } }),
  }), (r) => {
    const { interval, points } = Q<{ interval: string; points: number }>(r), step = interval === "1d" ? "1 day" : "1 hour";
    return cached(`hist${interval}${points}`, 60, async () => ({ interval, items: (await q(`
      WITH e AS (SELECT max(ts) AS t FROM blocks)
      SELECT date_bin($1::interval, ts, 'epoch') AS b, count(*) AS blocks, sum(tx_count) AS txs, avg(gas_used::float8/gas_limit) AS fill
      FROM blocks, e WHERE ts >= date_bin($1::interval, e.t, 'epoch') - $1::interval * ($2::int - 1) GROUP BY 1 ORDER BY 1`, [step, points]))
      .map((x) => ({ time: iso(x.b), blocks: n(x.blocks), transactions: n(x.txs), gas_utilization: x.fill })) }));
  });

  app.get("/v1/blocks", doc("Network", "Latest blocks", { querystring: obj({ limit: LIMIT, before: CURSOR }) }), async (r) => {
    const { limit, before } = Q<{ limit: number; before?: string }>(r), s = await status();
    const rows = await q("SELECT * FROM blocks WHERE number < $1 ORDER BY number DESC LIMIT $2", [parts(before)[0] ?? 1e15, limit]);
    return page(rows.map((b) => blockJson(b, s.finalized)), limit, (b) => String(b.number));
  });
  app.get("/v1/blocks/:id", doc("Network", "One block, by number or hash", { params: obj({ id: { type: "string", pattern: "^([0-9]{1,15}|0x[0-9a-fA-F]{64})$" } }) }), async (r) => {
    const { id } = P<{ id: string }>(r);
    const [b] = await q(`SELECT * FROM blocks WHERE ${id.startsWith("0x") ? "hash" : "number"} = $1`, [id.startsWith("0x") ? buf(id) : id]);
    if (!b) throw new Problem(404, "block not found or not indexed yet");
    return blockJson(b, (await status()).finalized);
  });
  app.get("/v1/txs", doc("Network", "Latest transactions, optionally of one block or address", {
    querystring: obj({ limit: LIMIT, before: CURSOR, block: { type: "integer", minimum: 0, maximum: 1e15 }, address: ADDRESS }),
  }), async (r) => {
    const { limit, before, block, address } = Q<{ limit: number; before?: string; block?: number; address?: string }>(r);
    if (block !== undefined && address) throw new Problem(400, "use either block or address");
    const [b = 1e15, i = 0] = parts(before);
    const base = "(block_number, tx_index) < ($1::bigint, $2::int)";
    const one = (extra: string) => `(SELECT * FROM transactions WHERE ${base} ${extra} ORDER BY block_number DESC, tx_index DESC LIMIT $3)`;
    const args: unknown[] = [b, i, limit];
    let src = one("");
    if (block !== undefined) { args.push(block); src = one("AND block_number = $4"); }
    if (address) { args.push(buf(address)); src = `(${one("AND from_addr = $4")} UNION ${one("AND to_addr = $4")})`; }
    const rows = await q(`SELECT t.*, k.ts FROM ${src} t JOIN blocks k ON k.number = t.block_number ORDER BY block_number DESC, tx_index DESC LIMIT $3`, args);
    return page(rows.map(txJson), limit, (t) => `${t.block}-${t.index}`);
  });
  app.get("/v1/txs/:hash", doc("Network", "One transaction with its token transfers and logs", { params: obj({ hash: HASH }) }), async (r) => {
    const [t] = await q("SELECT t.*, k.ts FROM transactions t JOIN blocks k ON k.number=t.block_number WHERE t.hash=$1", [buf(P<{ hash: string }>(r).hash)]);
    if (!t) throw new Problem(404, "transaction not found or not indexed yet");
    const key = [t.block_number, t.tx_index];
    const logs = await q("SELECT * FROM logs WHERE block_number=$1 AND tx_index=$2 ORDER BY log_index", key);
    const moves = await q(`${TRANSFER_SQL} WHERE x.block_number=$1 AND x.tx_index=$2 ORDER BY x.log_index, x.sub_index`, key);
    return { ...txJson(t), transfers: moves.map(transferJson), logs: logs.map((l) => ({ index: l.log_index, address: hex(l.address), topics: [l.topic0, l.topic1, l.topic2, l.topic3].filter(Boolean).map(hex), data: hex(l.data) })) };
  });

  // ---- Tokens
  const TRANSFER_SQL = `SELECT x.*, k.ts, t.hash, m.symbol, m.decimals, m.standard FROM token_transfers x
    JOIN blocks k ON k.number=x.block_number JOIN transactions t ON t.block_number=x.block_number AND t.tx_index=x.tx_index JOIN tokens m ON m.address=x.token`;
  const transferJson = (x: Row) => ({ tx: hex(x.hash), block: Number(x.block_number), log_index: x.log_index, sub_index: x.sub_index, timestamp: iso(x.ts), token: hex(x.token), symbol: x.symbol,
    decimals: x.decimals, standard: x.standard, from: hex(x.from_addr), to: hex(x.to_addr), value: x.value, token_id: x.token_id });
  const tokenJson = (t: Row) => ({ address: hex(t.address), standard: t.standard, name: t.name, symbol: t.symbol, decimals: t.decimals, label: tokenLabel(hex(t.address)!, t.symbol), total_supply: t.total_supply,
    holders: n(t.holder_count), transfers: n(t.transfer_count), first_block: n(t.first_block) });

  /** Price of every token in a QWAP pool, taken from its deepest pool. */
  const prices = () => cached("prices", 10, async () => {
    const out = new Map<string, { price_usd: number; pool: string; pool_tvl_usd: number }>();
    for (const p of await q("SELECT * FROM dex_pools WHERE tvl_usd >= 100 AND decimals0 IS NOT NULL AND decimals1 IS NOT NULL ORDER BY tvl_usd DESC"))
      // Constant-product pools hold equal value on both sides.
      for (const [t, r, d] of [[p.token0, p.reserve0, p.decimals0], [p.token1, p.reserve1, p.decimals1]]) {
        const a = hex(t)!, price = a === qwap.usdc ? 1 : p.tvl_usd / 2 / (Number(r) / 10 ** d);
        if (!out.has(a) && Number.isFinite(price)) out.set(a, { price_usd: price, pool: hex(p.address)!, pool_tvl_usd: p.tvl_usd });
      }
    return out;
  });

  app.get("/v1/tokens", doc("Tokens", "Tokens by number of holders", {
    querystring: obj({ limit: LIMIT, offset: { type: "integer", minimum: 0, maximum: 10000, default: 0 }, search: { ...TEXT, maxLength: 60 }, standard: { type: "string", enum: ["erc20", "erc721", "erc1155"] } }),
  }), async (r) => {
    const { limit, offset, search, standard } = Q<{ limit: number; offset: number; search?: string; standard?: string }>(r);
    const like = search ? "%" + search.replace(/[\\%_]/g, "\\$&") + "%" : null;
    const isAddr = search && /^0x[0-9a-fA-F]{40}$/.test(search);
    const rows = await q(`SELECT * FROM tokens WHERE ($3::text IS NULL OR symbol ILIKE $3 OR name ILIKE $3 OR address = $4) AND ($5::text IS NULL OR standard = $5)
      ORDER BY holder_count DESC, address LIMIT $1 OFFSET $2`, [limit, offset, like, isAddr ? buf(search) : null, standard ?? null]);
    const px = await prices();
    return { items: rows.map((t) => ({ ...tokenJson(t), price_usd: px.get(hex(t.address)!)?.price_usd ?? null })) };
  });
  const one = { params: obj({ address: ADDRESS }) };
  app.get("/v1/tokens/:address", doc("Tokens", "One token with its QWAP price", one), async (r) => {
    const a = P<{ address: string }>(r).address.toLowerCase();
    const [t] = await q("SELECT * FROM tokens WHERE address=$1", [buf(a)]);
    if (!t) throw new Problem(404, "token not found or not indexed yet");
    return { ...tokenJson(t), holders_at_block: (await status()).balances_at, price: (await prices()).get(a) ?? null };
  });
  app.get("/v1/tokens/:address/holders", doc("Tokens", "Largest holders", { ...one, querystring: obj({ limit: LIMIT, offset: { type: "integer", minimum: 0, maximum: 10000, default: 0 } }) }), async (r) => {
    const { limit, offset } = Q<{ limit: number; offset: number }>(r), token = buf(P<{ address: string }>(r).address);
    const rows = await q("SELECT holder, balance FROM token_balances WHERE token=$1 AND balance > 0 ORDER BY balance DESC LIMIT $2 OFFSET $3", [token, limit, offset]);
    return { at_block: (await status()).balances_at, items: rows.map((h) => ({ address: hex(h.holder), balance: h.balance })) };
  });
  const transfers = async (where: (a: string) => string, r: FastifyRequest) => {
    const { limit, before } = Q<{ limit: number; before?: string }>(r), [b = 1e15, l = 0, s = 0] = parts(before);
    const rows = await q(`${TRANSFER_SQL.replace("FROM token_transfers x", `FROM ${where("(block_number, log_index, sub_index) < ($2::bigint, $3::int, $4::int) ORDER BY block_number DESC, log_index DESC, sub_index DESC LIMIT $5")} x`)}
      ORDER BY x.block_number DESC, x.log_index DESC, x.sub_index DESC LIMIT $5`, [buf(P<{ address: string }>(r).address), b, l, s, limit]);
    return page(rows.map(transferJson), limit, (x) => `${x.block}-${x.log_index}-${x.sub_index}`);
  };
  const paged = { ...one, querystring: obj({ limit: LIMIT, before: CURSOR }) };
  app.get("/v1/tokens/:address/transfers", doc("Tokens", "Transfers of one token", paged),
    (r) => transfers((rest) => `(SELECT * FROM token_transfers WHERE token=$1 AND ${rest})`, r));
  app.get("/v1/addresses/:address/transfers", doc("Wallets", "Token transfers in or out of an address", paged),
    (r) => transfers((rest) => `((SELECT * FROM token_transfers WHERE from_addr=$1 AND ${rest}) UNION (SELECT * FROM token_transfers WHERE to_addr=$1 AND ${rest}))`, r));
  // Only a handful of bots have more swaps than this; adding theirs all up would take too long.
  const MOST = 3000;
  app.get("/v1/addresses/:address", doc("Wallets", "What an address has done on QMS", { ...one, description:
    `Counts transactions the address sent, and swaps and liquidity changes on QWAP. Volume, pools and trading days cover its latest ${MOST} swaps; \`qwap.complete\` is false when there are more. Days are UTC.` }), async (r) => {
    const a = P<{ address: string }>(r).address.toLowerCase(), b = buf(a);
    return cached("addr" + a, 20, async () => {
      const [[t], [s], [v], [l], kind] = await Promise.all([
        q(`SELECT coalesce(sum(t.c),0) AS n, count(DISTINCT (k.ts AT TIME ZONE 'UTC')::date) AS days, min(k.ts) AS first, max(k.ts) AS last
          FROM (SELECT block_number, count(*) AS c FROM transactions WHERE from_addr=$1 GROUP BY 1) t JOIN blocks k ON k.number=t.block_number`, [b]),
        q("SELECT count(*) AS n FROM dex_swaps WHERE trader=$1", [b]),
        q("SELECT coalesce(sum(volume_usd),0) AS volume, count(DISTINCT pool) AS pools, count(DISTINCT (ts AT TIME ZONE 'UTC')::date) AS days FROM (SELECT volume_usd, pool, ts FROM dex_swaps WHERE trader=$1 ORDER BY block_number DESC LIMIT $2) x", [b, MOST]),
        q("SELECT count(*) FILTER (WHERE kind='mint') AS added, count(*) FILTER (WHERE kind='burn') AS removed FROM (SELECT kind FROM dex_liquidity WHERE provider=$1 ORDER BY block_number DESC LIMIT $2) x", [b, MOST]),
        q("SELECT EXISTS (SELECT 1 FROM dex_pools WHERE address=$1) AS pool, EXISTS (SELECT 1 FROM tokens WHERE address=$1) AS token", [b]),
      ]);
      return { address: a, is_pool: kind[0]!.pool as boolean, is_token: kind[0]!.token as boolean, transactions: n(t!.n), active_days: n(t!.days), first_active: iso(t!.first), last_active: iso(t!.last),
        qwap: { swaps: n(s!.n), volume_usd: v!.volume as number, pools: n(v!.pools), trading_days: n(v!.days), liquidity_added: n(l!.added), liquidity_removed: n(l!.removed), complete: Number(s!.n) <= MOST } };
    });
  });
  app.get("/v1/addresses/:address/tokens", doc("Wallets", "Token balances of an address", one), async (r) => {
    const px = await prices();
    const rows = await q("SELECT b.balance, t.* FROM token_balances b JOIN tokens t ON t.address=b.token WHERE b.holder=$1 AND b.balance > 0 ORDER BY t.holder_count DESC, t.address LIMIT 500", [buf(P<{ address: string }>(r).address)]);
    const lp = new Map((await poolRows()).map((p) => [p.address, p])); // a pool's own address is also its share token
    return { at_block: (await status()).balances_at, items: rows.map((t) => {
      const price = px.get(hex(t.address)!)?.price_usd ?? null, p = lp.get(hex(t.address)!);
      return { token: hex(t.address), pool: p ? `${p.token0.symbol ?? "?"} / ${p.token1.symbol ?? "?"}` : null, symbol: t.symbol, name: t.name, standard: t.standard, decimals: t.decimals, balance: t.balance, value_usd: price !== null && t.decimals !== null ? (Number(t.balance) / 10 ** t.decimals) * price : null };
    }) };
  });

  // ---- QWAP
  const poolRows = () => cached("pools", 10, async () => {
    const t = (await status()).indexed_time;
    const rows = await q(`SELECT p.*, a.symbol AS s0, a.name AS n0, b.symbol AS s1, b.name AS n1, v.vol, v.swaps, v.open, v.close
      FROM dex_pools p LEFT JOIN tokens a ON a.address=p.token0 LEFT JOIN tokens b ON b.address=p.token1
      LEFT JOIN (SELECT pool, sum(volume_usd) AS vol, sum(swaps) AS swaps, (array_agg(open ORDER BY bucket))[1] AS open, (array_agg(close ORDER BY bucket DESC))[1] AS close
        FROM dex_candles WHERE bucket > $1::timestamptz - interval '24 hours' GROUP BY pool) v ON v.pool=p.address
      ORDER BY p.tvl_usd DESC NULLS LAST, p.created_block`, [t]);
    return rows.map((p) => {
      const u = (r: string, d: number | null) => (d === null ? null : Number(r) / 10 ** d);
      const x = u(p.reserve0, p.decimals0), y = u(p.reserve1, p.decimals1);
      return { address: hex(p.address)!, token0: { address: hex(p.token0), symbol: p.s0, name: p.n0, decimals: p.decimals0, reserve: p.reserve0 }, token1: { address: hex(p.token1), symbol: p.s1, name: p.n1, decimals: p.decimals1, reserve: p.reserve1 },
        price: x && y ? y / x : null, price_change_24h: p.open && p.close ? p.close / p.open - 1 : null, tvl_usd: p.tvl_usd as number | null, volume_24h_usd: (p.vol ?? 0) as number, swaps_24h: Number(p.swaps ?? 0),
        created_block: Number(p.created_block), created_at: iso(p.created_at) };
    });
  });
  app.get("/v1/qwap/pools", doc("QWAP", "Pools by TVL", { description: "`price` is token1 per token0. `active=true` leaves out empty pools: no liquidity and no swaps in 24 hours.",
    querystring: obj({ limit: LIMIT, offset: { type: "integer", minimum: 0, maximum: 1e6, default: 0 }, token: ADDRESS, active: { type: "boolean", default: false } }) }), async (r) => {
    const { limit, offset, token, active } = Q<{ limit: number; offset: number; token?: string; active: boolean }>(r);
    const all = (await poolRows()).filter((p) => (!active || isActivePool(p)) && (!token || [p.token0.address, p.token1.address].includes(token.toLowerCase())));
    return { total: all.length, factory: qwap.factory, router: qwap.router, items: all.slice(offset, offset + limit) };
  });
  const findPool = async (a: string) => {
    const p = (await poolRows()).find((x) => x.address === a.toLowerCase());
    if (!p) throw new Problem(404, "not a QWAP pool, or not indexed yet");
    return p;
  };
  app.get("/v1/qwap/pools/:address", doc("QWAP", "One pool, with its last 24 hours of trading", { ...one,
    description: "Buys and sells are of token0. `fee_apr` is what liquidity providers earned from the 0.3% swap fee in 24 hours, as a yearly rate of TVL." }), async (r) => {
    const p = await findPool(P<{ address: string }>(r).address), t = (await status()).indexed_time;
    const day = await cached("day" + p.address, 30, async () => {
      const [[a], [c]] = await Promise.all([
        q("SELECT count(*) FILTER (WHERE amount0 < 0) AS buys, count(*) FILTER (WHERE amount0 > 0) AS sells, count(DISTINCT trader) AS traders FROM dex_swaps WHERE pool=$1 AND ts > $2::timestamptz - interval '24 hours'", [buf(p.address), t]),
        q(`SELECT max(high) FILTER (WHERE bucket > $2::timestamptz - interval '24 hours') AS high, min(low) FILTER (WHERE bucket > $2::timestamptz - interval '24 hours') AS low,
            (SELECT close FROM dex_candles WHERE pool=$1 AND bucket <= $2::timestamptz - interval '1 hour' ORDER BY bucket DESC LIMIT 1) AS h1,
            (SELECT close FROM dex_candles WHERE pool=$1 AND bucket <= $2::timestamptz - interval '6 hours' ORDER BY bucket DESC LIMIT 1) AS h6
          FROM dex_candles WHERE pool=$1 AND bucket > $2::timestamptz - interval '24 hours'`, [buf(p.address), t])]);
      const move = (from: number | null) => (from && p.price ? p.price / from - 1 : null);
      return { buys: n(a!.buys), sells: n(a!.sells), traders: n(a!.traders), high: c!.high as number | null, low: c!.low as number | null, price_change_1h: move(c!.h1), price_change_6h: move(c!.h6) };
    });
    return { ...p, last_24h: day, fee_apr: p.tvl_usd ? (p.volume_24h_usd * 0.003 * 365) / p.tvl_usd : null };
  });
  app.get("/v1/qwap/pools/:address/candles", doc("QWAP", "Price candles, volume and TVL", { ...one, description: "Prices are token1 per token0. Buckets without trades are omitted.",
    querystring: obj({ interval: { type: "string", enum: ["5m", "1h", "4h", "1d"], default: "1h" }, limit: { type: "integer", minimum: 1, maximum: 1000, default: 168 }, before: { type: "string", format: "date-time" } }),
  }), async (r) => {
    const { interval, limit, before } = Q<{ interval: string; limit: number; before?: string }>(r), p = await findPool(P<{ address: string }>(r).address);
    const step = { "5m": "5 minutes", "1h": "1 hour", "4h": "4 hours", "1d": "1 day" }[interval]!;
    return cached(`c${p.address}${interval}${limit}${before ?? ""}`, 10, async () => ({ pool: p.address, interval, items: (await q(`
      SELECT date_bin($2::interval, bucket, 'epoch') AS b, (array_agg(open ORDER BY bucket))[1] AS o, max(high) AS h, min(low) AS l, (array_agg(close ORDER BY bucket DESC))[1] AS c,
        sum(volume0) AS v0, sum(volume1) AS v1, sum(volume_usd) AS v, sum(swaps) AS s, (array_agg(tvl_usd ORDER BY bucket DESC))[1] AS tvl
      FROM dex_candles WHERE pool=$1 AND ($4::timestamptz IS NULL OR bucket < date_bin($2::interval, $4::timestamptz, 'epoch')) GROUP BY 1 ORDER BY 1 DESC LIMIT $3`,
      [buf(p.address), step, limit, before ?? null])).reverse()
      .map((x) => ({ time: iso(x.b), open: x.o, high: x.h, low: x.l, close: x.c, volume0: x.v0, volume1: x.v1, volume_usd: x.v, swaps: n(x.s), tvl_usd: x.tvl })) }));
  });
  app.get("/v1/qwap/swaps", doc("QWAP", "Latest swaps, optionally of one pool or trader", { description: "Positive amounts go into the pool, negative amounts come out.",
    querystring: obj({ limit: LIMIT, before: CURSOR, pool: ADDRESS, trader: ADDRESS }) }), async (r) => {
    const { limit, before, pool: pa, trader } = Q<{ limit: number; before?: string; pool?: string; trader?: string }>(r), [b = 1e15, l = 0] = parts(before);
    const rows = await q(`SELECT s.*, t.hash FROM (SELECT * FROM dex_swaps WHERE (block_number, log_index) < ($1::bigint,$2::int) AND ($4::bytea IS NULL OR pool=$4) AND ($5::bytea IS NULL OR trader=$5)
      ORDER BY block_number DESC, log_index DESC LIMIT $3) s JOIN transactions t ON t.block_number=s.block_number AND t.tx_index=s.tx_index ORDER BY s.block_number DESC, s.log_index DESC`,
      [b, l, limit, pa ? buf(pa) : null, trader ? buf(trader) : null]);
    const by = new Map((await poolRows()).map((p) => [p.address, p]));
    const side = (t?: { address: string | null; symbol: string | null; decimals: number | null }) => (t ? { address: t.address, symbol: t.symbol, decimals: t.decimals } : null);
    return page(rows.map((s) => ({ tx: hex(s.hash), block: Number(s.block_number), log_index: s.log_index, timestamp: iso(s.ts), pool: hex(s.pool), token0: side(by.get(hex(s.pool)!)?.token0), token1: side(by.get(hex(s.pool)!)?.token1), trader: hex(s.trader), recipient: hex(s.recipient),
      amount0: s.amount0, amount1: s.amount1, price: s.price, volume_usd: s.volume_usd })), limit, (s) => `${s.block}-${s.log_index}`);
  });
  app.get("/v1/qwap/pools/:address/liquidity", doc("QWAP", "Liquidity added to and removed from a pool", paged), async (r) => {
    const { limit, before } = Q<{ limit: number; before?: string }>(r), [b = 1e15, l = 0] = parts(before);
    const rows = await q(`SELECT s.*, t.hash FROM (SELECT * FROM dex_liquidity WHERE pool=$1 AND (block_number, log_index) < ($2::bigint,$3::int) ORDER BY block_number DESC, log_index DESC LIMIT $4) s
      JOIN transactions t ON t.block_number=s.block_number AND t.tx_index=s.tx_index ORDER BY s.block_number DESC, s.log_index DESC`, [buf(P<{ address: string }>(r).address), b, l, limit]);
    return page(rows.map((s) => ({ tx: hex(s.hash), block: Number(s.block_number), log_index: s.log_index, timestamp: iso(s.ts), kind: s.kind, provider: hex(s.provider), amount0: s.amount0, amount1: s.amount1, value_usd: s.value_usd })), limit, (s) => `${s.block}-${s.log_index}`);
  });
  app.get("/v1/qwap/history", doc("QWAP", "Total volume and swaps per hour or day", {
    querystring: obj({ interval: { type: "string", enum: ["1h", "1d"], default: "1h" }, points: { type: "integer", minimum: 1, maximum: 168, default: 48 } }) }), (r) => {
    const { interval, points } = Q<{ interval: string; points: number }>(r), step = interval === "1d" ? "1 day" : "1 hour";
    return cached(`qh${interval}${points}`, 60, async () => ({ interval, items: (await q(`WITH e AS (SELECT max(bucket) AS t FROM dex_candles)
      SELECT date_bin($1::interval, bucket, 'epoch') AS b, sum(volume_usd) AS v, sum(swaps) AS s FROM dex_candles, e WHERE bucket >= date_bin($1::interval, e.t, 'epoch') - $1::interval * ($2::int - 1) GROUP BY 1 ORDER BY 1`, [step, points]))
      .map((x) => ({ time: iso(x.b), volume_usd: x.v, swaps: n(x.s) })) }));
  });
  app.get("/v1/qwap/prices", doc("QWAP", "Price of every token with at least 100 USDC of QWAP liquidity"), async () => ({ unit: "testnet USDC", items: [...(await prices())].map(([token, p]) => ({ token, ...p })) }));

  // ---- Search
  app.get("/v1/search", doc("Network", "Find a wallet, token, pool, transaction or block", { querystring: obj({ q: { ...TEXT, maxLength: 80 } }, ["q"]) }), async (r) => {
    const text = Q<{ q: string }>(r).q.trim(), kind = searchKind(text);
    const token = (t: Row) => ({ kind: "token", id: hex(t.address), title: t.symbol || t.name || hex(t.address), detail: t.name, label: tokenLabel(hex(t.address)!, t.symbol), holders: n(t.holder_count) });
    if (kind === "address") {
      const [[p], [t]] = await Promise.all([q("SELECT 1 FROM dex_pools WHERE address=$1", [buf(text)]), q("SELECT * FROM tokens WHERE address=$1", [buf(text)])]);
      const id = text.toLowerCase();
      return { items: p ? [{ kind: "pool", id }] : t ? [token(t)] : [{ kind: "wallet", id }] };
    }
    if (kind === "hash") {
      const [[t], [b]] = await Promise.all([q("SELECT 1 FROM transactions WHERE hash=$1", [buf(text)]), q("SELECT number FROM blocks WHERE hash=$1", [buf(text)])]);
      return { items: t ? [{ kind: "tx", id: text.toLowerCase() }] : b ? [{ kind: "block", id: String(b.number) }] : [] };
    }
    if (kind === "block") {
      const [b] = await q("SELECT number FROM blocks WHERE number=$1", [text]);
      if (b) return { items: [{ kind: "block", id: String(b.number) }] };
    }
    const rows = text ? await q("SELECT * FROM tokens WHERE symbol ILIKE $1 OR name ILIKE $1 ORDER BY holder_count DESC, address LIMIT 40", ["%" + text.replace(/[\\%_]/g, "\\$&") + "%"]) : [];
    // LP tokens all share one name; the real USDC should come before any copy of it.
    const rank = (x: { label: string | null }) => (x.label === "core" ? 0 : 1);
    return { items: rows.map(token).sort((a, b) => rank(a) - rank(b)).slice(0, 12) };
  });

  // ---- Service
  app.get("/v1/usage", doc("Service", "How many people use Quboard", { description:
    "Estimated from HyperLogLog sketches (about 2% error). One user is one IPv4 address or IPv6 /64 that made a successful request; known bots and this server's own checks are left out. No cookies, and no addresses are stored. Days are UTC." }),
    () => cached("usage", 30, () => usageReport(q)));
  app.get("/health", { ...doc("Service", "Is the data fresh? 503 when the indexer has stopped"), config: { rateLimit: false } }, async (_r, reply) => {
    const s = await status(), age = s.checked_at ? (Date.now() - Date.parse(s.checked_at)) / 1000 : Infinity;
    const ok = age < 180;
    return reply.code(ok ? 200 : 503).send({ ok, ...s });
  });

  await app.register(fastifyStatic, { root: path("../../web"), prefix: "/" });
  await app.register(fastifyStatic, { root: path("../../node_modules/uplot/dist"), prefix: "/vendor/uplot/", decorateReply: false });
  return app;
}
