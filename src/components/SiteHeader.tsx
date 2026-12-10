import Link from "next/link";
import { ArrowUpRightIcon } from "@heroicons/react/24/outline";
import styles from "@/app/markets.module.css";

export function SiteHeader({ chat = false }: { chat?: boolean }) {
  const chatLabel = <>Chat <ArrowUpRightIcon aria-hidden="true" /></>;

  return (
    <header className={styles.header}>
      <div className={`${styles.wrap} ${styles.headerInner}`}>
        <Link href="/" className={styles.brand} aria-label="Gambit Explore">
          <span className={styles.brandMark} aria-hidden="true">G</span>
          <span>Gambit</span>
        </Link>
        <nav aria-label="Main navigation" className={styles.mainNav}>
          <Link href="/" className={styles.navItem}>Explore</Link>
          {chat ? <span className={styles.navChat} aria-current="page">{chatLabel}</span> : (
            <Link href="/chat" className={styles.navChat}>{chatLabel}</Link>
          )}
        </nav>
      </div>
    </header>
  );
}
