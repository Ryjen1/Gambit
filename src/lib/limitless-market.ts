export type Market = {
  slug: string;
  title: string;
  categories: string[];
  description: string | null;
  status: string;
  expired: boolean;
  opensAt: number | null;
  closesAt: number | null;
  volume: number | null;
  quotes: { label: string; price: number | null }[];
  isGroup: boolean;
  options: Market[];
  groupSlug: string | null;
};

export type MarketPage = { markets: Market[]; total: number; related: boolean };
export type MarketCategory = { id: string; slug: string; name: string };
export type MarketSort = "trending" | "newest" | "ending_soon";

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function text(value: unknown, max = 240): string | null {
  return typeof value === "string" ? value.trim().slice(0, max) || null : null;
}

export function marketSlug(value: unknown): string | null {
  // Slugs are single URL segments, not arbitrary paths or URLs.
  return typeof value === "string" && /^[a-z\d][a-z\d_-]{0,199}$/i.test(value) ? value : null;
}

function numeric(value: unknown): number | null {
  const number = typeof value === "number" ? value
    : typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
}

function instant(value: unknown): number | null {
  const ms = numeric(value) ?? (typeof value === "string" ? Date.parse(value) : NaN);
  return Number.isFinite(ms) && ms > 0 && ms <= 8.64e15 ? ms : null;
}

function probability(value: unknown, scale = 1): number | null {
  const price = numeric(value);
  return price !== null && price >= 0 && price <= scale ? price / scale : null;
}

function volume(row: Record<string, unknown>): number | null {
  const formatted = numeric(row.volumeFormatted);
  if (formatted !== null && formatted >= 0) return formatted;
  const raw = numeric(row.volume);
  const decimals = numeric(object(row.collateralToken)?.decimals);
  return raw !== null && raw >= 0 && decimals !== null && Number.isInteger(decimals) && decimals >= 0 && decimals <= 18
    ? raw / 10 ** decimals : null;
}

const entities: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…",
};

function description(value: unknown): string | null {
  // Provider rules can be HTML. Make them readable as plain text; never render
  // provider HTML or turn embedded URLs into links.
  const copy = text(value, 24_000);
  if (!copy) return null;
  return copy.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[^]*?-->/g, "")
    .replace(/<li\b[^>]*>/gi, "• ")
    .replace(/<\/(?:p|div|li|h[1-6])\s*>|<br\s*\/?>/gi, "\n")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (raw, entity: string) => {
      if (!entity.startsWith("#")) return Object.hasOwn(entities, entity) ? entities[entity] : raw;
      const hex = entity[1]?.toLowerCase() === "x";
      const point = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : raw;
    })
    .replace(/\n[ \t]+/g, "\n").replace(/\n{3,}/g, "\n\n").trim() || null;
}

export function parseMarket(value: unknown, withOptions = true): Market | null {
  const row = object(value);
  const slug = marketSlug(row?.slug);
  const title = text(row?.title);
  if (!row || !slug || !title || row.hidden === true) return null;

  const isGroup = row.marketType === "group" || row.tradeType === "group" || Array.isArray(row.markets);
  const metadata = object(row.metadata);
  const groupSlug = marketSlug(metadata?.groupSlug);
  const isUpDown = /\bup or down\b/i.test(title) && /-up-or-down-/.test(slug);
  const labels = metadata?.outcomeLabels;
  const labelMap = object(labels);
  const firstLabel = text(Array.isArray(labels) ? labels[0] : labelMap?.["0"], 60);
  const secondLabel = text(Array.isArray(labels) ? labels[1] : labelMap?.["1"], 60);
  const outcomes = firstLabel && secondLabel && firstLabel !== secondLabel
    ? [firstLabel, secondLabel] : isUpDown ? ["Up", "Down"] : ["Yes", "No"];
  const prices = Array.isArray(row.prices) ? row.prices : [];
  const scale = row.tradeType === "amm" ? 100 : 1;
  return {
    slug, title, isGroup,
    categories: Array.isArray(row.categories) ? row.categories.flatMap((category) => text(category, 60) ?? []).slice(0, 4) : [],
    description: description(row.description),
    status: typeof row.status === "string" ? row.status : "",
    expired: row.expired === true,
    opensAt: instant(row.startAt),
    closesAt: instant(row.expirationTimestamp) ?? instant(row.deadline) ?? instant(row.endDate),
    volume: volume(row),
    quotes: isGroup ? [] : outcomes.map((label, i) => ({
      label, price: probability(prices[i], scale),
    })),
    options: withOptions && Array.isArray(row.markets)
      ? row.markets.flatMap((option) => parseMarket(option, false) ?? []) : [],
    groupSlug: groupSlug === slug ? null : groupSlug,
  };
}

export function parseMarketPage(value: unknown, kind: "active" | "search" | "category"): MarketPage {
  const row = object(value);
  const list = kind === "search" ? row?.markets : row?.data;
  const total = kind === "category" ? object(row?.pagination)?.total : row?.totalMarketsCount;
  if (!Array.isArray(list) || typeof total !== "number" || !Number.isSafeInteger(total) || total < list.length ||
      (kind === "search" && row?.noExactMatch !== undefined && typeof row.noExactMatch !== "boolean")) {
    throw new Error("Unexpected Limitless market list response");
  }
  const listed = list.filter((item) => object(item)?.hidden !== true);
  const markets = listed.flatMap((item) => parseMarket(item) ?? []);
  if (listed.length && !markets.length) throw new Error("No readable markets in the Limitless response");
  return { markets, total, related: markets.length > 0 && kind === "search" && row?.noExactMatch === true };
}

export function parseMarketCategories(value: unknown): MarketCategory[] {
  if (!Array.isArray(value)) throw new Error("Unexpected Limitless navigation response");
  return value.flatMap((item) => {
    const row = object(item);
    const slug = marketSlug(row?.slug);
    const id = marketSlug(row?.id);
    const name = text(row?.name, 60);
    return slug && id && name && (typeof row?.count !== "number" || row.count > 0) ? [{ id, slug, name }] : [];
  });
}

export function marketState(market: Market, now: number): "Open" | "Closed" | "Upcoming" | "Status unavailable" {
  if (market.expired || (market.closesAt !== null && market.closesAt <= now) || /^(RESOLVED|CLOSED|CANCELLED|CANCELED|EXPIRED)$/.test(market.status)) return "Closed";
  if (market.opensAt !== null && market.opensAt > now) return "Upcoming";
  return /^(FUNDED|CREATED|OPEN|ACTIVE)$/.test(market.status) ? "Open" : "Status unavailable";
}

export function marketPreviewSide(market: Market, now: number): string | null {
  const first = market.quotes[0];
  return marketState(market, now) === "Open" && first?.price != null && first.price > 0 && first.price < 1 ? first.label : null;
}

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });

export function quoteLabel(price: number | null): string {
  return price === null ? "—" : price > 0 && price < 0.0001 ? "<0.01¢" : `${numberFormat.format(price * 100)}¢`;
}

export function volumeLabel(amount: number | null): string {
  return amount === null ? "—" : usd.format(amount);
}

export function deadlineLabel(closesAt: number | null): string {
  return closesAt === null ? "Not listed" : dateFormat.format(closesAt);
}

export function marketHref(slug: string): string {
  return `/markets/${encodeURIComponent(slug)}`;
}

export function marketChatHref(slug: string, intent: "rules" | "preview"): string {
  return `/chat?${new URLSearchParams({ market: slug, ask: intent })}`;
}
