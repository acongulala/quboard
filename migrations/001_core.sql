-- Core chain data. Every row is keyed by block_number so a reorg is a range delete.
CREATE TABLE chain_meta (
  id            boolean PRIMARY KEY DEFAULT true CHECK (id),
  chain_id      bigint NOT NULL,
  genesis_hash  bytea  NOT NULL
);

CREATE TABLE cursors (
  name          text PRIMARY KEY,          -- 'core', 'balances'
  block_number  bigint NOT NULL,
  block_hash    bytea,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE chain_status (                -- what the indexer last saw on the network
  id            boolean PRIMARY KEY DEFAULT true CHECK (id),
  head          bigint NOT NULL,
  finalized     bigint NOT NULL,
  rpc           text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reorgs (
  id            bigserial PRIMARY KEY,
  detected_at   timestamptz NOT NULL DEFAULT now(),
  from_block    bigint NOT NULL,           -- old tip
  ancestor      bigint NOT NULL
);

CREATE TABLE blocks (
  number        bigint PRIMARY KEY,
  hash          bytea NOT NULL,
  parent_hash   bytea NOT NULL,
  ts            timestamptz NOT NULL,
  miner         bytea NOT NULL,
  gas_used      bigint NOT NULL,
  gas_limit     bigint NOT NULL,
  base_fee      numeric,
  size          integer,
  tx_count      integer NOT NULL
);
CREATE INDEX blocks_hash ON blocks (hash);
CREATE INDEX blocks_ts   ON blocks (ts);

CREATE TABLE transactions (
  block_number  bigint NOT NULL,
  tx_index      integer NOT NULL,
  hash          bytea NOT NULL,
  from_addr     bytea NOT NULL,
  to_addr       bytea,
  created       bytea,                     -- contract address, for deployments
  value         numeric NOT NULL,
  nonce         bigint NOT NULL,
  type          smallint NOT NULL,
  status        smallint NOT NULL,
  gas_used      bigint NOT NULL,
  gas_price     numeric NOT NULL,          -- effective
  selector      bytea,                     -- first 4 bytes of calldata
  PRIMARY KEY (block_number, tx_index)
);
CREATE INDEX transactions_hash ON transactions (hash);
CREATE INDEX transactions_from ON transactions (from_addr, block_number DESC);
CREATE INDEX transactions_to   ON transactions (to_addr, block_number DESC);

-- Raw logs let new modules (e.g. the QMS v2 marketplace) be backfilled without the RPC.
-- Range partitioned so old raw logs can be dropped cheaply if disk gets tight.
CREATE TABLE logs (
  block_number  bigint NOT NULL,
  log_index     integer NOT NULL,
  tx_index      integer NOT NULL,
  address       bytea NOT NULL,
  topic0        bytea,
  topic1        bytea,
  topic2        bytea,
  topic3        bytea,
  data          bytea NOT NULL,
  PRIMARY KEY (block_number, log_index)
) PARTITION BY RANGE (block_number);
CREATE INDEX logs_address_topic ON logs (address, topic0, block_number DESC);

CREATE TABLE tokens (
  address        bytea PRIMARY KEY,
  standard       text NOT NULL,            -- erc20 | erc721 | erc1155
  name           text,
  symbol         text,
  decimals       smallint,
  total_supply   numeric,
  first_block    bigint NOT NULL,
  holder_count   bigint NOT NULL DEFAULT 0,  -- as of the 'balances' cursor
  transfer_count bigint NOT NULL DEFAULT 0,  -- as of the 'balances' cursor
  meta_at        timestamptz
);
CREATE INDEX tokens_holders ON tokens (holder_count DESC);
CREATE INDEX tokens_meta    ON tokens (meta_at NULLS FIRST);

CREATE TABLE token_transfers (
  block_number  bigint NOT NULL,
  log_index     integer NOT NULL,
  sub_index     integer NOT NULL DEFAULT 0,  -- position within an ERC-1155 batch
  tx_index      integer NOT NULL,
  token         bytea NOT NULL,
  from_addr     bytea NOT NULL,
  to_addr       bytea NOT NULL,
  value         numeric NOT NULL,
  token_id      numeric,
  PRIMARY KEY (block_number, log_index, sub_index)
);
CREATE INDEX transfers_token ON token_transfers (token, block_number DESC, log_index DESC);
CREATE INDEX transfers_from  ON token_transfers (from_addr, block_number DESC);
CREATE INDEX transfers_to    ON token_transfers (to_addr, block_number DESC);

-- Only finalized transfers are applied, so balances never need to be rolled back.
CREATE TABLE token_balances (
  token         bytea NOT NULL,
  holder        bytea NOT NULL,
  balance       numeric NOT NULL,
  PRIMARY KEY (token, holder)
);
CREATE INDEX token_balances_top ON token_balances (token, balance DESC) WHERE balance > 0;
