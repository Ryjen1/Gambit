mod auth;
mod client;
mod portfolio;
mod tool;

aomi_sdk::package!(
    tool::FindFootballMarkets,
    tool::AnalyzeValueBet,
    tool::PlaceBetSimplified,
    tool::GetMyBetsSummary,
    tool::GetUpcomingBigMatches,
    tool::MarketPulse,
);

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    #[test]
    fn fixtures() {
        aomi_sdk::testing::run_fixtures!("fixtures");
    }
}
