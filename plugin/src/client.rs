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

/// Extract YES price from a Limitless market JSON.
pub(crate) fn yes_price(m: &Value) -> f64 {
    m.get("yesPrice")
        .or_else(|| m.get("outcomePrices").and_then(|o| o.get(0)))
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0)
}

/// Extract NO price from a Limitless market JSON.
pub(crate) fn no_price(m: &Value) -> f64 {
    m.get("noPrice")
        .or_else(|| m.get("outcomePrices").and_then(|o| o.get(1)))
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0)
}

/// Extract title from a Limitless market JSON.
pub(crate) fn market_title(m: &Value) -> &str {
    m.get("title")
        .or_else(|| m.get("question"))
        .and_then(|v| v.as_str())
        .unwrap_or("Unknown")
}

/// Extract volume from a Limitless market JSON.
pub(crate) fn market_volume(m: &Value) -> f64 {
    m.get("volume")
        .or_else(|| m.get("volume24hr"))
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0)
}
