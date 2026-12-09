import assert from "node:assert/strict";
import test from "node:test";
import {
  marketChatHref, marketPreviewSide, marketSlug, marketState, parseMarket,
  parseMarketCategories, parseMarketPage, quoteLabel, volumeLabel,
} from "../src/lib/limitless-market.ts";

const now = Date.UTC(2026, 11, 9);
const binary = {
  slug: "central-bank-rate", title: "Will the central bank cut rates?",
  tradeType: "clob", marketType: "single", status: "FUNDED", prices: [0.625, 0.375],
  expirationTimestamp: now + 86400_000, categories: ["Finance"],
  volume: "80000000", collateralToken: { decimals: 6 },
};

test("normalizes current CLOB quotes, volume and plain-text rules", () => {
  const market = parseMarket({
    ...binary,
    description: '<p>Resolves &ldquo;Yes&rdquo; if the decision is announced by 5 p.m.</p>' +
      '<p>Check the <a href="https://example.test/source">primary source</a>&nbsp;&amp; updates.</p><!-- note --><style>internal</style>',
  });
  assert.deepEqual(market.quotes, [{ label: "Yes", price: 0.625 }, { label: "No", price: 0.375 }]);
  assert.equal(market.volume, 80);
  assert.equal(market.description, "Resolves “Yes” if the decision is announced by 5 p.m.\nCheck the primary source & updates.");
  assert.equal(quoteLabel(market.quotes[0].price), "62.5¢");
  assert.equal(volumeLabel(market.volume), "$80");
  assert.equal(marketState(market, now), "Open");
  assert.equal(marketPreviewSide(market, now), "Yes");
});

test("preserves named outcomes and AMM percentage units", () => {
  const market = parseMarket({
    ...binary, tradeType: "amm", prices: [1, "99"], volumeFormatted: "1.25",
    metadata: { outcomeLabels: { 0: "Ravens", 1: "Bears" } },
  });
  assert.deepEqual(market.quotes, [{ label: "Ravens", price: 0.01 }, { label: "Bears", price: 0.99 }]);
  assert.equal(market.volume, 1.25);
  assert.equal(marketPreviewSide(market, now), "Ravens");
  const shortRound = parseMarket({ ...binary, slug: "eth-up-or-down-5-min-1", title: "ETH Up or Down - 5 Min" });
  assert.deepEqual(shortRound.quotes.map(({ label }) => label), ["Up", "Down"]);
});

test("does not print missing or invalid quotes and volume as zero", () => {
  const market = parseMarket({ ...binary, prices: [1.01, ""], volume: "80000000", collateralToken: null });
  assert.deepEqual(market.quotes.map(({ price }) => price), [null, null]);
  assert.equal(market.volume, null);
  assert.equal(quoteLabel(null), "—");
  assert.equal(quoteLabel(0), "0¢");
  assert.equal(quoteLabel(0.00001), "<0.01¢");
  assert.equal(marketPreviewSide(market, now), null);
});

test("reports grouped markets separately from their child quotes", () => {
  const group = parseMarket({
    ...binary, slug: "rate-scenarios", title: "Rate scenarios", marketType: "group", prices: [0.3, 0.7],
    markets: [{ ...binary, metadata: { groupSlug: "rate-scenarios" } }, { ...binary, slug: "hidden", hidden: true }],
  });
  assert.equal(group.isGroup, true);
  assert.deepEqual(group.quotes, []);
  assert.equal(marketPreviewSide(group, now), null);
  assert.equal(group.options.length, 1);
  assert.equal(group.options[0].groupSlug, group.slug);
  assert.equal(group.options[0].quotes[0].price, 0.625);
});

test("distinguishes normal, related, empty, malformed, and hidden results", () => {
  for (const [response, kind] of [
    [{ data: [binary], totalMarketsCount: 32 }, "active"],
    [{ data: [binary], pagination: { total: 32 } }, "category"],
  ]) {
    const result = parseMarketPage(response, kind);
    assert.equal(result.total, 32);
    assert.equal(result.markets[0].slug, binary.slug);
    assert.equal(result.related, false);
  }
  assert.equal(parseMarketPage({ markets: [binary], totalMarketsCount: 1, noExactMatch: true }, "search").related, true);
  assert.deepEqual(parseMarketPage({ markets: [], totalMarketsCount: 0, noExactMatch: true }, "search"), {
    markets: [], total: 0, related: false,
  });
  assert.deepEqual(parseMarketPage({ data: [{ ...binary, hidden: true }], totalMarketsCount: 1 }, "active").markets, []);
  assert.throws(() => parseMarketPage({ markets: {} }, "search"), /Unexpected Limitless/);
  assert.throws(() => parseMarketPage({ markets: [], totalMarketsCount: 0, noExactMatch: "true" }, "search"), /Unexpected Limitless/);
  assert.throws(() => parseMarketPage({ data: [null], totalMarketsCount: 1 }, "active"), /No readable markets/);
});

test("filters expired and upcoming rounds and builds valid market routes", () => {
  const closed = parseMarket({ ...binary, expirationTimestamp: now });
  const upcoming = parseMarket({ ...binary, startAt: new Date(now + 1000).toISOString() });
  assert.equal(marketState(closed, now), "Closed");
  assert.equal(marketState(upcoming, now), "Upcoming");
  assert.equal(marketState(parseMarket({ ...binary, status: null }), now), "Status unavailable");
  assert.equal(marketPreviewSide(closed, now), null);
  assert.equal(marketPreviewSide(upcoming, now), null);
  assert.equal(marketSlug("../admin"), null);
  assert.equal(marketSlug([binary.slug]), null);
  assert.equal(parseMarket({ ...binary, slug: "not/a/slug" }), null);
  assert.equal(marketChatHref(binary.slug, "rules"), `/chat?market=${binary.slug}&ask=rules`);
});

test("uses Limitless navigation labels and IDs instead of seasonal categories", () => {
  const finance = { id: "category-1", slug: "finance", name: "Finance" };
  assert.deepEqual(parseMarketCategories([
    { ...finance, count: 7 }, { id: "category-2", slug: "empty", name: "Empty", count: 0 },
    { id: "category-3", slug: "not/a/slug", name: "Broken", count: 2 },
  ]), [finance]);
  assert.throws(() => parseMarketCategories({ categories: [] }), /Unexpected Limitless navigation/);
});
