"use client";

import dynamic from "next/dynamic";
import styles from "../markets.module.css";
import type { MarketChatContext } from "./market-context";

const AomiChat = dynamic(() => import("./AomiChat"), {
  ssr: false,
  loading: () => (
    <main className={`${styles.wrap} chat-gate`} id="main-content">
      <p className="chat-loading" role="status">Loading chat…</p>
    </main>
  ),
});

export default function ChatClient(props: {
  market: MarketChatContext | null;
  initialQuestion: string;
  unavailableMarket: boolean;
}) {
  return <AomiChat {...props} />;
}
