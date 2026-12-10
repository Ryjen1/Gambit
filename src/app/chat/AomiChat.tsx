"use client";

import type { Session } from "@aomi-labs/client";
import { ArrowRightIcon, CalculatorIcon, ChartBarIcon, DocumentTextIcon, QuestionMarkCircleIcon, TrophyIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { useState, useRef, useEffect, useCallback, type FormEvent } from "react";
import type { EIP1193Provider } from "viem";
import { GambitUnlockError, INVITE_CODE_MAX_LENGTH } from "@/lib/gambit-access";
import { marketHref } from "@/lib/limitless-market";
import styles from "../markets.module.css";
import {
  chatErrorMessage, connectToStaging, createStagingSession, getGambitAccess, readStagingTurn,
  type GambitAccess, type StagingConnection,
} from "./aomi-staging";
import { marketQuestion, type MarketChatContext } from "./market-context";

// =============================================================================
// Wallet Gate
// =============================================================================

type MarketSelection = { market: MarketChatContext | null; unavailableMarket: boolean };

function SelectedMarket({ market, unavailableMarket }: MarketSelection) {
  if (!market && !unavailableMarket) return null;
  return <div className="chat-context">
    {market ? (
      <><span className={styles.kicker}>ASKING ABOUT</span><Link href={marketHref(market.slug)} prefetch={false}>{market.event ? `${market.event} · ${market.title}` : market.title}</Link></>
    ) : <p role="status">Couldn’t load the selected market. <Link href="/">Pick a market in Explore</Link> or start a general chat.</p>}
  </div>;
}

function WalletGate({ onConnect, connecting, error, market, unavailableMarket }: MarketSelection & { onConnect: () => void; connecting: boolean; error: string | null }) {
  return (
    <main className={`${styles.wrap} chat-gate`} id="main-content" aria-labelledby="chat-gate-title">
      <div className="chat-gate-card">
        <p className="chat-beta">Invite-only beta</p>
        <h1 id="chat-gate-title">Ask <em>Gambit.</em></h1>
        <p className="chat-gate-copy">Find markets, understand the rules, and preview bets without placing them.</p>
        <SelectedMarket market={market} unavailableMarket={unavailableMarket} />
        <div className="chat-gate-actions">
          <button type="button" onClick={onConnect} disabled={connecting} className={styles.primaryButton}>
            {connecting ? "Signing in…" : "Sign in with wallet"} <ArrowRightIcon aria-hidden="true" />
          </button>
          <Link href="/" className={styles.secondaryButton}>Explore without signing in</Link>
        </div>
        {error && <p className="chat-error" role="alert">{error}</p>}
        <p className="chat-gate-note">Use the wallet linked to your Aomi account. Signing in won’t move any funds. New here? Have your invite code ready.</p>
      </div>
    </main>
  );
}

type SetupAccess = Exclude<GambitAccess, { status: "ready" }> | { status: "error"; message: string };
type ChatAccess = SetupAccess | { status: "ready"; positionsConfigured: boolean };

const unlockErrors = {
  invalid_code: "That code did not work. Check it and try again.",
  invite_required: "Enter your invite code to continue.",
  session_expired: "Your session expired. Sign out and sign in again.",
  unavailable: "Couldn’t unlock Chat. Try again.",
};

function GambitSetup({ access, checking, onCheck, onUnlock }: {
  access: SetupAccess | null;
  checking: boolean;
  onCheck: () => void;
  onUnlock: (code: string | undefined, signal: AbortSignal) => Promise<void>;
}) {
  const [code, setCode] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [failure, setFailure] = useState<GambitUnlockError["code"] | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  if (!access) return <p className="chat-loading">Checking Chat access…</p>;
  if (access.status === "error") return (
    <section className="chat-setup-card" aria-labelledby="chat-setup-title">
      <h1 id="chat-setup-title">Couldn’t check Chat access</h1>
      <p className="chat-error" role="alert">{access.message}</p>
      <div className="chat-gate-actions">
        <button type="button" onClick={onCheck} disabled={checking} className={styles.primaryButton}>
          {checking ? "Checking…" : "Try again"}
        </button>
      </div>
    </section>
  );

  const needsCode = access.status === "missing";
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current || (needsCode && !code.trim())) return;
    const request = new AbortController();
    pending.current = request;
    setUnlocking(true);
    setFailure(null);
    try {
      await onUnlock(needsCode ? code.trim() : undefined, request.signal);
    } catch (error) {
      if (!request.signal.aborted) setFailure(error instanceof GambitUnlockError ? error.code : "unavailable");
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setUnlocking(false);
    }
  };

  return (
    <section className="chat-setup-card" aria-labelledby="chat-setup-title">
      <h1 id="chat-setup-title">{needsCode ? "Gambit Chat is in staging beta" : "Gambit Chat is turned off"}</h1>
      <p>{needsCode ? "Enter your invite code to continue." : "Unlock to turn it back on."}</p>
      <form onSubmit={submit}>
        <div className="chat-unlock-controls">
          {needsCode && <input
            type="text" aria-label="Invite code" placeholder="Invite code" required
            maxLength={INVITE_CODE_MAX_LENGTH} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            value={code} onChange={(event) => { setCode(event.target.value); setFailure(null); }}
            aria-invalid={failure === "invalid_code"} aria-describedby={failure ? "chat-unlock-error" : undefined}
            disabled={unlocking}
          />}
          <button type="submit" className={styles.primaryButton} disabled={unlocking || (needsCode && !code.trim())}>
            {unlocking ? "Unlocking…" : "Unlock"}
          </button>
        </div>
        {failure && <p id="chat-unlock-error" className="chat-unlock-error" role="alert">{unlockErrors[failure]}</p>}
      </form>
      {needsCode && <p className="chat-setup-hint">No code? Ask the person who shared Gambit with you.</p>}
    </section>
  );
}

