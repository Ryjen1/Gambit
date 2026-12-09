use crate::auth;
use aomi_sdk::{Result, err, http as sandbox_http};
use http::StatusCode;
use serde_json::Value;

const LIMITLESS_URL: &str = "https://api.limitless.exchange";
const ODDS_API_URL: &str = "https://api.the-odds-api.com/v4";

// ============================================================================
// Limitless API — public endpoints
// ============================================================================

pub(crate) async fn limitless_public(path: &str) -> Result<Value> {
    send_json(
        sandbox_http::get(format!("{LIMITLESS_URL}{path}")),
        "Limitless HTTP",
        path,
        "JSON parse",
    )
    .await
}

// ============================================================================
// Limitless API — HMAC-signed portfolio read
// ============================================================================

pub(crate) async fn limitless_positions(
    api_key: Option<&str>,
    api_secret: Option<&str>,
) -> Result<Value> {
    let path = "/portfolio/positions";
    let api_key = auth::credential_override("LIMITLESS_API_KEY", api_key)?;
    let timestamp = auth::iso_timestamp();
    let signature = auth::sign(api_secret, &timestamp, "GET", path, "")?;

    let req = sandbox_http::get(format!("{LIMITLESS_URL}{path}"));
    let req = match api_key {
        Some(key) => req.header("lmts-api-key", key),
        None => req, // The host injects the configured key.
    };
    let req = req
        .header("lmts-timestamp", timestamp)
        .header("lmts-signature", signature);
    send_json(req, "signed HTTP", &format!("signed {path}"), "JSON").await
}

// ============================================================================
// The Odds API — real-world bookmaker odds
// ============================================================================

pub(crate) async fn odds_api(path: &str, api_key: Option<&str>) -> Result<Value> {
    let req = sandbox_http::get(format!("{ODDS_API_URL}{path}"));
    let req = match auth::credential_override("ODDS_API_KEY", api_key)? {
        Some(key) => req.query(&[("apiKey", key)]),
        None => req, // The host adds the configured key to the query.
    };
    send_json(
        req,
        "Odds API HTTP",
        &format!("Odds API {path}"),
        "JSON parse",
    )
    .await
}

async fn send_json(
    req: sandbox_http::RequestBuilder,
    http_label: &str,
    status_label: &str,
    json_label: &str,
) -> Result<Value> {
    let resp = req.header("accept", "*/*").send().await.map_err(|e| {
        err(
            "upstream_http",
            format!("[gambit] {http_label}: {}", e.message),
        )
    })?;
    let status = resp.status();
    let body = String::from_utf8_lossy(resp.bytes());
    if !(200..300).contains(&status) {
        let status = StatusCode::from_u16(status)
            .map_or_else(|_| status.to_string(), |status| status.to_string());
        return Err(err(
            "upstream_status",
            format!("[gambit] {status_label} → {status}: {body}"),
        ));
    }
    serde_json::from_str(&body).map_err(|e| {
        err(
            "invalid_json",
            format!(
                "[gambit] {json_label} ({e}): {}",
                body.chars().take(200).collect::<String>()
            ),
        )
    })
}

// ============================================================================
// Utility functions
// ============================================================================

pub(crate) fn urlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        let c = *b as char;
        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~') {
            out.push(c);
        } else {
            use std::fmt::Write;
            let _ = write!(out, "%{:02X}", b);
        }
    }
    out
}

/// Decimal odds → implied probability (0.0–1.0)
pub(crate) fn decimal_to_prob(decimal: f64) -> f64 {
    if decimal > 0.0 { 1.0 / decimal } else { 0.0 }
}

/// Edge = bookmaker probability − Limitless price.
/// Positive = Limitless underpriced (value bet on YES).
pub(crate) fn edge(bookmaker_prob: f64, limitless_price: f64) -> f64 {
    bookmaker_prob - limitless_price
}

/// Format probability as percentage string.
pub(crate) fn pct(p: f64) -> String {
    format!("{}%", (p * 100.0).round())
}

