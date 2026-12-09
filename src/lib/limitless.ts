import "server-only";
import {
  marketSlug, parseMarket, parseMarketCategories, parseMarketPage,
  type MarketCategory, type MarketSort,
} from "./limitless-market";

const LIMITLESS = "https://api.limitless.exchange";
export const MARKETS_PER_PAGE = 18;

async function request(path: string, revalidate: number | false, allowMissing = false) {
  const response = await fetch(`${LIMITLESS}${path}`, {
    method: "GET",
    headers: { accept: "application/json" },
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(5_000),
    ...(revalidate === false ? { cache: "no-store" } : { next: { revalidate } }),
  });
  if (!response.ok && !(allowMissing && response.status === 404)) {
    throw new Error(`Limitless returned HTTP ${response.status}`);
  }
  return response;
}

export async function getMarketCategories() {
  const response = await request("/navigation", 120);
  return parseMarketCategories(await response.json());
}

export async function getMarkets({ query, page, sort, category }: {
  query: string;
  page: number;
  sort: MarketSort;
  category?: MarketCategory;
}) {
  const params = new URLSearchParams({ limit: String(MARKETS_PER_PAGE), page: String(page) });
  if (query) {
    params.set("query", query);
    const response = await request(`/markets/search?${params}`, false);
    return parseMarketPage(await response.json(), "search");
  }
  if (category) {
    if (sort !== "trending") params.set("sort", sort === "newest" ? "-createdAt" : "deadline");
    const path = `/market-pages/${encodeURIComponent(category.id)}/markets?${params}`;
    const response = await request(path, 20);
    return parseMarketPage(await response.json(), "category");
  }
  params.set("sortBy", sort);
  const response = await request(`/markets/active?${params}`, 20);
  return parseMarketPage(await response.json(), "active");
}

export async function getMarket(slug: string) {
  if (!marketSlug(slug)) return null;
  const response = await request(`/markets/${encodeURIComponent(slug)}`, 15, true);
  if (response.status === 404) return null;
  const market = parseMarket(await response.json());
  if (!market) throw new Error("Unexpected Limitless market response");
  return market;
}