// =============================================================================
// Message types
// =============================================================================

interface ChatMsg {
  role: "user" | "assistant";
  content: string;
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
        <ul key={`ul-${elements.length}`}>
          {listItems.map((item, j) => <li key={j}>{renderInline(item)}</li>)}
        </ul>
      );
      listItems = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Headers
    if (line.startsWith("### ")) { flushList(); elements.push(<h3 key={i}>{renderInline(line.slice(4))}</h3>); continue; }
    if (line.startsWith("## ")) { flushList(); elements.push(<h2 key={i}>{renderInline(line.slice(3))}</h2>); continue; }
    if (line.startsWith("# ")) { flushList(); elements.push(<h1 key={i}>{renderInline(line.slice(2))}</h1>); continue; }

    // List items
    if (line.match(/^\s*[-*]\s/)) { listItems.push(line.replace(/^\s*[-*]\s/, "")); continue; }

    // Numbered list
    if (line.match(/^\s*\d+\.\s/)) { listItems.push(line.replace(/^\s*\d+\.\s/, "")); continue; }

    // Empty line
    if (!line.trim()) { flushList(); continue; }

    // Regular paragraph
    flushList();
    elements.push(<p key={i}>{renderInline(line)}</p>);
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
    else if (p.startsWith("**") && p.endsWith("**")) result.push(<strong key={i}>{p.slice(2, -2)}</strong>);
    else if (p.startsWith("*") && p.endsWith("*")) result.push(<em key={i}>{p.slice(1, -1)}</em>);
    else if (p.startsWith("`") && p.endsWith("`")) result.push(<code key={i}>{p.slice(1, -1)}</code>);
    else result.push(<span key={i}>{p}</span>);
  }
  return <>{result}</>;
}

// =============================================================================
// Chat Interface
// =============================================================================

const generalStarters = [
  { title: "Crypto markets", hint: "Which crypto markets are active?", question: "Which crypto markets are active on Limitless?", Icon: ChartBarIcon },
  { title: "Sports markets", hint: "Which sports markets are open?", question: "Which sports markets are open on Limitless?", Icon: TrophyIcon },
  { title: "Market prices", hint: "What does a 65¢ price mean?", question: "What does a 65¢ price mean in a prediction market?", Icon: QuestionMarkCircleIcon },
];

