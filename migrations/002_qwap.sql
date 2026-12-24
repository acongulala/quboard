-- QWAP (Uniswap V2 style DEX). USD columns are in testnet USDC, not real dollars.
CREATE TABLE dex_pools (
  address       bytea PRIMARY KEY,
  factory       bytea NOT NULL,
  token0        bytea NOT NULL,
  token1        bytea NOT NULL,
  decimals0     smallint,
  decimals1     smallint,
  created_block bigint NOT NULL,
  created_at    timestamptz NOT NULL,
  reserve0      numeric NOT NULL DEFAULT 0,
  reserve1      numeric NOT NULL DEFAULT 0,
  tvl_usd       double precision
);
CREATE INDEX dex_pools_token0 ON dex_pools (token0);
CREATE INDEX dex_pools_token1 ON dex_pools (token1);

CREATE TABLE dex_swaps (
  block_number  bigint NOT NULL,
  log_index     integer NOT NULL,
  tx_index      integer NOT NULL,
  ts            timestamptz NOT NULL,
  pool          bytea NOT NULL,
  trader        bytea NOT NULL,             -- tx sender
  recipient     bytea NOT NULL,
  amount0       numeric NOT NULL,           -- raw units, positive = into the pool
  amount1       numeric NOT NULL,
  price         double precision,           -- token1 per token0 after the swap
  volume_usd    double precision,
  tvl_usd       double precision,
  PRIMARY KEY (block_number, log_index)
);
CREATE INDEX dex_swaps_pool ON dex_swaps (pool, ts);
CREATE INDEX dex_swaps_ts   ON dex_swaps (ts);
CREATE INDEX dex_swaps_trader ON dex_swaps (trader, block_number DESC);

CREATE TABLE dex_liquidity (
  block_number  bigint NOT NULL,
  log_index     integer NOT NULL,
  tx_index      integer NOT NULL,
  ts            timestamptz NOT NULL,
  pool          bytea NOT NULL,
  provider      bytea NOT NULL,             -- tx sender
  kind          text NOT NULL,              -- mint | burn
  amount0       numeric NOT NULL,
  amount1       numeric NOT NULL,
  value_usd     double precision,
  PRIMARY KEY (block_number, log_index)
);
CREATE INDEX dex_liquidity_pool ON dex_liquidity (pool, block_number DESC, log_index DESC);

-- 5 minute buckets, always recomputed from dex_swaps; larger intervals aggregate these.
CREATE TABLE dex_candles (
  pool          bytea NOT NULL,
  bucket        timestamptz NOT NULL,
  open          double precision,
  high          double precision,
  low           double precision,
  close         double precision,
  volume0       numeric NOT NULL,
  volume1       numeric NOT NULL,
  volume_usd    double precision NOT NULL,
  swaps         integer NOT NULL,
  tvl_usd       double precision,
  PRIMARY KEY (pool, bucket)
);
CREATE INDEX dex_candles_bucket ON dex_candles (bucket);
