import { qwap } from "./config.ts";
import type { RpcLog } from "./rpc.ts";

export const TOPIC = {
  transfer: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
  transferSingle: "0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62",
  transferBatch: "0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb",
  deposit: "0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c",
  withdrawal: "0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65",
};
export const ZERO = "0x" + "0".repeat(40);

export const addr = (word: string) => "0x" + word.slice(-40);
export const word = (data: string, i: number) => {
  const s = data.slice(2 + i * 64, 2 + (i + 1) * 64);
  if (s.length !== 64) throw new Error("short data");
  return BigInt("0x" + s);
};

export interface Transfer { standard: "erc20" | "erc721" | "erc1155"; from: string; to: string; value: bigint; tokenId: bigint | null }

/** Token movements in one log; [] for anything that is not a well-formed transfer event. */
export function decodeTransfers(l: RpcLog): Transfer[] {
  const t = l.topics;
  try {
    if (t[0] === TOPIC.transfer) {
      if (t.length === 3 && l.data.length === 66) return [{ standard: "erc20", from: addr(t[1]!), to: addr(t[2]!), value: word(l.data, 0), tokenId: null }];
      if (t.length === 4) return [{ standard: "erc721", from: addr(t[1]!), to: addr(t[2]!), value: 1n, tokenId: BigInt(t[3]!) }];
      return [];
    }
    // WQMS follows WETH9: wrapping and unwrapping change balances without a Transfer event.
    if (l.address === qwap.wqms && t.length === 2) {
      if (t[0] === TOPIC.deposit) return [{ standard: "erc20", from: ZERO, to: addr(t[1]!), value: word(l.data, 0), tokenId: null }];
      if (t[0] === TOPIC.withdrawal) return [{ standard: "erc20", from: addr(t[1]!), to: ZERO, value: word(l.data, 0), tokenId: null }];
    }
    if (t.length !== 4) return [];
    const from = addr(t[2]!), to = addr(t[3]!);
    if (t[0] === TOPIC.transferSingle) return [{ standard: "erc1155", from, to, tokenId: word(l.data, 0), value: word(l.data, 1) }];
    if (t[0] === TOPIC.transferBatch) {
      const a = Number(word(l.data, 0)) / 32, b = Number(word(l.data, 1)) / 32;
      const n = Number(word(l.data, a));
      if (n !== Number(word(l.data, b)) || n > 10_000) return [];
      return Array.from({ length: n }, (_, i) => ({ standard: "erc1155" as const, from, to, tokenId: word(l.data, a + 1 + i), value: word(l.data, b + 1 + i) }));
    }
  } catch { /* malformed event from a non-standard contract */ }
  return [];
}

/** ABI string, or the bytes32 some old tokens return. Strips characters Postgres or a page can't show. */
export function decodeString(hex: unknown): string | null {
  if (typeof hex !== "string" || hex.length < 66) return null;
  const b = Buffer.from(hex.slice(2), "hex");
  let s = b.subarray(0, 32);
  if (b.length >= 64 && b.readUInt32BE(28) === 32) s = b.subarray(64, 64 + Math.min(b.readUInt32BE(60), 256));
  return s.toString("utf8").replace(/[\p{Cc}\p{Cf}\uFFFD]/gu, "").trim().slice(0, 100) || null;
}
export function decodeUint(hex: unknown): bigint | null {
  return typeof hex === "string" && hex.length >= 66 ? BigInt(hex.slice(0, 66)) : null;
}
