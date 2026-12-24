import type pg from "pg";
import { hex } from "../db.ts";
import { decodeString, decodeUint } from "../decode.ts";
import type { Rpc } from "../rpc.ts";

const CALLS = { name: "0x06fdde03", symbol: "0x95d89b41", decimals: "0x313ce567", supply: "0x18160ddd" };

/** Name/symbol/decimals once per token; supply again every hour for tokens people hold. */
export async function refreshTokens(pool: pg.Pool, rpc: Rpc, head: number, limit = 15): Promise<number> {
  const { rows } = await pool.query(`SELECT address FROM tokens
    WHERE meta_at IS NULL OR (holder_count > 10 AND meta_at < now() - interval '1 hour')
    ORDER BY meta_at NULLS FIRST LIMIT $1`, [limit]);
  if (!rows.length) return 0;
  const sel = Object.values(CALLS);
  const replies = await rpc.withBlock(head, (e) => e.batch(rows.flatMap((r) => sel.map((data) => ({ method: "eth_call", params: [{ to: hex(r.address), data }, "latest"] })))));
  for (const [i, r] of rows.entries()) {
    const [name, symbol, dec, supply] = sel.map((_, k) => replies[i * sel.length + k]!.result);
    const d = decodeUint(dec);
    await pool.query("UPDATE tokens SET name=coalesce($2,name), symbol=coalesce($3,symbol), decimals=coalesce($4,decimals), total_supply=coalesce($5,total_supply), meta_at=now() WHERE address=$1",
      [r.address, decodeString(name), decodeString(symbol), d !== null && d <= 77n ? Number(d) : null, decodeUint(supply)?.toString() ?? null]);
  }
  return rows.length;
}
