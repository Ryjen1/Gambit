import Link from "next/link";
import { MarketShell } from "@/components/Markets";
import styles from "../../markets.module.css";

export default function MarketNotFound() {
  return (
    <MarketShell><div className={`${styles.notice} ${styles.detailNotice}`}>
      <h1>Market not found</h1>
      <p>Limitless doesn’t have a market at this link. Find another one in Explore.</p>
      <Link href="/" className={styles.secondaryButton}>Explore markets</Link>
    </div></MarketShell>
  );
}
