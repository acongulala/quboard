# Quboard: 90-day plan

Quboard is an open indexer, REST API and dashboard for QMS testnet, with QWAP prices, candles, volume and TVL. Day 1 is the day quboard.sbs opens to the public.

## Where it stands

- Blocks, transactions, logs, token transfers and holder balances are indexed from block 0, and reorgs are handled.
- Wallet pages show what any address has done: transactions, active days, swaps, liquidity and tokens.
- QWAP pools, swaps, liquidity, prices and TVL are served through a public API with an OpenAPI description.
- An automated check compares the database with the chain: block hashes, pool reserves, pool count and token balances.
- The code is open source under MIT. It runs on its own QMS node, with the public RPC as a fallback.

## Days 1-30: open, reliable, measured

- Open the dashboard and API at quboard.sbs.
- Share the usage page (visitors and API calls, counted without cookies or stored IP addresses) with the community.
- Publish an uptime history, and alert on stale data.
- Improve wallet pages from feedback, and add CSV export of an address's history.
- Write a short API guide with examples, and collect feedback in the QMS Discord.

**Done when:** 99% uptime over the month, 50 monthly users, and 5 pieces of outside feedback answered or shipped.

## Days 31-60: useful to other builders

- Release a small TypeScript client for the API.
- Add live updates for new swaps, and price alerts.
- Add a mining page: blocks per miner, block times and concentration, from data already indexed.
- Help other QMS projects connect to the API.

**Done when:** 3 outside projects use the API and there are 150 monthly users.

## Days 61-90: ready for useful work

- If the QMS v2 contracts are public: build the useful-work marketplace explorer, covering QUBO jobs, locked fees, ranked solutions and miner earnings.
- If they are not: finish the module against the published design, and ship QWAP trader and liquidity-provider analytics instead.
- Publish a mainnet readiness note: server costs, data growth and what changes from testnet.

**Done when:** the v2 module is live within 14 days of the contracts being published, or the analytics are live; 300 monthly users.

## Risks

| Risk | Response |
|---|---|
| Testnet is reset | The indexer detects a new genesis and stops. We start a fresh database and index again. |
| v2 arrives late | The fallback above does not depend on it. |
| Data outgrows the server | Disk alerts are in place, raw logs are partitioned and can be dropped, and storage can be added. |
| Small team | Automated tests, checks and alerts, and a deliberately small codebase. |
