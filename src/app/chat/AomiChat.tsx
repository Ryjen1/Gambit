"use client";

import type { Session } from "@aomi-labs/client";
import Link from "next/link";
import { useState, useRef, useEffect, useCallback } from "react";
import type { EIP1193Provider } from "viem";
import { marketHref } from "@/lib/limitless-market";
import {
  connectToStaging, createStagingSession, readStagingTurn, requireGambit, stagingError,
  STAGING_CHAT_URL, type StagingConnection,
} from "./aomi-staging";
import { marketQuestion, type MarketChatContext } from "./market-context";

// =============================================================================
// Wallet Gate
// =============================================================================

function StagingLink() {
  return <a href={STAGING_CHAT_URL} target="_blank" rel="noreferrer">Open staging Aomi</a>;
}

type MarketSelection = { market: MarketChatContext | null; unavailableMarket: boolean };

function SelectedMarket({ market, unavailableMarket }: MarketSelection) {
  if (!market && !unavailableMarket) return null;
  return <div className="chat-context">
    {market ? (
      <><span>ASKING ABOUT</span><Link href={marketHref(market.slug)} prefetch={false}>{market.event ? `${market.event} · ${market.title}` : market.title}</Link></>
    ) : <p role="status">Couldn’t load the selected market. <Link href="/">Pick a market in Explore</Link> or start a general chat.</p>}
  </div>;
}

function WalletGate({ onConnect, connecting, error, market, unavailableMarket }: MarketSelection & { onConnect: () => void; connecting: boolean; error: string | null }) {
  return (
    <div className="noise" style={{ height: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: "var(--bg-base)", color: "var(--text-primary)", padding: 24 }}>
      <div style={{ position: "absolute", left: "50%", top: "40%", transform: "translate(-50%, -50%)", width: "min(500px, 100%)", height: 500, borderRadius: "50%", background: "radial-gradient(circle, rgba(59,130,246,0.1) 0%, transparent 70%)", filter: "blur(80px)", pointerEvents: "none" }} />
      <div style={{ position: "relative", zIndex: 10, textAlign: "center", maxWidth: 420 }}>
        <div className="chat-avatar bot" style={{ width: 52, height: 52, margin: "0 auto 20px", fontSize: 27 }} aria-hidden="true">G</div>
        <h1 className="font-display" style={{ fontSize: 48, letterSpacing: "0.02em", textTransform: "uppercase", marginBottom: 12, lineHeight: 1 }}>
          <span style={{ color: "var(--text-primary)" }}>GAM</span><span style={{ color: "var(--accent)" }}>BIT</span>
        </h1>
        <p className="font-display" style={{ fontSize: 12, letterSpacing: "0.12em", color: "var(--text-muted)", marginBottom: 28 }}>STAGING &middot; READ-ONLY</p>
        <SelectedMarket market={market} unavailableMarket={unavailableMarket} />
        <p style={{ fontSize: 15, color: "var(--text-secondary)", lineHeight: 1.7, marginBottom: 24 }}>Use the wallet linked to the staging Aomi account where you turned on Gambit. Sign a message to sign in; there’s no transaction to approve.</p>
        <button onClick={onConnect} disabled={connecting} className="font-display" style={{ fontSize: 14, letterSpacing: "0.08em", padding: "16px 40px", background: "var(--accent)", borderRadius: 10, color: "#fff", boxShadow: "0 20px 60px -28px rgba(59,130,246,0.4)", marginBottom: 24, opacity: connecting ? 0.6 : 1, transition: "all 0.2s" }}>
          {connecting ? "SIGNING IN..." : "SIGN IN WITH WALLET"}
        </button>
        {error && <p className="chat-error" role="alert">{error}</p>}
        <div style={{ display: "flex", gap: 24, justifyContent: "center", marginTop: 8 }}>
          <Link href="/" className="font-display" style={{ fontSize: 12, letterSpacing: "0.08em", color: "var(--text-muted)" }}>EXPLORE MARKETS</Link>
          <StagingLink />
        </div>
        <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 24, lineHeight: 1.5 }}>Activate and turn on Gambit in the staging Library first.</p>
      </div>
    </div>
  );
}

