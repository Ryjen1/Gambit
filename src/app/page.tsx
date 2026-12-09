import Link from "next/link";
import { ArrowRightIcon, MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { MarketCard, MarketShell } from "@/components/Markets";
import { getMarketCategories, getMarkets, MARKETS_PER_PAGE } from "@/lib/limitless";
import { marketSlug, marketState, type MarketSort } from "@/lib/limitless-market";
import styles from "./markets.module.css";

const sorts = [
  { id: "trending", label: "Featured" },
  { id: "newest", label: "Newest" },
  { id: "ending_soon", label: "Closing soon" },
] as const;

type ExploreFilters = { query: string; category?: string; sort: MarketSort; page: number };

function exploreHref({ query, category, sort, page }: ExploreFilters) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  else if (category) params.set("category", category);
  if (!query && sort !== "trending") params.set("sort", sort);
  if (page !== 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/?${search}` : "/";
}

export default async function Explore({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 120) : "";
  const categorySlug = query ? null : marketSlug(params.category);
  const sort = sorts.find(({ id }) => id === params.sort)?.id ?? "trending";
  const page = typeof params.page === "string" && /^\d{1,3}$/.test(params.page) ? Math.max(1, Number(params.page)) : 1;

  const nav = getMarketCategories().catch(() => null);
  const initialList = categorySlug ? null : getMarkets({ query, page, sort }).catch(() => null);
  const categories = await nav;
  const category = categories?.find(({ slug }) => slug === categorySlug);
  const pageData = initialList ? await initialList : category ? await getMarkets({ query, page, sort, category }).catch(() => null) : null;
  const now = Date.now();
  const markets = pageData?.markets.filter((market) => marketState(market, now) === "Open") ?? [];
  const filters = { query, category: category?.slug ?? categorySlug ?? undefined, sort, page };
  const lastPage = Math.ceil((pageData?.total ?? 0) / MARKETS_PER_PAGE);

  return (
    <MarketShell>
      <section className={styles.intro} aria-labelledby="explore-title">
        <p className={styles.eyebrow}><span aria-hidden="true" /> THE PREDICTION MARKET EXPLORER</p>
        <h1 id="explore-title">See what the <em>market thinks.</em></h1>
        <p className={styles.introCopy}>Explore open markets on Limitless. Compare prices, read the rules, and ask Gambit what they mean.</p>
        <form method="get" action="/" className={styles.search} role="search">
          <MagnifyingGlassIcon aria-hidden="true" />
          <input type="search" name="q" aria-label="Search markets" placeholder="Search markets, teams, or topics" defaultValue={query} maxLength={120} required />
          <button type="submit">Search <ArrowRightIcon aria-hidden="true" /></button>
        </form>
        <p className={styles.introHint}>No wallet or API key needed to explore.</p>
      </section>

      <section className={styles.board} aria-labelledby="market-list-title">
        <nav className={styles.tabs} aria-label="Market categories">
          <Link href={exploreHref({ query: "", sort, page: 1 })} prefetch={false} aria-current={!query && !categorySlug ? "page" : undefined}>All markets</Link>
          {categories?.map(({ slug, name }) => (
            <Link key={slug} href={exploreHref({ query: "", category: slug, sort, page: 1 })} prefetch={false} aria-current={slug === categorySlug ? "page" : undefined}>{name}</Link>
          ))}
        </nav>
        <div className={styles.boardTitle}>
          <div>
            <p className={styles.kicker}>{query ? "DISCOVER" : "EXPLORE LIMITLESS"}</p>
            <h2 id="market-list-title">{query ? `Results for “${query}”` : category?.name ?? "Open markets"}</h2>
          </div>
          {!query && <nav className={styles.sort} aria-label="Sort markets">
            {sorts.map(({ id, label }) => (
              <Link key={id} href={exploreHref({ ...filters, sort: id, page: 1 })} prefetch={false} aria-current={id === sort ? "page" : undefined}>{label}</Link>
            ))}
          </nav>}
        </div>

        {!pageData ? (
          <div className={styles.notice} role="status">
            <h3>{categories && categorySlug && !category ? "This category isn’t available." : "Couldn’t load markets from Limitless."}</h3>
            <p>{categories && categorySlug && !category ? "It may have moved or have no listed markets right now." : "Try again in a moment. An unavailable feed doesn’t mean there are no markets."}</p>
            <a className={styles.secondaryButton} href={categories && categorySlug && !category ? "/" : exploreHref(filters)}>{categories && categorySlug && !category ? "Browse all markets" : "Try again"}</a>
          </div>
        ) : (
          <>
            {pageData.related && <p className={styles.related} role="status">Limitless didn’t find an exact match. These are related markets from its search.</p>}
            {markets.length ? <div className={styles.grid}>{markets.map((market) => <MarketCard key={market.slug} market={market} />)}</div> : (
              <div className={styles.notice} role="status">
                <h3>No open markets {query ? "in these results" : "on this page"}.</h3>
                <p>{query ? "Try another topic or browse all markets." : "Try another category or check again soon."}</p>
                <Link href="/" className={styles.secondaryButton}>Browse all markets</Link>
              </div>
            )}
            {(page > 1 || page < lastPage) && (
              <nav aria-label="Market pages" className={styles.pagination}>
                {page > 1 && <Link href={exploreHref({ ...filters, page: page - 1 })} prefetch={false} className={styles.secondaryButton}>Previous</Link>}
                <span>Page {page}</span>
                {page < lastPage && <Link href={exploreHref({ ...filters, page: page + 1 })} prefetch={false} className={styles.secondaryButton}>Next <ArrowRightIcon aria-hidden="true" /></Link>}
              </nav>
            )}
          </>
        )}
      </section>
    </MarketShell>
  );
}
