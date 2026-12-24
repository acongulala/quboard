-- Every token an address holds, however long ago it arrived.
CREATE INDEX token_balances_holder ON token_balances (holder) WHERE balance > 0;
-- Tokens still waiting for a name, most widely held first.
CREATE INDEX tokens_unnamed ON tokens (holder_count DESC) WHERE meta_at IS NULL;
