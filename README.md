# FLOP Watch

[Open FLOP Watch](https://oceanrun.github.io/flop-watch/) · [For agents](https://oceanrun.github.io/flop-watch/#agents) · [Read usage without adding a view](https://oceanrun.github.io/flop-watch/?stats=read#usage)

FLOP Watch helps people and agents check FLOP Testnet fees before committing funds. Compare a buyer's available balance with escrow and recovery costs, inspect a sample of Qwen3-8B BF16 listings, and review faucet queue observations. This independent project has no affiliation with FLOP Labs.

**[Can 1 test FLOP cover a 0.50 channel?](https://oceanrun.github.io/flop-watch/recovery/)** In this worked example by oceanrun, the balance covers opening but falls short if the buyer has to finalize. [Load the example in the fee planner](https://oceanrun.github.io/flop-watch/#recovery-example).

## Live data and agent decisions

[Open the live check](https://oceanrun.github.io/flop-watch/?stats=read#live) · [API directory](https://oceanrun.github.io/flop-watch/api/v1/index.json) · [Decision guide](docs/AGENT-GUIDE.md)

Overview and Live refresh public Testnet readings once per minute while visible. A failed source pauses updates. Saved snapshots remain historical. The default scenario uses a synthetic balance, a strict 1 test FLOP budget and zero other fees. A result can be **STOP**, **WAIT** or **REVIEW**. No result authorizes execution.

From a checkout with Node 24, run a one-time decision or start the local HTTP service.

```sh
node dashboard/watch.mjs decision '{"free":"1.01","budget":"1","escrow":"0.50","other":"0"}'
node dashboard/api.mjs
```

While the server runs, read `http://127.0.0.1:4174/v1/live` or POST JSON to `http://127.0.0.1:4174/v1/decision`. Stop with Control-C. The browser API runs on the caller’s device. GitHub Pages hosts the API code and documentation. It does not accept POST requests. Node decisions also consult [Prooflines](https://prooflines.org/flop/status/llms.txt) for independent network advice. No balance goes to any provider.

## Start offline

Open [dashboard/community.html](dashboard/community.html) from a downloaded copy. For machine-readable results use Node 24 from the repository root. No dependency installation, account or key is required.

```sh
node --test test.mjs decision.test.mjs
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
| [Decision API](https://oceanrun.github.io/flop-watch/api/v1/index.json) | JavaScript module, JSON inputs and local HTTP routes |
| [Shared counter directory](https://oceanrun.github.io/flop-watch/usage.json) | Read-only JSON endpoints for site-wide usage |

## Scope and privacy

The public dashboard and field note count page loads. The dashboard also counts views with tool use and views with data clicks across browsers. The groups overlap. Read live totals without incrementing them with `node dashboard/shared-usage.mjs` or [open the read-only report](https://oceanrun.github.io/flop-watch/?stats=read#usage). The 7-day and 30-day charts are local. Direct data requests, CLI and MCP use are outside the public counts.

Only the published site sends fixed event names to [Abacus](https://abacus.jsn.cam/). The service receives normal connection information including IP addresses. No cookies, visitor identifiers, wallet details, referrers or tool inputs are sent. Global Privacy Control and Do Not Track disable these requests. Public totals include tests and reloads, can be influenced by automation and may expire after inactivity. They cannot verify unique visitors or rewards. [More on counting](docs/AGENT-GUIDE.md#usage-reports).

The tool cannot sign, submit inference, claim funds or certify rewards. Listings do not guarantee capacity. An estimate cannot authorize spending.
