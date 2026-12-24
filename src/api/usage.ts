import { createHash } from "node:crypto";
import { BlockList, isIP } from "node:net";
import type { IncomingHttpHeaders } from "node:http";
import type pg from "pg";
import { tx } from "../db.ts";

/** HyperLogLog with 4096 one-byte registers: about 2% error, and exact enough to trust when counts are small. */
const SIZE = 4096;
export const emptySketch = () => Buffer.alloc(SIZE);
export function add(sketch: Buffer, key: string) {
  const h = createHash("sha256").update(key).digest();
  const slot = h.readUInt16BE(0) >> 4, rank = Math.clz32(h.readUInt32BE(4)) + 1;
  if (rank > sketch[slot]!) sketch[slot] = rank;
}
export function merge(into: Buffer, from: Buffer) {
  for (let i = 0; i < SIZE; i++) if (from[i]! > into[i]!) into[i] = from[i]!;
  return into;
}
export function estimate(sketch: Buffer) {
  let sum = 0, zeros = 0;
  for (const r of sketch) { sum += 2 ** -r; if (!r) zeros++; }
  const raw = ((0.7213 / (1 + 1.079 / SIZE)) * SIZE * SIZE) / sum;
  return Math.round(raw <= 2.5 * SIZE && zeros ? SIZE * Math.log(SIZE / zeros) : raw);
}

const internal = new BlockList();
for (const [net, bits] of [["10.0.0.0", 8], ["127.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["169.254.0.0", 16]] as const) internal.addSubnet(net, bits);
const BOTS = /bot|crawl|spider|slurp|preview|scan|headless|monitor|uptime/i;

/** The network a visitor counts as: an IPv4 address or an IPv6 /64. Null for this server's own traffic. */
export function network(ip: string): string | null {
  const v4 = ip.replace(/^::ffff:/i, "");
  if (isIP(v4) === 4) return internal.check(v4) ? null : v4;
  if (isIP(ip) !== 6 || /^(::1$|f[cd]|fe[89ab])/i.test(ip)) return null;
  const [head = "", tail] = ip.split("::"), left = head ? head.split(":") : [], right = tail ? tail.split(":") : [];
  const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return full.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(":");
}

export type Kind = "dashboard" | "api";
/** Browsers mark requests made by our own pages, so crawlers that only fetch the HTML are never counted. */
export function classify(h: IncomingHttpHeaders): Kind | null {
  const agent = h["user-agent"];
  if (!agent || BOTS.test(agent)) return null;
  return h["sec-fetch-site"] === "same-origin" ? "dashboard" : "api";
}

const today = () => new Date().toISOString().slice(0, 10);

export class Usage {
  private pool: pg.Pool;
  private salt = "";
  private pending = new Map<string, { day: string; kind: Kind; requests: number; sketch: Buffer }>();
  constructor(pool: pg.Pool) { this.pool = pool; }

  async load() { this.salt = (await this.pool.query("SELECT salt FROM usage_salt")).rows[0].salt; }

  record(ip: string, headers: IncomingHttpHeaders) {
    const kind = classify(headers), net = network(ip);
    if (!kind || !net) return;
    const day = today(), key = day + kind;
    let p = this.pending.get(key);
    if (!p) this.pending.set(key, (p = { day, kind, requests: 0, sketch: emptySketch() }));
    p.requests++;
    add(p.sketch, this.salt + net);
  }

  async flush() {
    for (const [key, p] of [...this.pending]) {
      this.pending.delete(key);
      try {
        await tx(this.pool, async (c) => {
          await c.query("INSERT INTO usage_daily (day, kind, sketch) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [p.day, p.kind, emptySketch()]);
          const { rows } = await c.query("SELECT sketch FROM usage_daily WHERE day=$1 AND kind=$2 FOR UPDATE", [p.day, p.kind]);
          await c.query("UPDATE usage_daily SET requests = requests + $3, sketch = $4 WHERE day=$1 AND kind=$2", [p.day, p.kind, p.requests, merge(rows[0].sketch, p.sketch)]);
        });
      } catch (e) {
        // Keep the counts for the next attempt.
        const now = this.pending.get(key);
        if (now) { now.requests += p.requests; merge(now.sketch, p.sketch); } else this.pending.set(key, p);
        throw e;
      }
    }
  }
}

export async function usageReport(q: (sql: string, args?: unknown[]) => Promise<Record<string, any>[]>) {
  const rows = await q("SELECT day::text AS day, kind, requests, sketch, (SELECT min(day)::text FROM usage_daily) AS since FROM usage_daily WHERE day > $1::date - 30 ORDER BY day", [today()]);
  const unique = (r: typeof rows) => estimate(r.reduce<Buffer>((s, x) => merge(s, x.sketch), emptySketch()));
  const only = (r: typeof rows, kind: Kind) => r.filter((x) => x.kind === kind);
  return {
    since: (rows[0]?.since ?? null) as string | null,
    last_30d: { active_users: unique(rows), dashboard_visitors: unique(only(rows, "dashboard")), api_clients: unique(only(rows, "api")),
      api_requests: only(rows, "api").reduce((n, x) => n + Number(x.requests), 0) },
    days: [...new Set(rows.map((r) => r.day as string))].map((day) => {
      const d = rows.filter((r) => r.day === day);
      return { time: day + "T00:00:00.000Z", active_users: unique(d), dashboard_visitors: unique(only(d, "dashboard")), api_clients: unique(only(d, "api")),
        api_requests: only(d, "api").reduce((n, x) => n + Number(x.requests), 0) };
    }),
  };
}
