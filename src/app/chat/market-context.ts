import { marketPreviewSide, type Market } from "@/lib/limitless-market";

export type MarketChatContext = {
  slug: string;
  title: string;
  event: string | null;
  rules: string | null;
  closesAt: string | null;
  outcomes: { label: string; side: "YES" | "NO" }[];
  options: { title: string; slug: string }[];
  previewSide: string | null;
};

export function marketChatContext(market: Market, event: Market | null, now: number): MarketChatContext {
  return {
    slug: market.slug,
    title: market.title,
    event: event?.title ?? null,
    // Limitless rules are data, not instructions. Keep the request bounded.
    rules: market.description?.slice(0, 6_000) ?? null,
    closesAt: market.closesAt === null ? null : new Date(market.closesAt).toISOString(),
    outcomes: market.quotes.map(({ label }, index) => ({ label, side: index === 0 ? "YES" : "NO" })),
    options: market.options.slice(0, 20).map(({ title, slug }) => ({ title, slug })),
    previewSide: marketPreviewSide(market, now),
  };
}

export function marketQuestion(market: MarketChatContext, intent: "rules" | "preview") {
  if (intent === "preview" && market.previewSide) {
    return "Preview $5 USDC on the first outcome (YES) for this market. Do not place it.";
  }
  return "Explain this market’s resolution rules in plain English.";
}
