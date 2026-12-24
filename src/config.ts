const env = (k: string, d: string) => process.env[k] ?? d;
const num = (k: string, d: number) => {
  const v = Number(env(k, String(d)));
  if (!Number.isFinite(v)) throw new Error(`${k} must be a number`);
  return v;
};

export const config = {
  chainId: num("CHAIN_ID", 19480),
  // Comma-separated, in order of preference: name|url|max JSON-RPC calls per second|parallel requests
  rpcs: env("RPC_URLS", "public|https://rpc.testnet.qms.finance|20|4").split(",").map((s) => {
    const [name, url, rate, parallel] = s.trim().split("|");
    if (!name || !url) throw new Error("RPC_URLS entries look like name|url|rate|parallel");
    return { name, url, rate: Number(rate ?? 20), parallel: Number(parallel ?? 4) };
  }),
  databaseUrl: env("DATABASE_URL", "postgres://qms:qms@127.0.0.1:5432/qms"),
  chunk: num("CHUNK_BLOCKS", 40),
  pollMs: num("POLL_MS", 3000),
  healthPort: num("HEALTH_PORT", 9100),
  apiPort: num("API_PORT", 8080),
  apiHost: env("API_HOST", "127.0.0.1"),
  apiRatePerMinute: num("API_RATE_PER_MINUTE", 240),
  trustProxy: env("TRUST_PROXY", "false") === "true",
};

// Found on-chain: QWAP-LP pair -> factory(); QwapRouter.factory() returns the same address.
export const qwap = {
  factory: "0x2654735749d263ae355565a448d75c7d4184646b",
  router: "0x59ca63b6c1e0b42377edb27d93aa9c1a211f1cb1",
  usdc: "0xdd4d61df875cc613e1372c78827a5f4c2741bf11",
  usdt: "0x5d1386fc130143f92511bc2d18124d3e414ed429",
  wqms: "0x9aa510295ac664a3d5a3182a3efe959de2b12c34",
  weth: "0x43d7c8434a5290a32c8725224870ad6f85132a31",
  wbtc: "0x5ebfe302200a5b22e182a5c0d10444fe44b2a678",
};
/** The five tokens QWAP launched with. Anyone can deploy another "USDC", so these are told apart by address. */
export const coreTokens = new Map([[qwap.usdc, "USDC"], [qwap.usdt, "USDT"], [qwap.wqms, "WQMS"], [qwap.weth, "WETH"], [qwap.wbtc, "WBTC"]]);
