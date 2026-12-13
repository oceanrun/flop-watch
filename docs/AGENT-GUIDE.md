# FLOP Watch for agents

Start with [snapshot.json](snapshot.json) or use the Node 24 commands below from the extracted `dashboard` directory. Keep the sibling `backend` directory in place. No dependency installs or accounts are required. This independent tool has no wallet, signing, claim, purchase or submission functions.

## Live data and decision API

[Live check](https://oceanrun.github.io/flop-watch/?stats=read#live) · [API directory and input schema](https://oceanrun.github.io/flop-watch/api/v1/index.json) · [Source](https://github.com/oceanrun/flop-watch)

The published module runs on the caller’s device. Opening the Overview or Live tab samples the public network every 60 seconds while visible. A failed source pauses updates. The saved snapshot, historical charts and offline tools stay separate. Use the Live tab to vary the assumptions. The default 1.01 balance is synthetic. The browser does not look up a wallet.

### One-shot decision

Run from the repository root using Node 24. Use example figures or pass a small JSON object on stdin with `decision -` to avoid retaining inputs in shell history.

```sh
node dashboard/watch.mjs decision '{"free":"1.01","budget":"1","escrow":"0.50","other":"0","needsFaucet":false}'
```

`budget` is a strict limit on funds needed before the deposit, default 1. `escrow` defaults to 0.50, the minimum in this Chat model. `free` is the optional balance remaining after any restrictions, before the 0.01 account deposit. `other` includes opening and other buyer fees and defaults to an optimistic zero. Use unsigned decimal strings with up to 18 fractional digits. Gross inference spend comes out of escrow. Do not add it twice. Set `needsFaucet` to true only if a grant is needed. An accepting queue does not establish individual admission.

### HTTP for local agents

Run `node dashboard/api.mjs` from the repository root. The listener accepts only local clients on 127.0.0.1 without cookies, authorization headers, query strings or a browser origin. It has no account lookup or persistent logs. Stop with Control-C.

```sh
curl -sS http://127.0.0.1:4174/v1/live
curl -sS http://127.0.0.1:4174/v1/decision
curl -sS -H 'Content-Type: application/json' --data '{"free":"1.01"}' http://127.0.0.1:4174/v1/decision
```

GET /v1/live returns public evidence with per-source freshness. GET /v1/decision uses the defaults with unknown balance. POST /v1/decision accepts only the above numeric strings and optional boolean in a JSON object up to 2048 bytes. Responses include a schema version and `executionAllowed: false`. Refuse non-200 responses, invalid data, unknown versions or expired results. JSON errors carry no authority. Public samples are shared for up to one minute. Caller balances are never part of that cache.

### Browser JavaScript and MCP

The public module exposes functions. GitHub Pages serves static files and does not process HTTP decision requests. For programmatic browser use, import the module below or use a reviewed copy. No third-party scripts are required.

```js
import { live, decide, decision } from 'https://oceanrun.github.io/flop-watch/api/v1/decision.js'
const evidence = await live()
const result = decide({free: '1.01'}, evidence)
// Alternatively, combine sampling and calculation in one call.
const check = await decision({free: '1.01', needsFaucet: false})
```

For MCP start `node dashboard/watch.mjs mcp --allow-live` and call `flop_decision` with the same arguments. Live reads share one 60-second cooldown. The default MCP server remains offline.

### Optional usage reporting

Agent counting is off by default. With the operator's consent, a completed live or decision request can send one fixed counter increment to [Abacus](https://abacus.jsn.cam/). This sends no arguments, wallet data, response, client identifier or credentials. The provider receives connection metadata including the IP address. No result authorizes spending. Offline tools, `decide`, dashboard refreshes and file downloads never report an agent request.

- In JavaScript, use `await live({shareUsage:true})` or `await decision(input,{shareUsage:true})` to opt in for that call. Global Privacy Control, Do Not Track and `?stats=read` suppress reporting in the browser.
- For the Node CLI, live MCP server or local HTTP server, set `FLOP_WATCH_USAGE=1` in that process only. `DO_NOT_TRACK=1` overrides it. The HTTP server also skips requests with `DNT: 1` or `Sec-GPC: 1`. Request arguments cannot switch on Node reporting.

### Interpreting a decision

- **STOP** means a hard constraint failed in this scenario. Even the 1× reserve may exceed the budget, or network identity or runtime may have changed.
- **WAIT** means the current estimate, funding information or evidence is insufficient. See `reasons`, `errors` and `freshness`. The agent should return the result to its operator without automatically submitting or retrying.
- **REVIEW** means the model fits under the supplied assumptions. Independent checks of payer restrictions, signed offer, endpoint, capacity, actual fees and an enforceable limit are still necessary.

The result covers one wallet-paid Chat scenario where the buyer must finalize a forced settlement. It compares escrow plus other buyer fees plus a 64-block reserve at 1× and at the observed multiplier. Liquidity can exceed actual spend. This is neither a complete cost quote nor a worst-case guarantee. `allInCap` and `verifiedCredit` are null.

The [official Testnet RPC](https://github.com/flop-labs/network/blob/main/networks/testnet.md) supplies finalized metadata. One [PublicNode](https://publicnode.com/endpoints) backup read is allowed when the primary is unreachable or too old. Both require the pinned genesis, runtime 1014049, finalized hash, timestamp and multiplier at that hash. A community read is labelled in `rpc`. This checks RPC responses without independently verifying consensus. The [official catalog](https://gateway.testnet.flop.network/v1/models) and [mailbox](https://docs.flop.network/docs/send-to-specific-miner) supply a bounded sample of Qwen3-8B BF16 listings screened against that height. The [faucet](https://faucet.flop.network/limits) supplies the queue. No endpoint supplied by a miner is contacted.

The Node decision paths additionally consult [Prooflines](https://prooflines.org/flop/status/llms.txt). Its advisory can hold a decision for review and cannot override a budget failure. The public browser module omits this non-CORS feed and reports `NO_EXTERNAL_HEALTH_CHECK`. Missing inputs, stale feeds and provider errors may cause results to differ. Public services receive normal network metadata. The budget and balance stay local.

Check timestamps on every use. Discard a decision at or after `validUntil`, or if it is null. The oldest required observation expires first, at most 120 seconds after observation. A clock ahead of the caller also invalidates the sample. CLI exit 2 signals missing or expired evidence. Exit 0 only means a decision was computed.

## Machine-readable inputs

The [snapshot schema](snapshot.schema.json) describes the static public feed. The [manifest](manifest.json) describes accepted inputs for CLI and MCP. For a single HTML file, parse the text of `script#flop-watch-snapshot` and `script#flop-watch-schema` as JSON without running JavaScript. All three access methods expose the same public snapshot. The feed contains aggregated prices with no personal identifiers or miner addresses.

## Commands

```sh
node watch.mjs status
node watch.mjs history '{"limit":3}'
node watch.mjs offers '{"below":"1","limit":5}'
node watch.mjs plan '{"escrow":"0.50","gross":"0.45","other":"0","rate":"floor"}'
node watch.mjs refill '{"net":"0.425","finalized":true,"independent":true,"attributed":false}'
node watch.mjs vouchers '{"before":"0","after":"0","matched":true}'
node watch.mjs manifest
```

Each command returns one JSON object on stdout. A single hyphen in place of JSON reads standard input. Use unsigned decimal strings with at most 18 fractional digits. Send only the requested numbers and booleans. The figures above are hypothetical.

* **Exit 0** means the command completed. Always check scope and freshness.
* **Exit 1** means invalid input, unsupported command, unreadable data or failed validation. Reject the result.
* **Exit 2** preserves available observations when a required source is stale, missing or unusable. Do not infer that a failed request means zero offers.

### Optional current check

Use `node watch.mjs live '{"includeTiers":true}'` when prices are needed with the summary. One sample contains both.

`node watch.mjs live` issues one bounded public read per source. It has no retries, no cache writes and no wallet lookup. Use only when current data matters. No funds move. The saved snapshot remains unchanged. Live mode uses the [faucet](https://faucet.flop.network/limits), [catalogue](https://gateway.testnet.flop.network/v1/models), [official mailbox](https://docs.flop.network/docs/send-to-specific-miner) with a pinned model hash, and read-only Testnet RPC. It never contacts advertised providers.

### MCP

Start `node watch.mjs mcp` with your client over standard input and output. An illustrative client configuration follows. Substitute the local absolute path to the extracted file. Nothing registers itself.

```json
{
  "mcpServers": {
    "flop-watch": {
      "command": "node",
      "args": ["/path/to/dashboard/watch.mjs", "mcp"]
    }
  }
}
```

The six default tools are `flop_status`, `flop_history`, `flop_offers`, `flop_plan`, `flop_refill` and `flop_vouchers`. They never access the network. Only an explicit server start with `mcp --allow-live` adds `flop_live` and `flop_decision`. A live read has a 60-second per-process cooldown. Every offline call reloads the adjacent snapshot. Tool results include identical structured and JSON text data. Check `isError`, `requiresFreshData` and `freshness`. No HTTP listener is opened.

The stdio implementation handles [per-request discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) and [initialization-based clients](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) for the versions in the manifest. It exposes only tools.

## Reproduce the recovery shortfall

For a simulated buyer with 1 spendable Testnet FLOP and a 0.01 deposit, run the command below or pass its JSON to `flop_plan`. This example uses the reviewed Chat client's 64-block reserve, a hypothetical 1× base multiplier and zero opening fees. It assumes the buyer must finalize after a forced settlement while escrow remains locked.

```sh
node watch.mjs plan '{"escrow":"0.50","gross":"0.45","other":"0","rate":"floor","free":"1.01"}'
```

On runtime 1014049, the expected `estimate` contains these fields.

| Field | Example | Interpretation |
| --- | --- | --- |
| `balanceCoversBeforeRecovery` | true | The balance covers escrow, other supplied fees and the deposit. |
| `balanceCoversScenario` | false | Including the buyer's finalization reserve leaves a shortfall. |
| `balanceShortfall` | "0.091132976786005309" | Extra free balance the scenario would require, including the deposit. |
| `budgetExcess` | "0.091132976786005309" | Liquidity above 1 FLOP, excluding the deposit. Check `belowLimit` separately as equality fails. |

Omitting `free` returns null for both balance comparisons and the balance shortfall. A larger balance can cover recovery while still exceeding the budget. These fields measure liquidity, and actual transaction fees can differ. Treat exit 2 or `requiresFreshData: true` as historical evidence only. A missing fee record yields no estimate.

## Usage reports

[Read site-wide stats without adding a view](./?stats=read#usage). The public chart covers seven UTC days. The 7-day and 30-day buttons below it change only the local breakdown. The JSON export keeps the public report in `shared` and local counts in `browser`. With browser privacy signals enabled there is no local report and the page makes no counter requests.

| Metric | What counts |
| --- | --- |
| Page views | Each dashboard or field note load, including reloads |
| Views with tool use | At least one manual tool interaction or data click in a dashboard load |
| Views with data clicks | A click on the snapshot or schema button |
| Prooflines referrals | A load where the incoming origin is exactly `https://prooflines.org`. Private or stripped referrals can be missed. The URL is discarded. |
| Live calculator | A manual change to valid assumptions, once per dashboard load. Automatic checks and refreshes are excluded. |
| Agent API requests | Completed live or decision calls reported by opted-in clients. A STOP or WAIT can still be a completed API call. |

The view groups overlap. Agent requests count separately. Raw file reads, offline calculations and unreported calls are outside the agent count. Public counters can include repeats, testing and automation. They cannot establish unique users, successful downloads, independent adoption or rewards.

### Reading the counters

Use `node dashboard/shared-usage.mjs` from the repository root for a read-only `flop-watch.shared.v1` report. Exit 2 indicates a partial or unavailable report. Each entry in `daily` includes the raw counter `value`, any earlier observation `prior`, the displayed `views` and a status. Days outside coverage are marked `before_start`. Today and the first tracking day are partial. The first day includes the 46 lifetime views recorded that same day before deployment. This is a lower bound since some visits during deployment could be missing. The new activity categories have no historical estimates.

For custom clients, GET [usage.json](./usage.json) and read each `counters.*.read` URL without credentials. Append the UTC date to `daily.readPrefix` for daily views. The first date alone adds the earlier `daily.openingSample.views`. HTTP 200 with an integer value is a reading. A 404 with “Key not found” is `no_record`. A failed read is `unavailable`. Missing counters are distinct from a measured zero. The dashboard caches results for 15 seconds.

FLOP Watch sends fixed counter names and UTC day keys to [Abacus](https://abacus.jsn.cam/). It sends no cookies, full referral URLs, visitor identifiers, balances, inputs or decisions. The provider sees connection metadata including IP addresses. Global Privacy Control and Do Not Track turn off browser counter requests. Blocked requests, rate limits and expiry after inactivity can introduce gaps. No counter write is retried.

### Separate self-hosted copy

These instructions cover only the offline kit's local server.

For an optional shared request count, run `node site.mjs` from this folder. Open `http://127.0.0.1:4173/#usage` on the same computer. Stop with Control-C. This local server reads the public build at startup. Restart after updating the files. Only the community page and fixed JSON routes are served. Private trial files and the local ledger are excluded.

When using the server, `GET /usage.json` returns `flop-watch.requests.v1` with 30 days of request totals. The server counts GET responses for HTML, the snapshot, schema and manifest separately. Requests for the statistics endpoint, HEAD checks, invalid paths and failed responses do not count. Reload the page for a new site summary. Tools used in the browser remain local. Counts include automation and repeats and cannot verify individual users, independent adoption or FLOP credit.

The host binds to loopback only. Running it does not publish the site. A future deployment needs one serving process with a writable persistent directory for `.usage-traffic.json`. Keep the file outside any static web root. The application saves no request headers, timestamps per visit or addresses. Review any separate proxy logs before deployment.

## Decision rules

1. Require the pinned genesis, schema and model. For each source require `observedAt <= now < validUntil`, a nonfuture check time, and no error. The freshness window is 120 seconds. A static file can expire while open. Treat history as historical. A fresh count never guarantees availability.
2. Compare raw decimal strings using fixed-point arithmetic. Offers show one lowest screened escrow per miner from up to 50 exact-model rows. The screen uses BF16, the active and blacklist fields, a capacity hint, expiry and field formats. Signatures, unused nonces, provider independence, endpoint authorization, and actual room remain unknown.
3. For the reviewed Chat model, include a minimum 0.50 escrow and a 64-block buyer finalization reserve. A cooperative close may cost less. Gross consumption sits inside escrow. The fee estimate omits signed envelope bytes and cannot cap aggregate loss. Keep the deposit separate. `other` includes buyer opening fees. Entering zero is optimistic. A strict 1 test FLOP limit excludes exactly 1.
4. `runtime_call` uses the publisher’s 34-byte call check. `multiplier_projection` derives that estimate on runtime 1014049 from the finalized multiplier and coefficients recorded at block 1329108. Fixed cost is 522445170000000 raw units and unadjusted weight cost is 72215590000000000. Unknown runtimes fail closed. The estimate cannot authorize execution.
5. The refill comparison uses the reported net miner basis at 0.425 and the 85% planning share. Only count distinct independent finalized spend since the last grant. [Faucet limits](https://faucet.flop.network/limits) can change. Evidence flags are caller assertions. No eligibility, amount or timing is promised. Voucher differences are arithmetic only and require matched payer, receipt, settlement and credit evidence. Missing balances remain unknown. See [Agent guidance](https://faucet.flop.network/).
