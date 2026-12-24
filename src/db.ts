import pg from "pg";
import { config } from "./config.ts";

export type Db = pg.Pool | pg.PoolClient;
export const makePool = (max: number, options = "") =>
  new pg.Pool({ connectionString: config.databaseUrl, max, options });

export async function tx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const r = await fn(c);
    await c.query("COMMIT");
    c.release();
    return r;
  } catch (e) {
    await c.query("ROLLBACK").then(() => c.release(), (err) => c.release(err));
    throw e;
  }
}

// Column kinds for bulk inserts. Bytes travel as hex strings without 0x.
type Kind = "bytes" | "num" | "int" | "text" | "ts" | "float";
const SQL: Record<Kind, [string, (c: string) => string]> = {
  bytes: ["text", (c) => `decode(x.${c},'hex')`],
  num: ["numeric", (c) => `x.${c}`],
  int: ["bigint", (c) => `x.${c}`],
  text: ["text", (c) => `x.${c}`],
  ts: ["bigint", (c) => `to_timestamp(x.${c})`],
  float: ["double precision", (c) => `x.${c}`],
};

/** One statement per table: rows go over as a single JSON parameter. */
export async function insertRows(c: Db, table: string, cols: Record<string, Kind>, rows: object[], tail = "") {
  if (!rows.length) return;
  const names = Object.keys(cols);
  const types = names.map((n) => `${n} ${SQL[cols[n]!][0]}`).join(",");
  const exprs = names.map((n) => SQL[cols[n]!][1](n)).join(",");
  const json = JSON.stringify(rows, (k, v) =>
    typeof v === "bigint" ? v.toString() : typeof v === "string" && cols[k] === "bytes" && v.startsWith("0x") ? v.slice(2) : v);
  await c.query(`INSERT INTO ${table} (${names.join(",")}) SELECT ${exprs} FROM json_to_recordset($1::json) AS x(${types}) ${tail}`, [json]);
}

export const buf = (hex: string) => Buffer.from(hex.slice(2), "hex");
export const hex = (b: Buffer | null) => (b ? "0x" + b.toString("hex") : null);
