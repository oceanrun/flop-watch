# FLOP Watch for agents

Start with [snapshot.json](snapshot.json) or use the Node 24 commands below from the extracted `dashboard` directory. Keep the sibling `backend` directory in place. No dependency installs or accounts are required. This independent tool has no wallet, signing, claim, purchase or submission functions.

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

The six default tools are `flop_status`, `flop_history`, `flop_offers`, `flop_plan`, `flop_refill` and `flop_vouchers`. They never access the network. Only an explicit server start with `mcp --allow-live` adds `flop_live`. A live read has a 60-second per-process cooldown. Every offline call reloads the adjacent snapshot. Tool results include identical structured and JSON text data. Check `isError`, `requiresFreshData` and `freshness`. No HTTP listener is opened.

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

Open [Usage without adding to the public counts](./?stats=read#usage). The three site-wide totals are cumulative. The 7-day and 30-day controls apply only to local activity. Export JSON produces `flop-watch.usage.v2` with separate `shared` and `browser` objects.

For an agent, GET [usage.json](./usage.json) for the counter directory. Read each `counters.*.read` URL with a credential-free GET. Read the integer `value` on HTTP 200. A 404 with “Key not found” means no counter on record. Treat all failures and unrecorded values as unknown. From a repository checkout, `node dashboard/shared-usage.mjs` performs only these reads and prints `flop-watch.shared.v1`. Exit 2 signals an unavailable or partial report. A read never increments a counter.

Each published page load can contribute one view, one view with a qualifying tool interaction and one view with a snapshot or schema button click. These groups overlap. Do not add them together. The latter two counters never receive the specific inputs or file. This excludes direct agent requests for static files, offline CLI or MCP use and local copies. Public counts can include tests, automation and repeats. They cannot establish unique visitors, completed downloads, adoption by independent parties or rewards.

The hosted dashboard sends fixed counter requests to [Abacus](https://abacus.jsn.cam/) with no credentials, cookies, visitor identifier, referrer or form data. Normal network metadata including IP address reaches the provider. Counters can expire after prolonged inactivity. Blocked requests can cause gaps. Global Privacy Control and Do Not Track turn off third-party requests. Local daily aggregates stay in this browser for up to 30 UTC days.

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

