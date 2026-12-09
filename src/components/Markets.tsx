import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowDownRightIcon, ArrowUpRightIcon, GlobeAltIcon } from "@heroicons/react/24/outline";
import { deadlineLabel, marketHref, quoteLabel, volumeLabel, type Market } from "@/lib/limitless-market";
import styles from "@/app/markets.module.css";

export function MarketShell({ children }: { children: ReactNode }) {
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={`${styles.wrap} ${styles.headerInner}`}>
          <Link href="/" className={styles.brand} aria-label="Gambit Explore">
            <span className={styles.brandMark} aria-hidden="true">G</span>
            <span>Gambit</span>
          </Link>
          <nav aria-label="Main navigation" className={styles.mainNav}>
            <Link href="/" className={styles.navItem}>Explore</Link>
            <Link href="/chat" className={styles.navChat}>Chat <ArrowUpRightIcon aria-hidden="true" /></Link>
          </nav>
        </div>
      </header>
      <main className={styles.wrap} id="main-content">{children}</main>
      <footer className={`${styles.wrap} ${styles.footer}`}>
        <span><GlobeAltIcon aria-hidden="true" /> Market data from Limitless on Base</span>
        <span>Read-only · No orders placed in Gambit</span>
      </footer>
    </div>
  );
}

export function MarketQuotes({ market }: { market: Market }) {
  return (
    <dl className={styles.quotes} aria-label="Indicative market prices">
      {market.quotes.map(({ label, price }, i) => (
        <div key={label} className={i === 0 ? styles.firstQuote : styles.secondQuote}>
          <dt>{label}</dt>
          <dd>{price === null ? <abbr title="Price unavailable">—</abbr> : quoteLabel(price)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function MarketCard({ market }: { market: Market }) {
  return (
    <article className={styles.card}>
      <Link href={marketHref(market.slug)} prefetch={false} className={styles.cardLink} aria-label={`View market: ${market.title}`}>
        <div className={styles.cardMeta}>
          <span className={styles.category}>{market.categories[0] ?? "Market"}</span>
          <ArrowDownRightIcon aria-hidden="true" />
        </div>
        <h3>{market.title}</h3>
        {market.isGroup ? (
          <div className={styles.optionSummary}>
            {market.options.length ? <><span>{market.options.length} outcomes</span><span>View prices</span></> : "Multiple outcomes"}
          </div>
        ) : <MarketQuotes market={market} />}
        <div className={styles.cardFooter}>
          <span>{market.volume === null ? "Volume not listed" : `${volumeLabel(market.volume)} volume`}</span>
          <span>{market.closesAt === null ? "Close time not listed" : deadlineLabel(market.closesAt)}</span>
        </div>
      </Link>
    </article>
  );
}
