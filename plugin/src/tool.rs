use crate::client::{
    decimal_to_prob, edge, limitless_positions, limitless_public, market_price, market_title,
    market_volume, near_ask_depth, odds_api, pct, price_label, search_markets, urlencode,
};
use aomi_sdk::{Ctx, Outcome, Result, Tool, err};
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Value, json};

fn ok(value: Value) -> Result<Outcome> {
    Ok(Outcome::data(json!({ "source": "gambit", "data": value })))
}

const MAX_BET: f64 = 10_000.0;
const MIN_BET: f64 = 1.0;
// Preserve defaults for older callers; the skill supplies an explicit sport.
const LEGACY_SPORT: &str = "soccer_fifa_world_cup";

fn array(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

// ============================================================================
// Tool 1: gambit_find_football_markets
// ============================================================================

pub(crate) struct FindFootballMarkets;

#[derive(Debug, Deserialize, JsonSchema)]
pub(crate) struct FindFootballMarketsArgs {
    /// Search query: a team, league, event, or other Limitless market topic.
    pub query: String,
    #[serde(default)]
    pub limit: Option<i64>,
}

impl Tool for FindFootballMarkets {
    type Args = FindFootballMarketsArgs;
    const NAME: &'static str = "find_football_markets";
    const DESCRIPTION: &'static str = "Search public Limitless markets by topic, team, or event. The historical tool name includes football but queries are not limited to sports. Returns simplified quotes where available, volume, and expiration.";

    async fn run(args: Self::Args, _ctx: &Ctx) -> Result<Outcome> {
        let limit = args.limit.unwrap_or(10);
        let path = format!(
            "/markets/search?query={}&limit={}",
            urlencode(&args.query),
            limit
        );
        let resp = limitless_public(&path).await?;

        let markets: Vec<Value> = search_markets(&resp)?
            .iter()
            .map(|m| {
                json!({
                    "title": market_title(m),
                    "slug": m.get("slug").and_then(|v| v.as_str()).unwrap_or(""),
                    "yes": price_label(market_price(m, 0)),
                    "no": price_label(market_price(m, 1)),
                    "volume_usd": market_volume(m),
                    "expires": m["endDate"].as_str().or_else(|| m["expirationDate"].as_str()).unwrap_or(""),
                    "has_liquidity": market_volume(m) > 100.0,
                })
            })
            .collect();

        ok(json!({
            "query": args.query,
            "count": markets.len(),
            "markets": markets,
        }))
    }
}

// ============================================================================
// Tool 2: gambit_analyze_value_bet
// ============================================================================

pub(crate) struct AnalyzeValueBet;

#[derive(Deserialize, JsonSchema)]
pub(crate) struct AnalyzeValueBetArgs {
    pub slug: String,
    #[serde(default)]
    #[schemars(skip)]
    pub odds_api_key: Option<String>,
    #[serde(default)]
    pub home_team: Option<String>,
    #[serde(default)]
    pub away_team: Option<String>,
    #[serde(default)]
    pub sport: Option<String>,
}

impl Tool for AnalyzeValueBet {
    type Args = AnalyzeValueBetArgs;
    const NAME: &'static str = "analyze_value_bet";
    const DESCRIPTION: &'static str = "Analyze one Limitless market's quoted prices, volume, and risks. Optionally compare implied bookmaker odds for a matching sports event; pass its sport key and team name(s). Works without an Odds API key.";

    async fn run(args: Self::Args, _ctx: &Ctx) -> Result<Outcome> {
        // Fetch Limitless market
        let market_path = format!("/markets/{}", urlencode(&args.slug));
        let market = limitless_public(&market_path).await?;
        let yes = market_price(&market, 0);
        let no = market_price(&market, 1);

        // Try bookmaker comparison
        let mut bookmaker = json!(null);
        let home_hint = args
            .home_team
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let away_hint = args
            .away_team
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let has_team = home_hint.is_some() || away_hint.is_some();
        let legacy = market.get("tradeType").is_none();
        let sport = args
            .sport
            .as_deref()
            .or_else(|| (has_team && legacy).then_some(LEGACY_SPORT));
        if let (Some(yes), Some(sport), true) = (yes, sport, has_team)
            && let Ok(data) = odds_api(
                &format!(
                    "/sports/{}/odds/?regions=us,uk,eu&markets=h2h&oddsFormat=decimal",
                    urlencode(sport)
                ),
                args.odds_api_key.as_deref(),
            )
            .await
        {
            for m in array(&data) {
                let home = m.get("home_team").and_then(|v| v.as_str()).unwrap_or("");
                let away = m.get("away_team").and_then(|v| v.as_str()).unwrap_or("");

                let home_match =
                    home_hint.is_none_or(|h| home.to_lowercase().contains(&h.to_lowercase()));
                let away_match =
                    away_hint.is_none_or(|a| away.to_lowercase().contains(&a.to_lowercase()));
                if home_match
                    && away_match
                    && (legacy || market_matches_home_win(&market, m, home, away))
                {
                    let mut best_home = 0.0_f64;
                    if let Some(bks) = m.get("bookmakers").and_then(|v| v.as_array()) {
                        for bk in bks {
                            if let Some(markets) = bk.get("markets").and_then(|v| v.as_array()) {
                                for bm in markets {
                                    if let Some(outcomes) =
                                        bm.get("outcomes").and_then(|v| v.as_array())
                                    {
                                        for o in outcomes {
                                            let name = o
                                                .get("name")
                                                .and_then(|v| v.as_str())
                                                .unwrap_or("");
                                            let price = o
                                                .get("price")
                                                .and_then(|v| v.as_f64())
                                                .unwrap_or(0.0);
                                            if name == home && price > best_home {
                                                best_home = price;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    if best_home <= 1.0 {
                        continue;
                    }
                    let home_prob = decimal_to_prob(best_home);
                    let home_edge = edge(home_prob, yes);
                    let rec = if home_edge > 0.1 {
                        format!(
                            "STRONG VALUE — Limitless underprices YES by {:.0}%. Consider BUY YES.",
                            home_edge * 100.0
                        )
                    } else if home_edge > 0.05 {
                        format!("SLIGHT VALUE — {:.0}% edge on YES.", home_edge * 100.0)
                    } else if home_edge < -0.1 {
                        format!(
                            "OVERPRICED — Limitless overprices YES by {:.0}%. Consider BUY NO.",
                            home_edge.abs() * 100.0
                        )
                    } else {
                        "FAIR PRICE — No clear edge.".to_string()
                    };

                    bookmaker = json!({
                        "home": home, "away": away,
                        "bookmaker_decimal": format!("{:.2}", best_home),
                        "bookmaker_prob": pct(home_prob),
                        "limitless_yes": pct(yes),
                        "edge": format!("{:+.1}%", home_edge * 100.0),
                        "is_value": home_edge > 0.05,
                        "recommendation": rec,
                    });
                    break;
                }
            }
        }

        let mut risks = Vec::new();
        if market_volume(&market) < 100.0 {
            risks.push("Thin volume.".to_string());
        }
        if yes.is_some_and(|p| p > 0.85) {
            risks.push("Heavy favorite — low return.".to_string());
        }
        if yes.is_some_and(|p| p < 0.15) {
            risks.push("Long shot — unlikely to hit.".to_string());
        }
        if yes.is_none() {
            risks.push(
                "No individual YES quote. Check the market or choose a specific outcome."
                    .to_string(),
            );
        }

        ok(json!({
            "market": {
                "title": market_title(&market),
                "slug": args.slug,
                "yes": price_label(yes), "no": price_label(no),
                "volume_usd": market_volume(&market),
            },
            "bookmaker_comparison": bookmaker,
            "risks": risks,
        }))
    }
}

fn market_matches_home_win(market: &Value, event: &Value, home: &str, away: &str) -> bool {
    if home.is_empty() || away.is_empty() {
        return false;
    }
    let meta = &market["metadata"];
    if let Some(kickoff) = meta["startMatchTimestampInUTC"].as_i64() {
        // Compare scheduled kickoffs when Limitless supplies one. Team names
        // alone can refer to a different meeting, even in the same league.
        let same_event = event["commence_time"]
            .as_str()
            .and_then(|time| chrono::DateTime::parse_from_rfc3339(time).ok())
            .is_some_and(|time| time.timestamp().abs_diff(kickoff) <= 3600);
        if !same_event {
            return false;
        }
    }
    // Do not compare a draw or away selection to a bookmaker's home odds.
    let title = market_title(market);
    title.eq_ignore_ascii_case(&format!("Will {home} beat {away}?"))
        || (title.eq_ignore_ascii_case(home)
            && meta["marketType"] == "match_winner"
            && meta["homeTeam"]
                .as_str()
                .is_some_and(|team| team.eq_ignore_ascii_case(home))
            && meta["awayTeam"]
                .as_str()
                .is_some_and(|team| team.eq_ignore_ascii_case(away)))
}

// ============================================================================
// Tool 3: gambit_place_bet_simplified — preview, NOT execution
// ============================================================================

pub(crate) struct PlaceBetSimplified;

#[derive(Debug, Deserialize, JsonSchema)]
pub(crate) struct PlaceBetSimplifiedArgs {
    pub amount_usd: f64,
    pub slug: String,
    pub outcome: String,
}

impl Tool for PlaceBetSimplified {
    type Args = PlaceBetSimplifiedArgs;
    const NAME: &'static str = "place_bet_simplified";
    const DESCRIPTION: &'static str = "Build a bet preview: fetches market, checks liquidity, calculates cost/payout/risk. Returns a PREVIEW — does NOT execute. Safety: $1-$10,000 limits, thin liquidity warnings.";

    async fn run(args: Self::Args, _ctx: &Ctx) -> Result<Outcome> {
        // Safety checks
        if args.amount_usd < MIN_BET {
            return Err(err("min_bet", format!("[gambit] min bet is ${MIN_BET}.")));
        }
        if args.amount_usd > MAX_BET {
            return Err(err("max_bet", format!("[gambit] max bet is ${MAX_BET}.")));
        }
        let outcome = args.outcome.to_uppercase();
        if !matches!(outcome.as_str(), "YES" | "NO") {
            return Err(err(
                "invalid_outcome",
                "[gambit] outcome must be YES or NO.",
            ));
        }

        let market = limitless_public(&format!("/markets/{}", urlencode(&args.slug))).await?;
        if market["expired"] == true
            || market["expirationTimestamp"]
                .as_i64()
                .is_some_and(|time| time <= chrono::Utc::now().timestamp_millis())
            || matches!(
                market["status"].as_str(),
                Some("RESOLVED" | "CLOSED" | "CANCELLED" | "CANCELED" | "EXPIRED")
            )
        {
            return Err(err(
                "market_closed",
                "[gambit] This market has closed. No preview is available.",
            ));
        }
        let buy_no = outcome == "NO";
        let price = market_price(&market, usize::from(buy_no)).filter(|p| *p > 0.0 && *p < 1.0)
            .ok_or_else(|| err("invalid_price", "[gambit] No valid price for this side. If this is a group, choose one of its outcomes."))?;

        // Check orderbook
        let ob = limitless_public(&format!("/markets/{}/orderbook", urlencode(&args.slug)))
            .await
            .unwrap_or(json!({}));
        let near_depth = near_ask_depth(&ob, price, buy_no, market["tradeType"] == "clob");
        let depth = near_depth.unwrap_or(0.0);

        let shares = args.amount_usd / price;
        let payout = shares;
        let profit = payout - args.amount_usd;
        let ret = (profit / args.amount_usd) * 100.0;
        let vol = market_volume(&market);

        let mut warnings = Vec::new();
        if args.amount_usd > 50.0 {
            warnings.push("Large bet.".to_string());
        }
        if vol < 100.0 {
            warnings.push("Low volume.".to_string());
        }
        // Compare the qualifying ask depth and bet size in the same unit (shares).
        if near_depth.is_none() {
            warnings
                .push("Orderbook depth unavailable. Liquidity could not be verified.".to_string());
        } else if depth < shares * 2.0 {
            warnings.push(format!("Thin liquidity ({depth:.0} shares available)."));
        }
        if price > 0.85 {
            warnings.push("Heavy favorite.".to_string());
        }
        if price < 0.15 {
            warnings.push("Long shot.".to_string());
        }

        ok(json!({
            "stage": "preview",
            "message": "PREVIEW only. No order placed.",
            "market": { "title": market_title(&market), "slug": args.slug },
            "bet": { "outcome": outcome, "price": pct(price), "amount": format!("${:.2}", args.amount_usd), "shares": format!("{:.2}", shares) },
            "potential": { "payout": format!("${:.2}", payout), "profit": format!("${:.2}", profit), "return_pct": format!("{:.1}%", ret) },
            "liquidity": { "volume_usd": vol, "depth_shares": depth },
            "warnings": warnings,
        }))
    }
}

// ============================================================================
// Tool 4: gambit_get_my_bets_summary — plain English portfolio summary
// ============================================================================

pub(crate) struct GetMyBetsSummary;

#[derive(Deserialize, JsonSchema)]
pub(crate) struct GetMyBetsSummaryArgs {
    #[serde(default)]
    #[schemars(skip)]
    pub api_key: Option<String>,
    #[serde(default)]
    #[schemars(skip)]
    pub api_secret: Option<String>,
}

impl Tool for GetMyBetsSummary {
    type Args = GetMyBetsSummaryArgs;
    const NAME: &'static str = "get_my_bets_summary";
    const DESCRIPTION: &'static str = "Plain-English summary of your open bets. Shows market, outcome, entry, current price, P&L. Requires Limitless API key + secret.";

    async fn run(args: Self::Args, _ctx: &Ctx) -> Result<Outcome> {
        let data = limitless_positions(args.api_key.as_deref(), args.api_secret.as_deref()).await?;
        ok(crate::portfolio::summarize(&data)?)
    }
}

// ============================================================================
// Tool 5: gambit_get_upcoming_big_matches — matches + Limitless cross-reference
// ============================================================================

pub(crate) struct GetUpcomingBigMatches;

#[derive(Deserialize, JsonSchema)]
pub(crate) struct GetUpcomingBigMatchesArgs {
    #[serde(default)]
    #[schemars(skip)]
    pub odds_api_key: Option<String>,
    #[serde(default)]
    pub sport: Option<String>,
    #[serde(default)]
    pub region: Option<String>,
}

impl Tool for GetUpcomingBigMatches {
    type Args = GetUpcomingBigMatchesArgs;
    const NAME: &'static str = "get_upcoming_big_matches";
    const DESCRIPTION: &'static str = "Upcoming matches for a specified Odds API sport or league. Cross-references matching Limitless markets and bookmaker odds. Pass the requested sport key. Requires an Odds API key.";

    async fn run(args: Self::Args, _ctx: &Ctx) -> Result<Outcome> {
        let sport = args.sport.as_deref().unwrap_or(LEGACY_SPORT);
        let region = args.region.unwrap_or_else(|| "us".to_string());

        let data = odds_api(
            &format!(
                "/sports/{}/odds/?regions={}&markets=h2h&oddsFormat=decimal",
                urlencode(sport),
                urlencode(&region)
            ),
            args.odds_api_key.as_deref(),
        )
        .await?;
        let mut results = Vec::new();

        for m in array(&data) {
            let home = m.get("home_team").and_then(|v| v.as_str()).unwrap_or("?");
            let away = m.get("away_team").and_then(|v| v.as_str()).unwrap_or("?");

            let mut best_home = 0.0_f64;
            let mut best_away = 0.0_f64;
            let mut bk_count = 0;
            if let Some(bks) = m.get("bookmakers").and_then(|v| v.as_array()) {
                bk_count = bks.len();
                for bk in bks {
                    if let Some(markets) = bk.get("markets").and_then(|v| v.as_array()) {
                        for bm in markets {
                            if let Some(outcomes) = bm.get("outcomes").and_then(|v| v.as_array()) {
                                for o in outcomes {
                                    let name = o.get("name").and_then(|v| v.as_str()).unwrap_or("");
                                    let price =
                                        o.get("price").and_then(|v| v.as_f64()).unwrap_or(0.0);
                                    if name == home && price > best_home {
                                        best_home = price;
                                    }
                                    if name == away && price > best_away {
                                        best_away = price;
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Search Limitless
            let search = limitless_public(&format!(
                "/markets/search?query={}&limit=3",
                urlencode(&format!("{} {}", home, away))
            ))
            .await
            .unwrap_or(json!([]));
            let matched: Vec<Value> = search_markets(&search)
                .unwrap_or_default()
                .iter()
                .filter_map(|lm| {
                    let lm_yes = market_price(lm, 0)?;
                    if best_home <= 1.0
                        || (lm.get("tradeType").is_some()
                            && !market_matches_home_win(lm, m, home, away))
                    {
                        return None;
                    }
                    let hp = decimal_to_prob(best_home);
                    Some(json!({
                        "title": market_title(lm),
                        "slug": lm.get("slug").and_then(|v| v.as_str()).unwrap_or(""),
                        "limitless_yes": pct(lm_yes),
                        "bookmaker_prob": pct(hp),
                        "edge": format!("{:+.1}%", edge(hp, lm_yes) * 100.0),
                        "is_value": edge(hp, lm_yes) > 0.05,
                    }))
                })
                .collect();

            results.push(json!({
                    "match": format!("{} vs {}", home, away),
                    "kickoff": m.get("commence_time").and_then(|v| v.as_str()).unwrap_or(""),
                    "bookmakers": bk_count,
                    "best_odds": { "home": format!("{:.2}", best_home), "away": format!("{:.2}", best_away) },
                    "limitless_markets": matched,
                    "has_market": !matched.is_empty(),
                }));
        }

        let with_markets = results
            .iter()
            .filter(|r| r["has_market"].as_bool().unwrap_or(false))
            .count();
        ok(json!({
            "sport": sport,
            "total_matches": results.len(),
            "with_markets": with_markets,
            "matches": results,
        }))
    }
}

// ============================================================================
// Tool 6: gambit_market_pulse
// ============================================================================

pub(crate) struct MarketPulse;

#[derive(Debug, Deserialize, JsonSchema)]
pub(crate) struct MarketPulseArgs {
    pub category: String,
    #[serde(default)]
    pub limit: Option<i64>,
}

impl Tool for MarketPulse {
    type Args = MarketPulseArgs;
    const NAME: &'static str = "market_pulse";
    const DESCRIPTION: &'static str = "Get the pulse of a market category — aggregate volume, sentiment, top markets. Use when user asks 'what's hot'. Public.";

    async fn run(args: Self::Args, _ctx: &Ctx) -> Result<Outcome> {
        let limit = args.limit.unwrap_or(20);
        let query = match args.category.to_lowercase().as_str() {
            "football" | "soccer" => "football soccer",
            "crypto" => "bitcoin ethereum crypto price",
            "politics" => "election president politics",
            _ => &args.category,
        };
        let resp = limitless_public(&format!(
            "/markets/search?query={}&limit={}",
            urlencode(query),
            limit
        ))
        .await?;
        let markets = search_markets(&resp)?;

        let mut total_vol = 0.0_f64;
        let mut total_yes = 0.0_f64;
        let mut quoted = 0;
        let mut top: Vec<Value> = Vec::new();

        for m in markets {
            let y = market_price(m, 0);
            let v = market_volume(m);
            total_vol += v;
            if let Some(p) = y {
                total_yes += p;
                quoted += 1;
            }
            top.push(json!({ "title": market_title(m), "slug": m["slug"], "yes": price_label(y), "volume": v }));
        }
        top.sort_by(|a, b| {
            b.get("volume")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0)
                .partial_cmp(&a.get("volume").and_then(|v| v.as_f64()).unwrap_or(0.0))
                .unwrap_or(std::cmp::Ordering::Equal)
        });

        let count = markets.len();
        let avg = (quoted > 0).then(|| total_yes / f64::from(quoted));
        let sentiment = match avg {
            Some(p) if p > 0.6 => "BULLISH",
            Some(p) if p < 0.4 => "BEARISH",
            Some(_) => "NEUTRAL",
            None => "Unavailable",
        };

        ok(json!({
            "category": args.category,
            "markets": count,
            "total_volume": total_vol,
            "average_yes": price_label(avg),
            "sentiment": sentiment,
            "top_markets": top.iter().take(5).cloned().collect::<Vec<_>>(),
        }))
    }
}
