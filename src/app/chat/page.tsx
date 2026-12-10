import { SiteHeader } from "@/components/SiteHeader";
import { getMarket } from "@/lib/limitless";
import { marketSlug } from "@/lib/limitless-market";
import styles from "../markets.module.css";
import ChatClient from "./ChatClient";
import { marketChatContext, marketQuestion } from "./market-context";

export default async function ChatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const slug = marketSlug(params.market);
  const market = slug ? await getMarket(slug).catch(() => null) : null;
  const event = market?.groupSlug ? await getMarket(market.groupSlug).catch(() => null) : null;
  const selected = market ? marketChatContext(market, event, Date.now()) : null;

  return (
    <div className={`${styles.shell} chat-page`}>
      <SiteHeader chat />
      <ChatClient
        key={selected?.slug ?? "chat"}
        market={selected}
        initialQuestion={selected ? marketQuestion(selected, params.ask === "preview" ? "preview" : "rules") : ""}
        unavailableMarket={params.market !== undefined && !selected}
      />
    </div>
  );
}
