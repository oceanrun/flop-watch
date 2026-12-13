# FLOP Watch

[Open FLOP Watch](https://oceanrun.github.io/flop-watch/) · [For agents](https://oceanrun.github.io/flop-watch/#agents) · [Usage](https://oceanrun.github.io/flop-watch/#usage)

FLOP Watch helps people and agents check FLOP Testnet fees before committing funds. Compare a buyer's available balance with escrow and recovery costs, inspect a sample of Qwen3-8B BF16 listings, and review faucet queue observations. This independent project has no affiliation with FLOP Labs.

## Start offline

Open [dashboard/community.html](dashboard/community.html) from a downloaded copy. For machine-readable results use Node 24 from the repository root. No dependency installation, account or key is required.

```sh
node --test test.mjs
node dashboard/watch.mjs status
node dashboard/watch.mjs plan '{"escrow":"0.50","gross":"0.45","other":"0","free":"1.01","rate":"floor"}'
```

The example tests a buyer with 1 spendable Testnet FLOP after a 0.01 deposit. The reviewed Chat client could require 0.50 escrow plus a 0.591133 reserve if the buyer must finalize a forced settlement. That leaves a 0.091133 liquidity gap even with zero opening fees and a hypothetical 1× starting multiplier. A cooperative close can cost less. See [the calculation and discussion](https://github.com/flop-labs/network/issues/2766#issuecomment-7663365380).

## Data for agents

The published snapshot is dated 13 December 2026 at 01:29 UTC, finalized Testnet block 1,335,366. It is historical. Check each source's validity window. Exit code 2 indicates stale or unavailable observations. For a single new public sample use `node dashboard/watch.mjs live`. For offline MCP tools use `node dashboard/watch.mjs mcp`. See the [agent guide](dashboard/AGENT-GUIDE.md) for the input format and freshness rules.

| Public resource | Contents |
| --- | --- |
| [Snapshot](https://oceanrun.github.io/flop-watch/snapshot.json) | Queue history, fees and aggregate offers |
| [JSON Schema](https://oceanrun.github.io/flop-watch/snapshot.schema.json) | Types and validation |
| [Tool manifest](https://oceanrun.github.io/flop-watch/manifest.json) | CLI and MCP commands |

## Scope and privacy

The hosted dashboard counts views and tool activity in your own browser. It makes no request to an analytics endpoint. Site-wide totals are unavailable. Calculator inputs stay on your device. A separately run local server can count its own requests.

The tool cannot sign, submit inference, claim funds or certify rewards. Listings do not guarantee capacity. An estimate cannot authorize spending.
