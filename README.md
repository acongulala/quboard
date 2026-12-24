# Quboard

An open indexer, REST API and dashboard for [QMS Network](https://qms.finance) (testnet, chain ID 19480), with a focus on what the block explorer does not offer: **QWAP prices, candles, volume and TVL**, and **what any wallet has done** on the network.

**Live:** [quboard.sbs](https://quboard.sbs) · [check a wallet](https://quboard.sbs/#/wallet) · [API reference](https://quboard.sbs/docs) · [usage](https://quboard.sbs/#/usage) · [90-day plan](PLAN.md)

The name joins **QUBO**, the class of problems QMS miners solve, and dash**board**. Independent community project, not affiliated with QMS Network. USD figures are in testnet USDC and have no real value.

```
QMS node / public RPC -> indexer -> PostgreSQL -> REST API (OpenAPI) -> dashboard
```

## Run it

Needs Docker with Compose, and a QMS node on the Docker network `qms-testnet_default` ([Run a Node](https://docs.qms.finance/for-developers/run-a-node/)). Without a node, create that network yourself and list only the public RPC in `RPC_URLS`.

```sh
cp .env.example .env        # set POSTGRES_PASSWORD
docker compose up -d --build
```

Dashboard: http://127.0.0.1:8080. API reference: http://127.0.0.1:8080/docs. Both listen on localhost only; from another machine use `ssh -L 8080:127.0.0.1:8080 user@server`.

### Put it online

Point the domain and its `www` at the server (A records), set `SITE_DOMAIN` in `.env`, then:

```sh
docker compose --profile public up -d
```

This starts Caddy, which opens ports 80 and 443 and gets the HTTPS certificate by itself. Nothing else is reachable from outside.

## How it works

- **Atomic progress.** Blocks, everything derived from them and the cursor commit together, so a crash or restart resumes exactly where it stopped.
- **Reorgs.** Each block must extend the stored one. If not, the indexer walks back to the common ancestor, deletes above it and re-reads.
- **Balances** are derived from transfers (plus WQMS wraps and unwraps) in finalized blocks only.
- **RPC budget.** Each endpoint has its own rate limit, halved whenever the server throttles. The local node is preferred; the public RPC fills in blocks it does not have yet.
- **Testnet reset.** If the genesis hash changes, the indexer stops and `/health` fails. Old data stays untouched; start again with a new database.
- **Prices.** Only USDC, USDT, WQMS, WETH and WBTC carry a price of their own (USDC = 1). Any other token is worth what the trusted side of its pool is worth, so self-minted tokens cannot inflate volume or TVL.

QWAP contracts were found on-chain (LP pair -> `factory()`; router `factory()` returns the same address): factory `0x2654735749d263ae355565a448d75c7d4184646b`, router `0x59ca63b6c1e0b42377edb27d93aa9c1a211f1cb1`.

### Usage counts

`/v1/usage` and the dashboard's Usage page count visitors without cookies or stored addresses. Each day keeps one HyperLogLog sketch per kind of use, made from salted hashes: enough to count different visitors over 30 days, not to tell who they were. The counts live in the same database, so copy `usage_daily` and `usage_salt` across if a testnet reset means starting a new one.

### Known limits

- Native QMS moved by contracts is not visible, because the RPC offers no traces.
- Balances of tokens that change balances without `Transfer` events (rebasing tokens) will be wrong.

## Plan

See [PLAN.md](PLAN.md) for the next 90 days.

## Adding a module

Implement `Module` in `src/modules/types.ts`, add a migration, register it in `src/indexer/main.ts`. Raw logs are stored, so a new module can be backfilled from the database. The QMS v2 useful-work marketplace is planned this way once its contracts are published.

## Operations

| Task | Command |
|---|---|
| Tests (typecheck, unit, reorg) | `ops/test.sh` |
| Every endpoint answers | `ops/smoke.sh` |
| Database matches the chain | `docker compose exec indexer node ops/verify.ts` |
| Logs | `docker compose logs -f indexer` |
| Health | `curl 127.0.0.1:8080/health` |
| Disk alarm (10:00 and 22:00 WIB; warns at login) | `ops/install-disk-check.sh`, `journalctl -t qms-disk` |
| Disk alarm on Telegram | `ops/telegram-setup.sh` (settings go to `/etc/qms-alert.env`, never in git) |

If disk gets tight, the oldest raw logs can be dropped one partition (50,000 blocks) at a time, e.g. `DROP TABLE logs_p0`. Only per-transaction logs and future module backfills lose data; everything already derived stays.

## License

[MIT](LICENSE)
