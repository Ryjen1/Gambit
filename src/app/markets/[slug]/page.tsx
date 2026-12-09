import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon, ArrowUpRightIcon, ChatBubbleLeftIcon } from "@heroicons/react/24/outline";
import { MarketQuotes, MarketShell } from "@/components/Markets";
import { getMarket } from "@/lib/limitless";
import { deadlineLabel, marketChatHref, marketHref, marketPreviewSide, marketState, quoteLabel, volumeLabel } from "@/lib/limitless-market";
import styles from "../../markets.module.css";

export default async function MarketDetails({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const result = await getMarket(slug).then((market) => ({ market })).catch(() => null);
  if (!result) return (
    <MarketShell><div className={`${styles.notice} ${styles.detailNotice}`} role="status">
      <h1>Market unavailable</h1>
      <p>Limitless didn’t return the market details. Try again or return to Explore.</p>
      <a href={marketHref(slug)} className={styles.secondaryButton}>Try again</a>{" "}
      <Link href="/" className={styles.secondaryButton}>Explore</Link>
    </div></MarketShell>
  );
  const { market } = result;
  if (!market) notFound();
  const group = market.groupSlug ? await getMarket(market.groupSlug).catch(() => null) : null;
  const now = Date.now();
  const state = marketState(market, now);
  const previewSide = marketPreviewSide(market, now);

  return (
    <MarketShell>
      <div className={styles.detail}>
        <Link href="/" className={styles.back}><ArrowLeftIcon aria-hidden="true" /> Explore markets</Link>
        <header className={styles.detailHeader}>
          <div className={styles.detailTags}>
            {market.categories.map((name) => <span key={name} className={styles.category}>{name}</span>)}
            <span className={state === "Open" ? styles.stateOpen : styles.category}>{state}</span>
          </div>
          {market.groupSlug && <Link href={marketHref(market.groupSlug)} prefetch={false} className={styles.eventLink}>{group?.title ?? "View the full event"} <ArrowUpRightIcon aria-hidden="true" /></Link>}
          <h1>{market.title}</h1>
        </header>

        <div className={styles.detailGrid}>
          <div className={styles.detailMain}>
            {market.isGroup && <section className={styles.panel} aria-labelledby="outcomes-title">
              <h2 id="outcomes-title">Outcomes</h2>
              <p>Pick an outcome to see its market and settlement rules.</p>
              {market.options.length ? <ul className={styles.outcomes}>{market.options.map((option) => {
                const quote = option.quotes[0];
                return <li key={option.slug}><Link href={marketHref(option.slug)} prefetch={false}>
                  <span>{option.title}</span>
                  <span><span className={styles.optionYes}>{quote && quote.price !== null ? `${quote.label} ${quoteLabel(quote.price)}` : "Price unavailable"}</span><ArrowUpRightIcon aria-hidden="true" /></span>
                </Link></li>;
              })}</ul> : <p>Limitless didn’t list individual outcomes for this event.</p>}
            </section>}
            <section className={styles.panel} aria-labelledby="rules-title">
              <p className={styles.kicker}>FROM LIMITLESS</p>
              <h2 id="rules-title">Resolution rules</h2>
              {market.description ? <p className={styles.rules}>{market.description}</p> : <p>
                {market.isGroup && market.options.length ? "The rules are listed on the individual outcomes above." : "Limitless didn’t include rules in the market data. Check the source before relying on the outcome."}
              </p>}
              <a href={`https://limitless.exchange${marketHref(market.slug)}`} target="_blank" rel="noreferrer" className={styles.sourceLink}>View on Limitless <ArrowUpRightIcon aria-hidden="true" /></a>
            </section>
          </div>

          <aside className={styles.detailAside} aria-label="Market snapshot and questions">
            <section className={styles.panel}>
              <h2>Market snapshot</h2>
              {!market.isGroup && <MarketQuotes market={market} />}
              <dl className={styles.snapshot}>
                <div><dt>Closes</dt><dd>{deadlineLabel(market.closesAt)}</dd></div>
                <div><dt>Volume</dt><dd>{volumeLabel(market.volume)}</dd></div>
              </dl>
              <p className={styles.note}>Indicative prices in cents per $1 share. They’re not forecasts or guaranteed fills.</p>
            </section>
            <section className={`${styles.panel} ${styles.askPanel}`}>
              <h2>Ask about this market</h2>
              <p>Get the rules in plain English or ask about one of the outcomes.</p>
              <Link className={styles.primaryButton} href={marketChatHref(market.slug, "rules")} prefetch={false}><ChatBubbleLeftIcon aria-hidden="true" /> Ask Gambit</Link>
              {previewSide && <Link className={styles.secondaryButton} href={marketChatHref(market.slug, "preview")} prefetch={false}>Preview $5 on {previewSide}</Link>}
              <p className={styles.note}>Chat uses your staging Aomi account. Previews never place orders.</p>
            </section>
          </aside>
        </div>
      </div>
    </MarketShell>
  );
}