function ChatWelcome({ market, positionsConfigured, busy, onDraft }: {
  market: MarketChatContext | null;
  positionsConfigured: boolean;
  busy: boolean;
  onDraft: (question: string) => void;
}) {
  const starters = market ? [
    { title: "Explain the rules", hint: "What decides the outcome?", question: marketQuestion(market, "rules"), Icon: DocumentTextIcon },
    ...(market.previewSide ? [{ title: "Preview a $5 bet", hint: "What could a $5 bet pay?", question: marketQuestion(market, "preview"), Icon: CalculatorIcon }] : []),
  ] : generalStarters;

  return (
    <section className="chat-empty" aria-labelledby="chat-welcome-title">
      <h1 id="chat-welcome-title">{market ? "Ask about this market" : "Ask Gambit"}</h1>
      <p className="chat-empty-copy">{market
        ? "Get the rules in plain English, or ask what the prices mean."
        : "Find markets on Limitless, learn what decides the outcome, or see what a bet could pay."}</p>
      <p className="chat-starters-label" id="chat-starters-label">Try asking</p>
      <div className="chat-quick-actions" role="group" aria-labelledby="chat-starters-label">
        {starters.map(({ title, hint, question, Icon }) => (
          <button type="button" className="chat-starter" key={title} onClick={() => onDraft(question)} disabled={busy}>
            <span className="chat-starter-title"><Icon aria-hidden="true" />{title}</span>
            <span className="chat-starter-hint">{hint}</span>
          </button>
        ))}
      </div>
      {!market && positionsConfigured && (
        <button type="button" className="chat-positions" onClick={() => onDraft("Show my positions")} disabled={busy}>Show my positions</button>
      )}
    </section>
  );
}

