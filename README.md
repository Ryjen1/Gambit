# Gambit

**Custom Aomi SDK plugin that combines bookmaker odds with Limitless Exchange data to help football fans find value bets through natural language.**

Built for [OpenPandora Early Forge](https://t.me/openpandora) using [Aomi SDK](https://github.com/aomi-labs/aomi-sdk).

The Rust plugin has been migrated to SDK 8. See [plugin/README.md](plugin/README.md) for local validation, compatibility notes, and the pending frontend wiring. The Next.js chat in this checkout still uses the legacy client.

## What is Gambit?

Gambit is a custom Rust plugin for the Aomi runtime that helps football fans analyze and bet on prediction markets through natural language. It's a **multi-source analysis engine** — it pulls real-world bookmaker odds from The Odds API, compares them with Limitless Exchange market prices, and calculates where the market is mispriced.

**Persona**: A football fan watching the World Cup who wants to bet on matches but finds crypto prediction markets intimidating.

## How It Works — With a Configured Aomi Agent

```
User types "Bet $10 on Argentina"
         │
         ▼
┌─────────────────────────┐
│  Wallet (MetaMask /     │  User connects via browser wallet
│  Coinbase Wallet)       │  EIP-1193 eth_requestAccounts
└────────┬────────────────┘
         │
         ▼
┌─────────────────────────┐
│  Aomi Runtime (hosted)  │  Receives user message
│  Claude Sonnet decides  │  "I need to call gambit_place_bet_simplified"
│  which tool to call     │
└────────┬────────────────┘
         │
         ▼
┌─────────────────────────┐
│  Gambit Plugin (Rust)   │  Our code runs:
│  gambit_place_bet_      │  1. GET api.limitless.exchange/markets/argentina
│  simplified()           │  2. GET api.limitless.exchange/markets/argentina/orderbook
│                         │  3. Calculate: $10 / $0.71 = 14.08 shares
│                         │  4. Return preview JSON
└────────┬────────────────┘
         │
         ▼
┌─────────────────────────┐
│  Aomi Runtime           │  Formats preview for user
│  "Here's your bet       │  User confirms
│   preview..."           │
└────────┬────────────────┘
         │
         ▼
┌─────────────────────────┐
│  Aomi host integration  │  Limitless execution, not Gambit
│  1. Prepare order       │  Only after preview confirmation
│  2. Request signature   │  Uses the user's wallet on Base
│  3. Submit to Limitless │  Report the API-confirmed result
└────────┬────────────────┘
         │
         ▼
┌─────────────────────────┐
│  Limitless Exchange     │  Smart contracts on Base
│  (Base L2)              │  CLOB order matching
│  USDC collateral        │  Conditional token settlement
└─────────────────────────┘
```

### What we built vs what others provide

| | We built | Aomi provides | Limitless provides |
|---|---|---|---|
| **Plugin tools** | 6 Rust tools | Runtime loads them | — |
| **API client** | Market data and signed position reads | Sandboxed HTTP and secret handling | The API itself |
| **Analysis** | Edge calculation, value bet detection | — | — |
| **Safety** | Amount limits, liquidity checks | — | — |
| **Wallet** | — | Host integration and `commit_eip712` | — |
| **LLM** | — | Claude Sonnet | — |
| **Smart contracts** | — | — | CLOB on Base |

Gambit only reads HTTP APIs and builds previews. Placing a real bet requires a separately enabled Limitless integration on the Aomi host. The host's EVM execution harness requests wallet signatures; Gambit neither signs nor submits orders.

## How Gambit Uses Aomi SDK

Gambit is a **custom Rust plugin** built with `aomi-sdk`. It's not a wrapper around the existing `limitless` plugin — it's original code that adds multi-source intelligence.

### Plugin structure

- [`plugin/aomi.toml`](plugin/aomi.toml) declares the package, HTTP hosts, and three person-owned credentials.
- [`plugin/src/lib.rs`](plugin/src/lib.rs) exports six tools as a WASI component with SDK 8's `package!` macro.
- [`plugin/src/tool.rs`](plugin/src/tool.rs) implements discovery, analysis, positions, and bet previews. Tool names and structured results are unchanged.
- [`plugin/src/client.rs`](plugin/src/client.rs) uses SDK sandbox HTTP for the two APIs; [`plugin/src/auth.rs`](plugin/src/auth.rs) uses host HMAC for configured Limitless secrets.
- [`plugin/skills/gambit.md`](plugin/skills/gambit.md) contains the full Rust plugin preamble and the host execution rules.

### Key difference from the existing `limitless` plugin

| | `limitless` plugin | `gambit` plugin |
|---|---|---|
| **Data sources** | Limitless API only | Limitless + The Odds API |
| **Tools** | 9 raw API wrappers | 6 high-level persona tools |
| **Analysis** | None (passthrough) | Edge calculation, value bet detection |
| **Safety** | Basic | Amount limits, liquidity checks, preview-before-sign |
| **Output** | Raw API JSON | Structured data with plain-English summaries |
| **Auth** | HMAC for Limitless | HMAC for Limitless + API key for Odds API |

## The 6 Tools

### 1. `gambit_find_football_markets(query)`
Search Limitless for football markets. Returns simplified results with YES/NO prices, volume, and expiration.

### 2. `gambit_analyze_value_bet(slug)`
**Core intelligence tool.** Fetches Limitless market data + bookmaker odds, calculates edge (mispricing), recommends BUY YES/NO. Returns structured analysis with risk assessment.

### 3. `gambit_place_bet_simplified(amount_usd, slug, outcome)`
Fetches the market and orderbook, then returns a cost, payout, and risk preview. **Does not execute**. Enforces $1–$10,000 USDC in Rust.

### 4. `gambit_get_my_bets_summary()`
Fetches open positions via HMAC-signed endpoint, formats as plain English: "You have 3 open bets. Invested: $45. Value: $52. P&L: +$7."

### 5. `gambit_get_upcoming_big_matches()`
**Multi-source tool.** Fetches today's football matches from The Odds API, cross-references with Limitless markets, shows which matches have prediction markets + odds comparison + edge calculation.

### 6. `gambit_market_pulse(category)`
Aggregate volume, sentiment, top markets for a category (football/crypto/politics).

## Safety (Enforced in Rust)

- **Max bet**: $10,000 USDC (hard limit in tool code)
- **Min bet**: $1 USDC
- **Liquidity check**: warns if qualifying orderbook depth is less than twice the requested shares or cannot be verified
- **Preview-first**: `gambit_place_bet_simplified` returns a preview, never executes directly
- **Auth validation**: checks API key presence before signed calls

## Quick Start

```bash
# Clone
git clone https://github.com/Ryjen1/Gambit.git
cd Gambit

# Frontend
npm install
npm run dev
# Open the local URL printed by Next.js.
```

For the plugin build and tests, use the [SDK 8 setup](plugin/README.md#build-and-test-locally) with Rust 1.98 and Aomi CLI 2.0.1.

## Plugin Credentials

Configure these in the signed-in user's Aomi package settings, not in `.env.local` or chat.

| Slot | Used for |
|---|---|
| `ODDS_API_KEY` | Bookmaker odds in analysis and upcoming matches |
| `LIMITLESS_API_KEY` | Signed Limitless portfolio reads |
| `LIMITLESS_API_SECRET` | Base64 HMAC secret for the portfolio request signature |

## Tech Stack

| Layer | Technology |
|---|---|
| Wallet | MetaMask / Coinbase Wallet (EIP-1193, non-custodial) |
| Frontend | Next.js 15, React 19, TypeScript |
| AI Runtime | Aomi (hosted) — Claude Sonnet |
| Plugin | Rust 1.98, `aomi-sdk` 8, `wasm32-wasip2` |
| Data Sources | Limitless Exchange API + The Odds API |
| Blockchain | Base L2 (via the Aomi host integration) |

## Submission

- **GitHub**: [github.com/Ryjen1/Gambit](https://github.com/Ryjen1/Gambit)
- **Plugin**: `plugin/` — custom Rust plugin built with aomi-sdk
- **Frontend**: root — Next.js landing page + chat UI
- **Preamble**: [`plugin/skills/gambit.md`](plugin/skills/gambit.md) — football fan persona + analysis and safety rules

## Built For

OpenPandora Early Forge — May 20-30, 2026

## License

MIT
