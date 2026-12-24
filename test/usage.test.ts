import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";
import { buildApp } from "../src/api/app.ts";
import { add, classify, emptySketch, estimate, merge, network, Usage } from "../src/api/usage.ts";

test("sketches count, merge and ignore repeats", () => {
  for (const n of [0, 1, 7, 100, 5000, 50000]) {
    const s = emptySketch();
    for (let i = 0; i < n; i++) { add(s, "v" + i); add(s, "v" + i); }
    assert.ok(Math.abs(estimate(s) - n) <= n * 0.06, `${n} -> ${estimate(s)}`);
  }
  const a = emptySketch(), b = emptySketch();
  for (let i = 0; i < 60; i++) add(a, "v" + i);
  for (let i = 40; i < 100; i++) add(b, "v" + i);
  assert.ok(Math.abs(estimate(merge(a, b)) - 100) <= 4);
});

test("only outside, non-bot visitors count", () => {
  assert.equal(network("172.19.0.1"), null);
  assert.equal(network("::1"), null);
  assert.equal(network("fe80::1"), null);
  assert.equal(network("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(network("2001:db8:1:2:aaaa::1"), network("2001:db8:1:2:bbbb:0:0:9"));
  assert.notEqual(network("2001:db8::1"), network("2001:db8:0:1::1"));
  assert.equal(classify({ "user-agent": "Googlebot/2.1" }), null);
  assert.equal(classify({}), null);
  assert.equal(classify({ "user-agent": "curl/8" }), "api");
  assert.equal(classify({ "user-agent": "Mozilla/5.0", "sec-fetch-site": "same-origin" }), "dashboard");
});

const url = process.env.TEST_DATABASE_URL;
test("usage is counted over HTTP, survives a restart and stores no address", { skip: !url && "TEST_DATABASE_URL not set" }, async () => {
  const pool = new pg.Pool({ connectionString: url, max: 2, options: "-c search_path=usage_test" });
  await pool.query("DROP SCHEMA IF EXISTS usage_test CASCADE; CREATE SCHEMA usage_test");
  await pool.query(await readFile(new URL("../migrations/003_usage.sql", import.meta.url), "utf8"));
  const visit = async (app: Awaited<ReturnType<typeof buildApp>>, ip: string, headers: Record<string, string>, path = "/v1/usage") =>
    (await app.inject({ url: path, remoteAddress: ip, headers })).statusCode;
  const web = { "user-agent": "Mozilla/5.0", "sec-fetch-site": "same-origin" }, curl = { "user-agent": "curl/8" };
  for (let start = 0; start < 2; start++) {
    const usage = new Usage(pool);
    await usage.load();
    const app = await buildApp(pool, usage);
    await visit(app, "203.0.113.1", web); await visit(app, "203.0.113.1", curl); await visit(app, "203.0.113.2", curl);
    await visit(app, "172.19.0.1", curl); await visit(app, "203.0.113.3", { "user-agent": "somebot" });
    assert.equal(await visit(app, "203.0.113.4", curl, "/v1/blocks/bad"), 400);
    await usage.flush();
    await app.close();
  }
  // A visitor from 40 days ago is outside the window.
  const old = emptySketch(); add(old, "x");
  await pool.query("INSERT INTO usage_daily VALUES (current_date - 40, 'api', 9, $1)", [old]);
  const app = await buildApp(pool);
  const r = (await app.inject("/v1/usage")).json();
  assert.deepEqual(r.last_30d, { active_users: 2, dashboard_visitors: 1, api_clients: 2, api_requests: 4 });
  assert.equal(r.days.length, 1);
  const dump = JSON.stringify((await pool.query("SELECT day, kind, requests, encode(sketch,'escape') AS s FROM usage_daily")).rows);
  assert.ok(!dump.includes("203.0.113"));
  await app.close(); await pool.end();
});