function ChatInterface({ connection, onDisconnect, market, unavailableMarket, initialQuestion }: MarketSelection & {
  connection: StagingConnection;
  onDisconnect: () => void;
  initialQuestion: string;
}) {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState(initialQuestion);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [access, setAccess] = useState<ChatAccess | null>(null);
  const [checkingAccess, setCheckingAccess] = useState(false);
  const messagesRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const threadId = useRef<string | null>(null);
  const activeSession = useRef<Session | null>(null);
  const accessCheckPending = useRef(false);
  const sending = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeSession.current?.close();
    };
  }, []);

  const checkAccess = useCallback(async () => {
    if (accessCheckPending.current || sending.current) return;
    accessCheckPending.current = true;
    setCheckingAccess(true);
    try {
      const result = await getGambitAccess(connection.aomi);
      if (mounted.current) setAccess(result);
    } catch (error) {
      if (mounted.current) setAccess({ status: "error", message: chatErrorMessage(error, "access") });
    } finally {
      accessCheckPending.current = false;
      if (mounted.current) setCheckingAccess(false);
    }
  }, [connection]);

  useEffect(() => { void checkAccess(); }, [checkAccess]);

  const handleUnlock = useCallback(async (code: string | undefined, signal: AbortSignal) => {
    try {
      await connection.unlockGambit(code, signal);
      if (mounted.current && !signal.aborted) {
        setAccess((current) => ({ status: "ready", positionsConfigured: current?.status === "disabled" && current.positionsConfigured }));
      }
    } catch (error) {
      if (!(error instanceof GambitUnlockError) || error.code !== "invite_required") throw error;
      if (mounted.current && !signal.aborted) setAccess({ status: "missing" });
    }
  }, [connection]);

  const ready = access?.status === "ready";
  const accessAnnouncement = checkingAccess || !access ? "Checking Chat access…"
    : ready ? "Gambit Chat is ready."
    : access.status === "missing" ? "Enter your invite code to unlock Gambit Chat."
    : access.status === "disabled" ? "Gambit Chat is turned off." : "";

  useEffect(() => {
    const pane = messagesRef.current;
    if (pane && (messages.length || isRunning || error)) {
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      pane.scrollTo({ top: pane.scrollHeight, behavior: reducedMotion ? "auto" : "smooth" });
    }
  }, [messages, isRunning, error]);

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!ready || !text || sending.current) return;
    sending.current = true;
    setError(null);
    setIsRunning(true);

    try {
      // Recheck in case Gambit was turned off after this page became ready.
      const currentAccess = await getGambitAccess(connection.aomi);
      if (!mounted.current) return;
      if (currentAccess.status !== "ready") {
        setAccess(currentAccess);
        return;
      }

      setInput("");
      setMessages(prev => [...prev, { role: "user", content: text }]);
      const session = createStagingSession(connection.aomi, threadId.current ??= crypto.randomUUID());
      activeSession.current = session;
      const result = await readStagingTurn(session, text, market);
      if (!mounted.current) return;

      if (!result) {
        threadId.current = null;
        setError("Gambit stopped this reply because it asked for approval. No transaction was signed or sent.");
        return;
      }
      setMessages(prev => [...prev, {
        role: "assistant",
        content: result.reply || "Gambit didn’t return an answer. Try asking again.",
        legacyLimitlessData: currentAccess.legacyLimitlessData && result.tools.length > 0,
      }]);
    } catch (error) {
      if (mounted.current) setError(chatErrorMessage(error, "reply"));
    } finally {
      activeSession.current = null;
      sending.current = false;
      if (mounted.current) setIsRunning(false);
    }
  }, [connection, input, market, ready]);

  return (
    <main className="chat-root" id="main-content" aria-label="Gambit Chat">
      <div className={`${styles.wrap} chat-content chat-session`}>
        <p className="chat-beta">Chat beta</p>
        <button type="button" onClick={onDisconnect} className={styles.secondaryButton}>Sign out</button>
      </div>
      <p className="chat-access-status" role="status">{accessAnnouncement}</p>

      {/* Messages */}
      <div className="chat-messages" ref={messagesRef} role="region" aria-label="Conversation" tabIndex={0}>
        <div className={`${styles.wrap} chat-content chat-messages-inner`}>
          {ready && <SelectedMarket market={market} unavailableMarket={unavailableMarket} />}
          {ready && messages.length === 0 && (
            <ChatWelcome
              market={market}
              positionsConfigured={access.positionsConfigured}
              busy={isRunning}
              onDraft={(question) => { setInput(question); inputRef.current?.focus(); }}
            />
          )}

          {error && <p className="chat-error" role="alert">{error}</p>}

          {messages.map((msg, i) => (
            <div key={i} className={`chat-msg-row ${msg.role}`}>
              {msg.role === "assistant" && (
                <div className="chat-avatar bot" aria-hidden="true">G</div>
              )}
              <div className={`chat-bubble ${msg.role}`}>
                {msg.role === "assistant" && <div className="chat-sender">Gambit</div>}
                <div className="chat-bubble-content">
                  {msg.legacyLimitlessData && <p className="chat-data-warning">This answer may be missing some market or position data. Double-check the details on Limitless.</p>}
                  {msg.role === "assistant" ? renderContent(msg.content) : <p>{msg.content}</p>}
                </div>
              </div>
              {msg.role === "user" && (
                <div className="chat-avatar user" aria-hidden="true">
                  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>
                </div>
              )}
            </div>
          ))}

          {isRunning && (
            <div className="chat-msg-row assistant">
              <div className="chat-avatar bot" aria-hidden="true">G</div>
              <div className="chat-bubble assistant chat-typing" role="status" aria-label="Gambit is replying">
                <span className="typing-dot" /><span className="typing-dot" /><span className="typing-dot" />
              </div>
            </div>
          )}
          {access?.status !== "ready" && <GambitSetup access={access} checking={checkingAccess} onCheck={checkAccess} onUnlock={handleUnlock} />}
        </div>
      </div>

      {/* Input */}
      {ready && <div className="chat-input-area">
        <div className={`${styles.wrap} chat-content`}>
          <div className="chat-input-wrapper">
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), handleSend())}
              aria-label="Message Gambit"
              placeholder={market ? "Ask about this market…" : "Ask a question…"}
              disabled={isRunning}
              className="chat-input"
            />
            <button
              type="button"
              onClick={handleSend}
              aria-label="Send message"
              disabled={!input.trim() || isRunning}
              className="chat-send-btn"
            >
              Send
              <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5" />
              </svg>
            </button>
          </div>
          <p className="chat-input-note">Gambit can preview bets, but it can’t place them.</p>
        </div>
      </div>}
    </main>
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
      setError("No wallet found. Open this page in a browser with a wallet, such as MetaMask or Coinbase Wallet, and try again.");
      return;
    }
    setError(null);
    setConnecting(true);
    try {
      setConnection(await connectToStaging(provider));
    } catch (error) {
      setError(chatErrorMessage(error, "sign-in"));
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