pub(crate) const SHARE_SCALE: f64 = 1_000_000.0;

pub(crate) fn number(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .or_else(|| value.as_str()?.parse().ok())
        .filter(|value| value.is_finite())
}

pub(crate) fn search_markets(data: &Value) -> Result<&[Value]> {
    let shape_error = || {
        err(
            "upstream_shape",
            "[gambit] Unrecognized Limitless market search response.",
        )
    };
    let rows = data
        .as_array()
        .or_else(|| data["markets"].as_array())
        .ok_or_else(shape_error)?;
    if data
        .get("noExactMatch")
        .is_some_and(|flag| !flag.is_boolean())
        || rows.iter().any(|row| {
            row["slug"].as_str().is_none_or(|s| s.trim().is_empty())
                || market_title_field(row).is_none()
        })
    {
        return Err(shape_error());
    }
    if !rows.is_empty() && data["noExactMatch"] == true {
        return Err(err(
            "no_exact_match",
            "[gambit] Limitless found no exact match and returned other markets. Try a more specific search or browse open markets.",
        ));
    }
    Ok(rows)
}

pub(crate) fn is_group(m: &Value) -> bool {
    m["markets"].is_array() || m["marketType"] == "group" || m["tradeType"] == "group"
}

pub(crate) fn market_price(m: &Value, side: usize) -> Option<f64> {
    if is_group(m) {
        return None;
    }
    let legacy = if side == 0 { "yesPrice" } else { "noPrice" };
    let price = number(&m[legacy])
        .or_else(|| number(&m["outcomePrices"][side]))
        .or_else(|| {
            number(&m["prices"][side]).map(|p| {
                if m["tradeType"] == "amm" {
                    p / 100.0
                } else {
                    p
                }
            })
        })?;
    (0.0..=1.0).contains(&price).then_some(price)
}

pub(crate) fn price_label(price: Option<f64>) -> String {
    price.map(pct).unwrap_or_else(|| "Unavailable".to_owned())
}

pub(crate) fn near_ask_depth(book: &Value, price: f64, buy_no: bool, clob: bool) -> Option<f64> {
    // A live book is the YES book and size is in raw 6-decimal units. Legacy
    // normalized books instead supplied asks for the selected side in shares.
    let raw = clob || book["tokenId"].is_string();
    let mirror = raw && buy_no;
    let levels = book[if mirror { "bids" } else { "asks" }].as_array()?;
    levels.iter().try_fold(0.0, |depth, level| {
        let p = number(&level["price"]).filter(|p| (0.0..=1.0).contains(p))?;
        let size = number(&level["size"]).filter(|size| *size >= 0.0)?;
        let price_on_side = if mirror { 1.0 - p } else { p };
        let shares = if raw { size / SHARE_SCALE } else { size };
        // Absorb rounding from the price complement at the inclusive 5% edge.
        Some(if price_on_side <= price * 1.05 + f64::EPSILON {
            depth + shares
        } else {
            depth
        })
    })
}

/// Extract title from a Limitless market JSON.
pub(crate) fn market_title(m: &Value) -> &str {
    market_title_field(m).unwrap_or("Unknown")
}

fn market_title_field(m: &Value) -> Option<&str> {
    ["title", "question"]
        .into_iter()
        .find_map(|key| m[key].as_str().filter(|s| !s.trim().is_empty()))
}

/// Extract volume from a Limitless market JSON.
pub(crate) fn market_volume(m: &Value) -> f64 {
    number(&m["volumeFormatted"])
        .or_else(|| {
            let raw = number(&m["volume"])?;
            let unit = m["collateralToken"]["decimals"]
                .as_u64()
                .filter(|d| *d <= 18);
            Some(match unit {
                Some(decimals) => raw / 10_f64.powi(decimals as i32),
                None if m["volume"].is_string() => raw / SHARE_SCALE,
                None => raw,
            })
        })
        .or_else(|| number(&m["volume24hr"]))
        .filter(|v| *v >= 0.0)
        .unwrap_or(0.0)
}