// =============================================================================
// Message types
// =============================================================================

interface ChatMsg {
  role: "user" | "assistant";
  content: string;
  tools?: string[];
  legacyLimitlessData?: boolean;
}

// =============================================================================
// Markdown-lite renderer
// =============================================================================

function renderContent(text: string): React.ReactNode[] {
  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = () => {
    if (listItems.length) {
      elements.push(
        <ul key={`ul-${elements.length}`} style={{ margin: "8px 0", paddingLeft: 20, listStyle: "none" }}>
          {listItems.map((item, j) => (
            <li key={j} style={{ position: "relative", paddingLeft: 16, marginBottom: 4, lineHeight: 1.6, fontSize: 14 }}>
              <span style={{ position: "absolute", left: 0, color: "var(--accent)" }}>&#x2022;</span>
              {renderInline(item)}
            </li>
          ))}
        </ul>
      );
      listItems = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Headers
    if (line.startsWith("### ")) { flushList(); elements.push(<h3 key={i} style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)", marginTop: 16, marginBottom: 6 }}>{renderInline(line.slice(4))}</h3>); continue; }
    if (line.startsWith("## ")) { flushList(); elements.push(<h2 key={i} style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)", marginTop: 16, marginBottom: 6 }}>{renderInline(line.slice(3))}</h2>); continue; }
    if (line.startsWith("# ")) { flushList(); elements.push(<h1 key={i} style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)", marginTop: 16, marginBottom: 6 }}>{renderInline(line.slice(2))}</h1>); continue; }

    // List items
    if (line.match(/^\s*[-*]\s/)) { listItems.push(line.replace(/^\s*[-*]\s/, "")); continue; }

    // Numbered list
    if (line.match(/^\s*\d+\.\s/)) { listItems.push(line.replace(/^\s*\d+\.\s/, "")); continue; }

    // Empty line
    if (!line.trim()) { flushList(); continue; }

    // Regular paragraph
    flushList();
    elements.push(<p key={i} style={{ margin: "4px 0", lineHeight: 1.65, fontSize: 14 }}>{renderInline(line)}</p>);
  }
  flushList();
  return elements;
}

function renderInline(text: string): React.ReactNode {
  // Bold + italic combined
  let result: React.ReactNode[] = [];
  const parts = text.split(/(\*\*\*.*?\*\*\*|\*\*.*?\*\*|\*.*?\*|`.*?`)/g);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.startsWith("***") && p.endsWith("***")) result.push(<strong key={i}><em>{p.slice(3, -3)}</em></strong>);
    else if (p.startsWith("**") && p.endsWith("**")) result.push(<strong key={i} style={{ color: "var(--text-primary)" }}>{p.slice(2, -2)}</strong>);
    else if (p.startsWith("*") && p.endsWith("*")) result.push(<em key={i} style={{ color: "var(--accent-light)" }}>{p.slice(1, -1)}</em>);
    else if (p.startsWith("`") && p.endsWith("`")) result.push(<code key={i} style={{ background: "rgba(59,130,246,0.1)", padding: "1px 5px", borderRadius: 4, fontSize: 13, fontFamily: "JetBrains Mono, monospace", color: "var(--accent-light)" }}>{p.slice(1, -1)}</code>);
    else result.push(<span key={i}>{p}</span>);
  }
  return <>{result}</>;
}

// =============================================================================
// Chat Interface
// =============================================================================

function ChatInterface({ connection, onDisconnect, market, unavailableMarket, initialQuestion }: MarketSelection & {
  connection: StagingConnection;
  onDisconnect: () => void;
  initialQuestion: string;
}) {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState(initialQuestion);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const threadId = useRef<string | null>(null);
  const activeSession = useRef<Session | null>(null);
  const sending = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeSession.current?.close();
    };
  }, []);

  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, isRunning]);

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text || sending.current) return;
    sending.current = true;
    setError(null);
    setIsRunning(true);

    try {
      const { legacyLimitlessData } = await requireGambit(connection.aomi);
      if (!mounted.current) return;

      setInput("");
      setMessages(prev => [...prev, { role: "user", content: text }]);
      const session = createStagingSession(connection.aomi, threadId.current ??= crypto.randomUUID());
      activeSession.current = session;
      const result = await readStagingTurn(session, text, market);
      if (!mounted.current) return;

      if (!result) {
        threadId.current = null;
        setError("The agent requested an action. This app did not approve or sign it. Your next message starts a new thread.");
        return;
      }
      setMessages(prev => [...prev, {
        role: "assistant",
        content: result.reply || "Staging did not return a text reply.",
        tools: result.tools,
        legacyLimitlessData: legacyLimitlessData && result.tools.length > 0,
      }]);
    } catch (error) {
      if (mounted.current) setError(stagingError(error));
    } finally {
      activeSession.current = null;
      sending.current = false;
      if (mounted.current) setIsRunning(false);
    }
  }, [connection, input, market]);

  const { address } = connection;
  const shortAddr = `${address.slice(0, 6)}...${address.slice(-4)}`;
  const quickPrompts = market
    ? [marketQuestion(market, "rules"), ...(market.previewSide ? [marketQuestion(market, "preview")] : [])]
    : ["What’s active in crypto on Limitless?", "Show the sports market pulse", "Show my positions"];

  return (
    <div className="noise chat-root">
      {/* Header */}
      <header className="chat-header">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div className="chat-logo">
            <span className="font-display" style={{ fontSize: 14, color: "#fff" }}>G</span>
          </div>
          <div>
            <div className="font-display" style={{ fontSize: 16, letterSpacing: "0.04em", lineHeight: 1 }}>GAMBIT</div>
            <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 2 }}>
              <span className={`chat-status-dot ${error ? "error" : "live"}`} />
              <span style={{ fontSize: 11, color: error ? "var(--red-alert)" : "var(--turf)", fontFamily: "JetBrains Mono, monospace" }}>
                Staging &middot; Read-only &middot; {shortAddr}
              </span>
            </div>
          </div>
        </div>
        <div className="chat-nav-actions">
          <Link href="/" className="font-display chat-disconnect-btn">EXPLORE</Link>
          <button onClick={onDisconnect} className="font-display chat-disconnect-btn">SIGN OUT</button>
        </div>
      </header>

      {/* Messages */}
      <div className="chat-messages">
        <div className="chat-messages-inner">
          <SelectedMarket market={market} unavailableMarket={unavailableMarket} />
          {messages.length === 0 && (
            <div className="chat-empty">
              <h2 className="font-display" style={{ fontSize: 32, letterSpacing: "0.02em", textTransform: "uppercase", marginBottom: 12, lineHeight: 1 }}>
                {market ? "Ask about this market" : "Ask Gambit"}
              </h2>
              <p style={{ fontSize: 14, color: "var(--text-secondary)", maxWidth: 380, margin: "0 auto 36px", lineHeight: 1.7 }}>Ask about markets, analyze odds, or preview a bet. Set up any API credentials in your Library, not in this chat. <StagingLink />.</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
                {quickPrompts.map((q) => (
                  <button key={q} onClick={() => { setInput(q); inputRef.current?.focus(); }} className="chat-quick-btn">
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="chat-error" role="alert">
              <p style={{ margin: 0, fontWeight: 600, marginBottom: 4 }}>Staging Chat</p>
              <p style={{ margin: 0, opacity: 0.8 }}>{error}</p>
            </div>
          )}

          {messages.map((msg, i) => (
            <div key={i} className={`chat-msg-row ${msg.role}`}>
              {msg.role === "assistant" && (
                <div className="chat-avatar bot">G</div>
              )}
              <div className={`chat-bubble ${msg.role}`}>
                {msg.role === "assistant" && <div className="chat-sender">Gambit</div>}
                <div className="chat-bubble-content">
                  {msg.legacyLimitlessData && <p className="chat-data-warning">Staging release 1 doesn’t fully read the current Limitless format. Verify these results directly on Limitless.</p>}
                  {msg.role === "assistant" ? renderContent(msg.content) : <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{msg.content}</p>}
                </div>
                {msg.tools && (
                  <p style={{ fontSize: 11, color: "var(--text-muted)", margin: "8px 0 0", overflowWrap: "anywhere" }}>
                    {msg.tools.length ? `Gambit tools: ${msg.tools.join(", ")}` : "No Gambit tool call recorded for this turn."}
                  </p>
                )}
              </div>
              {msg.role === "user" && (
                <div className="chat-avatar user">
                  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="#fff" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>
                </div>
              )}
            </div>
          ))}

          {isRunning && (
            <div className="chat-msg-row assistant">
              <div className="chat-avatar bot">G</div>
              <div className="chat-bubble assistant chat-typing">
                <span className="typing-dot" /><span className="typing-dot" /><span className="typing-dot" />
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Input */}
      <div className="chat-input-area">
        <div className="chat-input-container">
          <div className="chat-input-wrapper">
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), handleSend())}
              aria-label="Staging chat message"
              placeholder="Ask about markets, odds, or previews…"
              disabled={isRunning}
              className="chat-input"
            />
            <button
              onClick={handleSend}
              aria-label="Send message"
              disabled={!input.trim() || isRunning}
              className="chat-send-btn"
              style={{ opacity: input.trim() && !isRunning ? 1 : 0.35 }}
            >
              <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="#fff" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5" />
              </svg>
            </button>
          </div>
          <p className="font-display" style={{ textAlign: "center", fontSize: 10, color: "var(--text-muted)", marginTop: 8, letterSpacing: "0.08em" }}>GAMBIT &middot; STAGING &middot; NO ORDER SUBMISSION</p>
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// Root
// =============================================================================

export default function AomiChat({ market, initialQuestion, unavailableMarket }: MarketSelection & { initialQuestion: string }) {
  const [connection, setConnection] = useState<StagingConnection | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = async () => {
    if (connecting) return;
    const provider = (window as Window & { ethereum?: EIP1193Provider }).ethereum;
    if (!provider) {
      setError("Enable an Ethereum wallet extension, such as MetaMask or Coinbase Wallet.");
      return;
    }
    setError(null);
    setConnecting(true);
    try {
      setConnection(await connectToStaging(provider));
    } catch (error) {
      setError(stagingError(error));
    } finally {
      setConnecting(false);
    }
  };
  const disconnect = useCallback(() => {
    if (!connection) return;
    setConnection(null);
    void connection.signOut().catch(() => undefined);
  }, [connection]);

  useEffect(() => {
    if (!connection) return;
    const { provider, address } = connection;
    const onAccountsChanged = (accounts: string[]) => {
      if (accounts[0]?.toLowerCase() !== address.toLowerCase()) disconnect();
    };
    provider.on?.("accountsChanged", onAccountsChanged);
    provider.on?.("disconnect", disconnect);
    return () => {
      provider.removeListener?.("accountsChanged", onAccountsChanged);
      provider.removeListener?.("disconnect", disconnect);
    };
  }, [connection, disconnect]);

  if (!connection) return <WalletGate onConnect={connect} connecting={connecting} error={error} market={market} unavailableMarket={unavailableMarket} />;
  return <ChatInterface connection={connection} onDisconnect={disconnect} market={market} initialQuestion={initialQuestion} unavailableMarket={unavailableMarket} />;
}
