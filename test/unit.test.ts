import assert from "node:assert/strict";
import { test } from "node:test";
import { qwap } from "../src/config.ts";
import { decodeString, decodeTransfers, TOPIC, ZERO } from "../src/decode.ts";
import { Pricing, type Pool } from "../src/modules/qwap.ts";
import { joinBlock } from "../src/rpc.ts";

const w = (n: bigint | number) => BigInt(n).toString(16).padStart(64, "0");
const a = (c: string) => "0x" + c.repeat(40);
const topic = (c: string) => "0x" + "0".repeat(24) + c.repeat(40);
const mk = (topics: string[], data: string) => decodeTransfers({ address: a("1"), topics, data, logIndex: "0x0", transactionIndex: "0x0" });

test("erc20, erc721 and erc1155 transfers", () => {
  assert.deepEqual(mk([TOPIC.transfer, topic("a"), topic("b")], "0x" + w(5)), [{ standard: "erc20", from: a("a"), to: a("b"), value: 5n, tokenId: null }]);
  assert.equal(mk([TOPIC.transfer, topic("a"), topic("b"), "0x" + w(9)], "0x")[0]!.tokenId, 9n);
  const batch = mk([TOPIC.transferBatch, topic("c"), topic("a"), topic("b")], "0x" + [64, 160, 2, 7, 8, 2, 70, 80].map(w).join(""));
  assert.deepEqual(batch.map((t) => [t.tokenId, t.value]), [[7n, 70n], [8n, 80n]]);
});
test("wrapping QMS mints and burns WQMS, but only on the real WQMS contract", () => {
  const log = (address: string, t: string) => decodeTransfers({ address, topics: [t, topic("a")], data: "0x" + w(5), logIndex: "0x0", transactionIndex: "0x0" });
  assert.deepEqual(log(qwap.wqms, TOPIC.deposit).map((x) => [x.from, x.to, x.value]), [[ZERO, a("a"), 5n]]);
  assert.deepEqual(log(qwap.wqms, TOPIC.withdrawal).map((x) => [x.from, x.to, x.value]), [[a("a"), ZERO, 5n]]);
  assert.deepEqual(log(a("9"), TOPIC.deposit), []);
});
test("malformed events are ignored", () => {
  assert.deepEqual(mk([TOPIC.transfer, topic("a"), topic("b")], "0x"), []);
  assert.deepEqual(mk([TOPIC.transferBatch, topic("c"), topic("a"), topic("b")], "0x" + w(64)), []);
  assert.deepEqual(mk([], "0x"), []);
});
test("token strings: dynamic, bytes32, junk", () => {
  assert.equal(decodeString("0x" + w(32) + w(4) + Buffer.from("USDC").toString("hex").padEnd(64, "0")), "USDC");
  assert.equal(decodeString("0x" + Buffer.from("MKR").toString("hex").padEnd(64, "0")), "MKR");
  assert.equal(decodeString("0x"), null);
});
test("pricing: a fake token cannot inflate value", () => {
  const p = new Pricing();
  const pool = (address: string, token0: string, token1: string, dec0: number, dec1: number, r0: bigint, r1: bigint): Pool => ({ address, token0, token1, dec0, dec1, r0, r1 });
  p.add(pool(a("1"), qwap.wqms, qwap.usdc, 18, 6, 1000n * 10n ** 18n, 500n * 10n ** 6n));
  p.add(pool(a("2"), qwap.weth, qwap.wqms, 18, 18, 10n ** 18n, 3000n * 10n ** 18n));
  const fake = pool(a("3"), a("f"), qwap.wqms, 18, 18, 10n ** 40n, 10n * 10n ** 18n);
  p.add(fake);
  assert.equal(p.trusted(qwap.wqms), 0.5);
  assert.equal(p.trusted(qwap.weth), 1500);
  assert.equal(p.trusted(a("f")), null);
  assert.equal(p.bothUsd(fake, fake.r0, fake.r1), 10);
});
test("receipts from another block are rejected", () => {
  const block = { number: "0x1", hash: "0xaa", parentHash: "0x", timestamp: "0x1", miner: "0x", gasUsed: "0x0", gasLimit: "0x0", transactions: [{ hash: "0x01" }] } as never;
  assert.throws(() => joinBlock(1, block, [{ blockHash: "0xbb", transactionHash: "0x01" }] as never), /another block/);
  assert.throws(() => joinBlock(1, null, null), /not available/);
});
