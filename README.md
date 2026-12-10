# Gambit

**Explore year-round prediction markets on [Limitless](https://limitless.exchange) on Base.** Browse current markets, compare indicative prices, and read the exact rules that decide the outcome. No wallet, API key, or Aomi account is needed to explore.

## Run locally

Use Node.js 22.18 or newer:

```sh
npm ci
npm run dev
```

1. Open [localhost:3000](http://localhost:3000). Browse a category from Limitless or search for a topic, then open a market. A group lists its individual outcomes; open one to see its own price and settlement rules.
2. Select **Ask Gambit** to draft a question about the selected market. A price preview, where available, is also a draft. Nothing is sent until you press **Send**.
3. Chat uses [staging Aomi](https://staging.aomi.chat). Sign in with your linked wallet. If prompted, enter the invite code from the person who shared Gambit and select **Unlock**. Chat opens on the same page, and your draft isn’t sent until you press **Send**. The wallet prompt signs a login message, not a transaction.
4. Try a suggested question or write your own. Market questions don’t need any further setup. **Show my positions** is optional and uses your Limitless account, not the wallet you signed in with.

Explore fetches public Limitless data server-side. Categories and markets come from the provider, not a seasonal list in the frontend. Search labels related results, and an unavailable feed is not shown as an empty one. Market quotes are indicative prices per $1 share, not guaranteed fills or a spot-price feed.

**Staging status:** Gambit `0.1.1` (release 2) is live and unlisted on staging. New Chat testers need an activation code. Explore reads Limitless directly and doesn’t depend on Aomi. See the [validation record](plugin/README.md#verification-output) and [release 1 limitations](plugin/README.md#staging-release-1) for older replies.

## Aomi plugin

The Rust package is read-only. It uses Limitless for discovery, analysis, previews, and signed position reads. The Odds API is optional context for a matching sports event, not a requirement for other market categories.

| Tool | What it does |
|---|---|
| `gambit_find_football_markets` | Search Limitless for a topic, team, or event. Its historical name is unchanged; queries aren’t limited to football. |
| `gambit_analyze_value_bet` | Read an individual market’s quotes and risks. Compare bookmaker odds only for a matching event and outcome. |
| `gambit_place_bet_simplified` | Return a single-bet preview with cost, potential payout, and liquidity warnings. Never executes. |
| `gambit_get_my_bets_summary` | Summarize readable positions and flag incomplete holdings or valuations. |
| `gambit_get_upcoming_big_matches` | Look up a specified sport or league in The Odds API and cross-reference matching Limitless markets. |
| `gambit_market_pulse` | Summarize volume and quotes in a category’s search results, not the whole market. |

### Credentials

If you use the optional private or odds features, configure the slots in your own **staging Library → Gambit → Your secrets**. Do not paste values into chat or put them in frontend environment variables.

| Slot | Used for |
|---|---|
| `ODDS_API_KEY` | Optional bookmaker comparisons and upcoming matches |
| `LIMITLESS_API_KEY` | Limitless Token ID for signed portfolio reads |
| `LIMITLESS_API_SECRET` | Base64 HMAC secret for signed portfolio reads |

Limitless does not document a read-only scoped token. You do not need to create or share a token to browse markets or read rules.

### Safety

- Preview bounds are **$1–$10,000 USDC, inclusive**. The preview warns when qualifying depth is below **2×** the requested shares, and separately when depth cannot be verified.
- Gambit’s local chat does not stage, approve, sign, or submit orders. In a separate Aomi host with Limitless execution enabled, explicit confirmation of the exact preview must precede any host order flow. Changed terms require a new preview and confirmation. Wallet signing belongs to the host’s `commit_eip712`; report placement only when Limitless confirms it.
- Parlays are **HIGH RISK** and are not supported by the preview tool. See [Gambit’s skill](plugin/skills/gambit.md) for the full rules.

## Development

- `npm test` checks the market parser and staging invite redemption. `npm run build` validates the Next.js app. The [browser smoke test](plugin/README.md#browser-smoke-test) uses live public markets and mock staging and wallet responses.
- **Unlock** uses the wallet session to redeem the code server-side on staging. It only enables reviewed, read-only Gambit releases and never stores the invite, wallet session, or a builder key.
- See [plugin/README.md](plugin/README.md#build-and-test-locally) for the SDK 8 Git pin, Rust 1.98 `wasm32-wasip2` build, Aomi CLI 2.0.1, and exact sandbox exchanges.

Originally built for [OpenPandora Early Forge](https://t.me/openpandora) using the [Aomi SDK](https://github.com/aomi-labs/aomi-sdk). MIT licensed.
