-- Wallet pages look up liquidity changes by the account that made them.
CREATE INDEX dex_liquidity_provider ON dex_liquidity (provider, block_number DESC);
