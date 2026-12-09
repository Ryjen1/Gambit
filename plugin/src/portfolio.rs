use crate::client::{SHARE_SCALE, number, price_label};
use aomi_sdk::{Result, err};
use serde_json::{Value, json};

struct Position<'a> {
    market: &'a str,
    outcome: &'a str,
    shares: f64,
    entry: Option<f64>,
    mark: Option<f64>,
    cost: Option<f64>,
    value: Option<f64>,
}

fn shape_error() -> aomi_sdk::Error {
    err(
        "upstream_shape",
        "[gambit] Unrecognized Limitless positions response. Open positions could not be verified.",
    )
}

fn raw_amount(value: &Value) -> Option<f64> {
    number(value).filter(|n| *n >= 0.0).map(|n| n / SHARE_SCALE)
}

fn probability(value: f64) -> Option<f64> {
    (0.0..=1.0).contains(&value).then_some(value)
}

fn legacy_position(row: &Value) -> Position<'_> {
    let entry = number(&row["avgPrice"])
        .or_else(|| number(&row["entryPrice"]))
        .unwrap_or(0.0);
    let mark = number(&row["currentPrice"]).unwrap_or(entry);
    let shares = number(&row["size"]).unwrap_or(0.0);
    Position {
        market: row["market"]
            .as_str()
            .or_else(|| row["marketTitle"].as_str())
            .unwrap_or("Unknown"),
        outcome: row["outcome"].as_str().unwrap_or("?"),
        shares,
        entry: Some(entry),
        mark: Some(mark),
        cost: Some(entry * shares),
        value: Some(mark * shares),
    }
}

fn limit_positions(data: &Value) -> Result<(Vec<Position<'_>>, bool)> {
    let mut positions = Vec::new();
    for row in data["clob"].as_array().ok_or_else(shape_error)? {
        let market = row["market"]["title"].as_str().ok_or_else(shape_error)?;
        for (key, outcome) in [("yes", "YES"), ("no", "NO")] {
            let shares = raw_amount(&row["tokensBalance"][key]).ok_or_else(shape_error)?;
            if shares == 0.0 {
                continue;
            }
            let side = &row["positions"][key];
            let value = raw_amount(&side["marketValue"]);
            positions.push(Position {
                market,
                outcome,
                shares,
                value,
                entry: raw_amount(&side["fillPrice"]).and_then(probability),
                mark: value.and_then(|amount| probability(amount / shares)),
                cost: raw_amount(&side["cost"]),
            });
        }
    }
    for row in data["amm"].as_array().ok_or_else(shape_error)? {
        let shares = raw_amount(&row["outcomeTokenAmount"]).ok_or_else(shape_error)?;
        if shares == 0.0 {
            continue;
        }
        let market = row["market"]["title"].as_str().ok_or_else(shape_error)?;
        let outcome = match row["outcomeIndex"].as_u64() {
            Some(0) => "YES",
            Some(1) => "NO",
            _ => return Err(shape_error()),
        };
        // A last trade on an unspecified side is not this holding's mark.
        let quote_key = if outcome == "YES" {
            "latestYesPrice"
        } else {
            "latestNoPrice"
        };
        let mark = number(&row["latestTrade"][quote_key]).and_then(probability);
        positions.push(Position {
            market,
            outcome,
            shares,
            mark,
            entry: number(&row["averageFillPrice"]).and_then(probability),
            cost: raw_amount(&row["collateralAmount"]),
            value: mark.map(|p| p * shares),
        });
    }
    // The public schema doesn't define the optional grouped buckets. Do not
    // skip them silently or mix potentially duplicated rows into a total.
    let grouped = data
        .get("group")
        .is_some_and(|group| group.as_array().is_none_or(|rows| !rows.is_empty()));
    if grouped && positions.is_empty() {
        return Err(err(
            "unsupported_grouped_positions",
            "[gambit] Limitless returned grouped positions that Gambit cannot yet summarize. Check your Limitless portfolio.",
        ));
    }
    Ok((positions, grouped))
}

fn currency(amount: Option<f64>) -> String {
    amount
        .map(|n| format!("${n:.2}"))
        .unwrap_or_else(|| "Unavailable".to_string())
}

fn pnl(amount: Option<f64>) -> String {
    amount
        .map(|n| format!("{}${n:.2}", if n >= 0.0 { "+" } else { "" }))
        .unwrap_or_else(|| "Unavailable".to_string())
}

pub(crate) fn summarize(data: &Value) -> Result<Value> {
    let legacy = data.is_array();
    let (positions, grouped) = if let Some(rows) = data.as_array() {
        if !rows.iter().all(Value::is_object) {
            return Err(shape_error());
        }
        (rows.iter().map(legacy_position).collect(), false)
    } else {
        limit_positions(data)?
    };
    let count = positions.len();
    let rows: Vec<Value> = positions
        .iter()
        .map(|position| {
            json!({
                "market": position.market,
                "outcome": position.outcome,
                "shares": format!("{:.2}", position.shares),
                "entry": price_label(position.entry),
                "current": price_label(position.mark),
                "cost": currency(position.cost),
                "value": currency(position.value),
                "pnl": pnl(position.value.zip(position.cost).map(|(v, c)| v - c)),
            })
        })
        .collect();
    let total = |field: fn(&Position) -> Option<f64>| {
        let sum = positions
            .iter()
            .map(|p| {
                let amount = field(p)?;
                if legacy {
                    format!("{amount:.2}").parse::<f64>().ok()
                } else {
                    Some(amount)
                }
            })
            .sum::<Option<f64>>();
        if legacy { sum } else { sum.map(|n| n + 0.0) }
    };
    let cost = total(|p| p.cost);
    let value = total(|p| p.value);
    let summary = if grouped {
        format!(
            "Listed {count} positions. Limitless also returned grouped positions, so portfolio totals are unavailable."
        )
    } else {
        let noun = if legacy { "open bet" } else { "position" };
        let plural = if count == 1 { "" } else { "s" };
        format!(
            "You have {count} {noun}{plural}. Invested: {}. Value: {}. P&L: {}.",
            currency(cost),
            currency(value),
            pnl(value.zip(cost).map(|(v, c)| v - c))
        )
    };
    Ok(json!({ "positions": rows, "count": count, "summary": summary }))
}
