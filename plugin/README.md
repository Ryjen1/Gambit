# Gambit on Aomi SDK 8

`gambit` is a read-only package on Base. It analyzes markets, reads positions, and previews bets. It does not request wallet signatures, submit orders, stage transactions, or make chain reads. The build follows the [SDK 8 guide](https://github.com/aomi-labs/aomi-sdk/tree/6bbd16f855dca1c257696fed220833951246138d) and pins that Git revision, not crates.io.

## Build and test locally

From the repository root:

```sh
rustup toolchain install 1.98 --profile minimal --target wasm32-wasip2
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
```

On macOS with Rust 1.98.1, the nested `rust-lld` needed `libLLVM.dylib` from the Rust sysroot. Set the following linker environment variable on macOS and build directly with Cargo **before** `aomi build test`; the CLI launcher did not preserve it during a fresh link. Skip the variable on Linux.

```sh
export DYLD_LIBRARY_PATH="$(rustc --print sysroot)/lib${DYLD_LIBRARY_PATH:+:$DYLD_LIBRARY_PATH}"
(cd plugin && cargo build --locked --release --target wasm32-wasip2)
aomi build doctor
aomi build test
(cd plugin && cargo test --locked)
```

The component is `plugin/target/wasm32-wasip2/release/gambit.wasm`. Doctor's warning about the directory name is nonfatal: `plugin/` is intentionally retained. Tests need no live API credentials, wallet, or RPC. Nothing was published or deployed.

## Contracts and compatibility

| Public tool | Inputs shown to the agent |
|---|---|
| `gambit_find_football_markets` | `query`, optional `limit` (10) |
| `gambit_analyze_value_bet` | `slug`, optional `home_team`, `away_team`, `sport` (`soccer_fifa_world_cup`) |
| `gambit_place_bet_simplified` | `amount_usd`, `slug`, `outcome` (YES or NO, case-insensitive) |
| `gambit_get_my_bets_summary` | None; uses Limitless credentials |
| `gambit_get_upcoming_big_matches` | Optional `sport` (`soccer_fifa_world_cup`), `region` (`us`) |
| `gambit_market_pulse` | `category`, optional `limit` (20) |

- **Package and tools.** The root [project manifest](../aomi.toml) points to `plugin/` as `ryjen1/gambit`. The [package manifest](aomi.toml) sets `version = "0.1.0"`, `engine = "^1.0"`, Base, the skill, and read-only tools. The host prefixes the six short WASI tool names with `gambit_`. Success still returns `{"source":"gambit","data":…}`; tool failures use SDK error codes and messages rather than bare strings. Legacy `platform = "community"`, `git = "https://github.com/aomi-labs/community-apps"`, and `public = true` were registration metadata, not SDK 8 fields. The [community-apps repository](https://github.com/aomi-labs/community-apps) is archived; the new manifest does not make the package public or provision an agent.
- **Credentials and HTTP.** Configure `ODDS_API_KEY`, `LIMITLESS_API_KEY`, and `LIMITLESS_API_SECRET` as person-owned Aomi slots. The host injects `apiKey` only for `api.the-odds-api.com` and `lmts-api-key` only for `api.limitless.exchange`. Injection is host-wide, so public Limitless requests also carry the configured API key; they do not carry an HMAC signature. For the portfolio request the guest supplies the UTC millisecond timestamp and uses host HMAC with a base64-decoded secret, without reading it. Hidden legacy credential inputs still work if their corresponding slots are unset, but do not pass credentials in chat. If both sources supply the same slot, that credential use errors rather than substituting a different key or sending duplicate keys. Analysis still works without odds; positions need both Limitless credentials, and upcoming matches need the Odds API key.
- **Sandbox differences.** HTTP is allowlisted to those two hosts, refuses redirects, and is capped at 64 requests per call. Upcoming matches use one odds call plus up to one Limitless search per match within that budget. Non-2xx and invalid JSON handling and fail-soft paths are retained; host transport refusals and body read failures come back from the SDK send instead of a separate `reqwest` body read. No direct RPC calls are made; `chain_reads = 0`.
- **Preview and execution.** Rust enforces the inclusive $1–$10,000 USDC limits. It warns when qualifying ask depth (within 5% of the preview price) is below **2×** the requested shares, including zero depth, and warns separately when depth cannot be verified. The old Rust condition was `depth > 0 && shares > depth * 2`, which did not match the preamble. The [skill](skills/gambit.md) preserves the full Rust preamble and tells the agent to wait for explicit confirmation of the preview, re-preview changes, and report placement only after the Limitless API confirms. The `HIGH RISK` parlay warning is agent guidance; there is no parlay tool. SDK 8 has no `namespaces = ["evm-core"]` field. Signing stays with the host's `commit_eip712` flow, and actual placement requires a host Limitless integration. If that flow is unavailable Gambit is preview-only. Hosted signing and live API behavior were not tested.

## Fixture cases

The JSON in [`fixtures/`](fixtures/) records arguments, exact HTTP methods/hosts/paths/queries, relevant headers, mock status/headers/bodies, and full expected data or error codes. Empty exchanges assert no HTTP. Signed cases verify the dynamic timestamp and MAC with `header_signed_by`, using deliberately noncredential test values. There are no chain reads or execution legs to record.

| Fixture (`.json`) | Expected result |
|---|---|
| `find-football-markets` | Encoded search, default limit, market field fallbacks, volume threshold, and host key injection without a signature |
| `find-upstream-error` | Limitless 503 → `upstream_status` |
| `analyze-positive-edge` | Case-insensitive team match, best bookmaker price, +15.0% strong value |
| `analyze-no-value` | Custom league and away-team match, −1.0% fair price |
| `analyze-without-odds` | No Odds API call; market and risk data with a null comparison |
| `bets-open` | Host-injected key and valid HMAC; two positions and signed P&L |
| `bets-empty` | Explicit fallback key and valid host HMAC; empty portfolio and legacy zero formatting |
| `bets-missing-secret` | Missing Limitless signing slot → `missing_secret` before HTTP |
| `bets-credential-conflict` | Explicit secret plus configured slot → `credential_override_conflict` before HTTP |
| `preview-below-minimum` | Below $1 → `min_bet` before HTTP |
| `preview-at-minimum` | $1 accepted, zero depth warning, preview only |
| `preview-at-maximum` | $10,000 accepted, exact 2× depth is not thin, preview only |
| `preview-above-maximum` | Above $10,000 → `max_bet` before HTTP |
| `preview-thin-liquidity` | Lowercase YES, asks counted through the 5% threshold, thin-depth warning and payout |
| `preview-orderbook-unavailable` | Orderbook 503, unverified depth warning and preview only |
| `upcoming-big-matches` | Odds and Limitless comparison; one failed cross-reference does not discard the other match |
| `upcoming-legacy-key` | Unconfigured slot accepts an encoded explicit Odds key; custom league/region and no matches |
| `market-pulse` | Soccer alias, aggregate volume/sentiment, and top five by volume |

## Next.js follow-up (not applied)

1. **`package.json`, `package-lock.json`:** Upgrade `@aomi-labs/client` to `2.0.4`. Remove the unused legacy `@aomi-labs/react` dependency, which pins a separate v0 client and expects a newer `@assistant-ui/react` than the repo uses. Keep the existing `viem` dependency.
2. **`src/app/chat/AomiChat.tsx`:** Replace the `app: "default"` binding with one `Aomi` client and a retained `aomi.agent.thread(savedThreadId)` per chat. Use the actual, active **agent** slug, not the package ID. Send and render the v2 turn:

   ```ts
   const { reply, state, commits, threadId } = await thread.send(text, {
     target: { agent: agentSlug }, // "<publisher>/<agent>"
   });
   ```

   Render `reply`, not `result.messages.slice(messages.length)`. Reopen with `aomi.agent.thread(threadId)` and use `thread.history()` for existing text and tool steps. The lower-level v2 constructor is still exported as `Session` (an alias for `ClientSession`); `AgentSession` is only a summary type. If using `aomi.agent.openSession(threadId, { target })` for live updates, `getSnapshot().messages` contains `MessageEvent`s with `sender` and string `content`. Close an opened session on cleanup.
3. **`src/app/chat/AomiChat.tsx` wallet/auth:** The current `eth_requestAccounts` plus an address in `userState` does not sign in or sign a commit. Wrap the injected provider in a Base viem wallet client (`createWalletClient` with `custom(provider)`), adapt it with `viemSigner` from `@aomi-labs/client/viem`, and pass `signer: { evm: viemSigner(walletClient) }` to `Aomi`. For connected-wallet sign-in, use `createSiweAccountAuthAdapter({ getSigner })`: `getSigner` returns `address`, `chainId: 8453`, and `signMessage(message)` delegated to the wallet client. Pass `createAccountSessionProvider({ baseUrl, adapter })` as `getAccountBearer` to `Aomi`. Use the signed-in account's connected wallet ID in the first turn's `userState.wallet_pick.evm` if picking a wallet; to switch an existing thread use `aomi.account.wallets.use(walletId, { thread: threadId })`.
4. **`src/app/chat/AomiChat.tsx` approvals:** A preview must not open a wallet prompt. Send the user's separate preview confirmation on the same thread. When the host returns `awaiting_approval`, show its commit review and require separate approval. For a connected-wallet commit use `commit.canSign()` and `commit.sign(undefined, { expectedVersion: shown.version, expectedReviewDigest: shown.review?.digest })`, where `shown` is the `commit.view` the user reviewed. Use `commit.reject()` on denial, or the host `commit.signUrl` if signing cannot be handled in the page. Refresh for the host continuation; commit settlement alone is not a Limitless order acknowledgment.

   If the host delivers the signature request as an off-chain Action instead, use `aomi.agent.run(text, { sessionId: thread.id, target })` and listen for `run.on("action", ...)`. Use `run.session.actions.execute(action.id)` only after review and approval, or `run.reject(action.id, reason)` on denial. Do not construct or sign an order from the Gambit preview.
5. **`next.config.ts`, `.env.example`:** Replace the hardcoded `/aomi` → `https://chat.aomi.dev` rewrite. For a direct SDK connection remove the rewrite and set `baseUrl` from `NEXT_PUBLIC_AOMI_BACKEND_URL` (the published v2 production URL is `https://aomi.chat`). Add `NEXT_PUBLIC_AOMI_AGENT_SLUG` and allow the deployed frontend origin on the agent. Remove the `NEXT_PUBLIC_AOMI_API_KEY` pattern: public agents do not need a key; keep any private agent key server-side. Do not add any of the three person slots to Next.js env files.
6. **Aomi host (not a Next.js source change):** Make `ryjen1/gambit` available to the active agent, or enable it in the signed-in user's Library. Instruct the agent to use the Gambit skill, enable its host Limitless execution flow on Base if placement is desired, and configure the three person slots for the signed-in user in Aomi. No agent slug or deployed package was created by this migration.

## Verification output

Validated on macOS arm64 with `rustc 1.98.1 (48a229cea 2026-09-01)` and `aomi --version` reporting `2.0.1`.

`aomi build doctor` (exit 0, with `AOMI_BUILD_CORE`):

```text
warn  plugin  the folder is not named after the package gambit
```

`aomi build test` (exit 0, with `AOMI_BUILD_CORE` after the direct WASI build):

```text
    Finished `release` profile [optimized] target(s) in 0.05s
gambit  18 passed, 0 failed
pass  analyze-no-value
pass  analyze-positive-edge
pass  analyze-without-odds
pass  bets-credential-conflict
pass  bets-empty
pass  bets-missing-secret
pass  bets-open
pass  find-football-markets
pass  find-upstream-error
pass  market-pulse
pass  preview-above-maximum
pass  preview-at-maximum
pass  preview-at-minimum
pass  preview-below-minimum
pass  preview-orderbook-unavailable
pass  preview-thin-liquidity
pass  upcoming-big-matches
pass  upcoming-legacy-key
legs  0 pass, 0 fail, 0 host
checked only at publish
  evaluator deployments compared with Aomi's built-in rows
  [onchain] checks on tokens in Aomi's catalogue (a transfer or approve check there is refused)
  verify coverage: whether builtin/evm|svm/<protocol> covers each verify write
checked only when staged
  Aomi's built-in rows and evaluators: verify writes, guards.json evaluators and tables, calls no [onchain] write declares
  approval token standards from the host catalogue and other verified packages; approvals of any catalogue ERC-20 (approval_spender = true)
  Solana token-account owners (token_owner checks)
  signature chain scope, signer and continuation
  the full assessment: approval exposure, nested calls, simulation
```

`cargo build --locked --release --target wasm32-wasip2` (exit 0, from `plugin/`):

```text
   Compiling gambit v0.1.0 (/Users/user/Developer/personal/Gambit/Gambit/plugin)
    Finished `release` profile [optimized] target(s) in 1.42s
```

`cargo test --locked` (exit 0, from `plugin/`; one native test drives all 18 fixtures):

```text
   Compiling gambit v0.1.0 (/Users/user/Developer/personal/Gambit/Gambit/plugin)
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.81s
     Running unittests src/lib.rs (target/debug/deps/gambit-b08e115f64bfebc6)

running 1 test
test tests::fixtures ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.02s
```

For comparison, the bundled core in CLI 2.0.1 returned this for `aomi build doctor` (exit 1, **without** `AOMI_BUILD_CORE`):

```text
error  plugin  [manifest_invalid] aomi.toml: missing field `world`
in `package`

error: doctor found errors
```
