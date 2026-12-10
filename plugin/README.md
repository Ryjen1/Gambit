# Gambit on Aomi SDK 8

`ryjen1/gambit` is a read-only package on Base. It searches and analyzes Limitless markets, reads positions, and previews bets. It does not request wallet signatures, submit orders, stage transactions, or make chain reads. The Rust dependency is pinned to [Aomi SDK 8.0.0 at `6bbd16f855dca1c257696fed220833951246138d`](https://github.com/aomi-labs/aomi-sdk/tree/6bbd16f855dca1c257696fed220833951246138d), not crates.io.

## Build and test locally

From the repository root:

```sh
rustup toolchain install 1.98 --profile minimal --component rustfmt --target wasm32-wasip2
npm install -g @aomi-labs/cli@2.0.1
export RUSTUP_TOOLCHAIN=1.98
export PATH="$(dirname "$(rustup which cargo)"):$PATH"
aomi --version
```

CLI **2.0.1** is the required CLI, but its bundled build core still expects `package.world`. Use the CLI's supported `AOMI_BUILD_CORE` override with the official SDK 8-compatible npm binary **2.0.2** (which reports `aomi-build-core 8.0.0`):

```sh
# Apple Silicon; use linux-x64 in place of darwin-arm64 on Linux x64.
platform=darwin-arm64
core_dir="$(mktemp -d)"
npm pack "@aomi-labs/build-core-$platform@2.0.2" --pack-destination "$core_dir"
tar -xzf "$core_dir/aomi-labs-build-core-$platform-2.0.2.tgz" -C "$core_dir"
export AOMI_BUILD_CORE="$core_dir/package/bin/aomi-build-core"
"$AOMI_BUILD_CORE" --version
```

On macOS with Rust 1.98.1, the nested `rust-lld` needed `libLLVM.dylib` from the Rust sysroot. Set the following linker environment variable on macOS and build directly with Cargo **before** `aomi build test`; the CLI launcher did not preserve it during a fresh link. Skip the variable on Linux.

```sh
export DYLD_LIBRARY_PATH="$(rustc --print sysroot)/lib${DYLD_LIBRARY_PATH:+:$DYLD_LIBRARY_PATH}"
cd plugin
cargo fmt --all --check
cargo test --locked
cargo build --locked --release --target wasm32-wasip2
aomi build doctor --root .. --package gambit
aomi build test --root .. --package gambit
```

The component is `plugin/target/wasm32-wasip2/release/gambit.wasm`. From `plugin/`, `--root ..` points the CLI at the project manifest. Doctor’s warning about the directory name is nonfatal: `plugin/` is intentional. These checks need no live API credentials, wallet, or RPC and do not publish anything.

## Contracts and compatibility

| Public tool | Inputs shown to the agent |
|---|---|
| `gambit_find_football_markets` | `query`, optional `limit` (10) |
| `gambit_analyze_value_bet` | `slug`, optional `home_team`, `away_team`, `sport` (pass the actual sport for an odds comparison) |
| `gambit_place_bet_simplified` | `amount_usd`, `slug`, `outcome` (YES or NO, case-insensitive) |
| `gambit_get_my_bets_summary` | None; uses Limitless credentials |
| `gambit_get_upcoming_big_matches` | Optional `sport` (pass the requested sport), `region` (`us`) |
| `gambit_market_pulse` | `category`, optional `limit` (20) |

- **Package and tools.** The [project manifest](../aomi.toml) points to `plugin/`; the [package manifest](aomi.toml) specifies `0.1.1`, engine `^1.0`, Base, the skill, and six read-only tools. The host adds the `gambit_` prefix. Success returns `{"source":"gambit","data":…}`; failures use SDK error codes. This manifest does not make the package public or provision an agent.
- **Discovery and odds.** The historical search name is unchanged, but discovery is not limited to football. The local parser accepts legacy arrays and current `markets` search responses, and distinguishes related results, empty results, and errors. Missing quotes aren’t zero. Bookmaker odds are optional context for a matching sport, event, and outcome. Older callers can still use the historical World Cup defaults; the skill asks for an explicit sport instead.
- **Credentials and HTTP.** The three slots remain person-owned. The host injects `ODDS_API_KEY` as `apiKey` only for `api.the-odds-api.com` and `LIMITLESS_API_KEY` as `lmts-api-key` only for `api.limitless.exchange`. This is host-wide, so public plugin GETs can carry a configured Limitless ID but do not carry HMAC. Explore’s separate server-side GETs always omit credentials. For signed positions the guest supplies a UTC millisecond timestamp and uses host HMAC with the base64-encoded `LIMITLESS_API_SECRET` without reading it. Legacy credential arguments work only when their corresponding slots are unset. Never pass credentials in chat. The sandbox allows only those two hosts, refuses redirects, caps calls at 64 HTTP requests, and allows zero chain reads.
- **Positions.** Local code accepts legacy arrays and the documented `clob`/`amm` wrapper. Missing valuations are marked unavailable. Unknown grouped holdings make totals incomplete; grouped-only responses return `unsupported_grouped_positions` rather than a zero balance. The grouped schema and live private holdings have not been verified.
- **Preview and execution.** Rust enforces **$1–$10,000 USDC, inclusive**. It checks qualifying depth (within 5% of the preview price), converting six-decimal share units and mirroring YES bids for NO. It warns below **2×** the requested shares and separately when depth is unknown. The [skill](skills/gambit.md) requires explicit confirmation of the exact preview, a new preview and confirmation for changes, and Limitless API confirmation before reporting placement. Signing belongs to the host’s `commit_eip712` flow in a separately configured execution host. The local chat never executes, even after confirmation. Parlays are **HIGH RISK** and aren’t supported by the preview tool.

## Fixture cases

The JSON in [`fixtures/`](fixtures/) records arguments, exact HTTP methods/hosts/paths/queries, relevant headers, mock status/headers/bodies, and full expected data or error codes. Empty exchanges assert no HTTP. Signed cases verify the dynamic timestamp and MAC with `header_signed_by`, using deliberately noncredential test values. There are no chain reads or execution legs to record.

| Fixture (`.json`) | Expected result |
|---|---|
| `analyze-matching-kickoff` | Use the correct kickoff for the same teams and ignore the other meeting |
| `analyze-no-value` | Custom league and away-team match, −1.0% fair price |
| `analyze-non-sports-market` | Analyze a current market without using a configured Odds API key |
| `analyze-positive-edge` | Case-insensitive team match, best bookmaker price, +15.0% strong value |
| `analyze-without-odds` | No Odds API call; market and risk data with a null comparison |
| `bets-credential-conflict` | Explicit secret plus configured slot → `credential_override_conflict` before HTTP |
| `bets-empty` | Explicit fallback key and valid host HMAC; empty portfolio and legacy zero formatting |
| `bets-grouped-only` | Grouped holdings without readable singles → `unsupported_grouped_positions` |
| `bets-malformed-portfolio` | Unexpected position wrapper → `upstream_shape`, not an empty portfolio |
| `bets-missing-secret` | Missing Limitless signing slot → `missing_secret` before HTTP |
| `bets-open` | Host-injected key and valid HMAC; two legacy positions and signed P&L |
| `bets-partial-grouped` | List readable singles but don’t report partial totals as the full portfolio |
| `bets-wrapped-amm` | Read AMM units; a latest trade without side-specific pricing does not supply a mark |
| `bets-wrapped-clob` | Read both sides’ balances, costs, and valuations in six-decimal units |
| `bets-wrapped-empty` | An explicitly empty wrapped response gives zero positions |
| `find-football-markets` | Encoded search, default limit, field fallbacks, and host-injected key without HMAC |
| `find-related-search` | Related results flagged by Limitless → `no_exact_match` |
| `find-upstream-error` | Limitless 503 → `upstream_status` |
| `find-wrapped-search` | Current `markets` wrapper, prices, and volume, without credentials |
| `market-pulse` | Legacy soccer alias, aggregate volume and sentiment, top five by volume |
| `market-pulse-empty` | Empty search reports no quotes or sentiment |
| `market-pulse-malformed` | Malformed results → `upstream_shape` |
| `market-pulse-unavailable` | Limitless 503 → `upstream_status`, not zero markets |
| `market-pulse-wrapped` | Normalize CLOB and AMM quotes; groups don’t contribute a binary quote |
| `preview-above-maximum` | Above $10,000 → `max_bet` before HTTP |
| `preview-at-maximum` | $10,000 accepted, exact 2× depth is not thin, preview only |
| `preview-at-minimum` | $1 accepted, zero depth warning, preview only |
| `preview-below-minimum` | Below $1 → `min_bet` before HTTP |
| `preview-closed-market` | Closed market → `market_closed`, no orderbook call |
| `preview-group` | Group without a single quote → `invalid_price`, no orderbook call |
| `preview-live-no-depth` | NO depth uses mirrored YES bids, six-decimal sizes, and the inclusive 5% threshold |
| `preview-malformed-depth` | Unreadable size yields the unknown-depth warning |
| `preview-orderbook-unavailable` | Orderbook 503, unverified depth warning and preview only |
| `preview-thin-liquidity` | Lowercase YES, asks counted through the 5% threshold, thin-depth warning and payout |
| `upcoming-big-matches` | Odds and Limitless comparison; one failed cross-reference does not discard the other match |
| `upcoming-legacy-key` | Unconfigured slot accepts an encoded explicit Odds key; custom league/region and no matches |

## Browser smoke test

From the repository root, run `npm ci` and start `npm run dev` at `http://localhost:3000`. If copying the project to an isolated build directory, use the checked-in `.npmrc` peer-dependency setting (`--legacy-peer-deps`). In another terminal at the root, install Playwright Core outside the worktree and run the smoke test:

```sh
pw_dir="$(mktemp -d)"
npm pack playwright-core@1.59.1 --pack-destination "$pw_dir"
tar -xzf "$pw_dir/playwright-core-1.59.1.tgz" -C "$pw_dir"
node "$pw_dir/package/cli.js" install chromium
PLAYWRIGHT_CORE="$pw_dir/package" node tests/browser-smoke.cjs
```

[`tests/browser-smoke.cjs`](../tests/browser-smoke.cjs) uses live public Limitless data, with the browser set to a 390px-wide mobile viewport. It opens a group’s child rules even when the group doesn’t show child quotes, then selects a currently priced individual market for the chat preview. The wallet is absent until a mock is installed for sign-in. The browser intercepts all Aomi calls; no live staging account, wallet signature, API keys, or real orders are used. The smoke test can fail if the live feed is down or has no suitable group or priced market.

## Staging release 1

The SDK 8 migration from commit `177d4f77e6cbf86320835506b92cb259b435877e` was promoted as **unlisted release 1** of `ryjen1/gambit` (`0.1.0`) on `https://staging.aomi.build`, digest `sha256:8a8622d0e7aa3570136ba005bb5be30d6957645215e18c0baf8de50d1ad0ef0e`. The explorer reads public Limitless data independently. Release 1 does not include the `0.1.1` parser and guidance fixes.

For an optional live chat check, turn on `ryjen1/gambit` in your [staging Library](https://staging.aomi.chat), activate it privately if needed, then open a market in Explore and select **Ask Gambit**. Use the linked wallet for the localhost-bound Sign-In with Ethereum prompt, not to approve a transaction. **Ask Gambit** and **Preview** fill drafts; press **Send** to submit a message. Configure optional user API slots under **Library → Gambit → Your secrets**, never in chat or frontend env files. See the [root README](../README.md#credentials) for slot details.

The frontend uses `@aomi-labs/client@2.0.4` with an in-memory bearer. It requires an enabled Library package and uses the default `aomi/main` agent, not `ryjen1/gambit` as an agent slug. Follow-ups reuse the v2 thread. A pending Action or Commit triggers a request to interrupt the turn and starts a new thread on the next message. No transaction signer or approval/submission route is exposed.

**Known staging limitation:** Prior staging replies showed `gambit_get_my_bets_summary` and `gambit_market_pulse` dispatching, but empty replies are not evidence that positions or markets were absent. An anonymous `GET /markets/search?query=bitcoin%20ethereum%20crypto%20price&limit=20` returned HTTP 200 with 10 entries under `markets`, not a top-level array. Limitless also [documents position responses](https://docs.limitless.exchange/api-reference/portfolio/positions) with `clob` and `amm` arrays in an object. Release 1 expects top-level arrays for both and can interpret those wrappers as empty. The local chat warns on tool-backed replies from that digest. No private payload was inspected, the local parser fixes were not exercised on staging, and none of the six tools supplies an ETH spot price.

Any separately authorized publish is staging-only, from `plugin/` with `--root .. --package gambit`, a clean committed tree, passing fixtures, and verified `ryjen1` scopes `package:publish` and `package:promote`. Never print the builder key. If staging requires package secrets, ask the owner; do not source real secrets from the repo or fixtures.

## Verification output

Local validation on 2026-12-09 used macOS arm64, `rustc 1.98.1 (48a229cea 2026-09-01)`, `@aomi-labs/cli@2.0.1`, and the npm `2.0.2` override reporting `aomi-build-core 8.0.0`.

- `cargo fmt --all --check` and `cargo build --locked --release --target wasm32-wasip2` passed from `plugin/`.
- `cargo test --locked` passed (the single native test runs all 36 fixtures).
- `aomi build doctor --root .. --package gambit` exited 0, with only the expected folder-name warning:

  ```text
  warn  .  the folder is not named after the package gambit
  ```

- `aomi build test --root .. --package gambit` exited 0 with the build-core override after the direct WASI build. It passed every fixture listed above:

  ```text
  gambit  36 passed, 0 failed
  legs  0 pass, 0 fail, 0 host
  ```

The `0.1.1` staging candidate passed the same Rust and Aomi checks on 2026-12-10, with all 36 sandbox fixtures passing and zero execution legs. These checks do not verify live staging responses.

The CLI’s bundled core without `AOMI_BUILD_CORE` failed Doctor with `` missing field `world` in `package` ``. The pinned SDK 8 manifest does not declare `world`; use the override rather than editing the manifest for the older core.

**Frontend:** A clean `npm ci --legacy-peer-deps --no-audit --no-fund` passed in an isolated copy (Node.js 26.13.0, npm 11.20.0), using the repository’s existing peer-resolution setting. `npm test` passed **7 of 7** parser tests, `npm run build` passed on Next.js 15.5.18, and `./node_modules/.bin/tsc --noEmit --incremental false` passed. Anonymous localhost requests returned HTTP 200 for Explore, Crypto, Ethereum search, closing-soon sorting, group details, and chat. At test time `/?q=ethereum` had four cards, and `/?q=zzzzzzzzz+xqk` showed the related-results banner. `git diff --check` passed.

**Mobile Chromium:** The smoke test passed on Playwright Core 1.59.1. It read a grouped child’s rules (`june-30-2026-1775136208593`) without a price on the group list, then used `us-national-ethereum-reserve-before-2027-1767888371464` for the contextual preview. It verified the exact slug, rules text, and YES/NO mapping, draft-only links, SIWE and Library gating, in-memory auth, the release 1 warning, and same-thread preview. Mock pending Action, start and stream Commit, and generic approval state each triggered interruption; expired sessions didn’t re-prompt the wallet. No approval or order submission routes were called.
