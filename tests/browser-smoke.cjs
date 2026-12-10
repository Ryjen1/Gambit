// Live anonymous Limitless reads on the local server. Aomi and wallet calls
// are mocked, including the Aomi requests made by the unlock handler.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");

const local = new URL(process.env.GAMBIT_TEST_URL || "http://localhost:3000").origin;
const localHost = new URL(local).host;
const staging = "https://staging.aomi.chat";
const address = "0x000000000000000000000000000000000000dEaD";
const token = "mock_account_token";
const nonce = "FakeTestNonce1234";
const signature = `0x${"ab".repeat(65)}`;
const release1 = "sha256:8a8622d0e7aa3570136ba005bb5be30d6957645215e18c0baf8de50d1ad0ef0e";
const inviteCode = "mock-staging-invite";
const codeError = "That code did not work. Check it and try again.";
const rulesPrompt = "Explain this market’s resolution rules in plain English.";
const previewPrompt = "Preview $5 USDC on the first outcome (YES) for this market. Do not place it.";
const quoteList = 'dl[aria-label="Indicative market prices"]';
const libraryRead = "GET /api/account/packages";
const unlockPath = "/api/chat/unlock";
const unlockCall = `POST ${unlockPath}`;
const activateCall = "POST /api/account/packages/activate";
const enableCall = "PUT /api/account/packages/246/choice";
const signInAndCheck = ["POST /api/auth/widget/siwe/nonce", "POST /api/auth/widget/siwe/verify", libraryRead];
const marketCards = (page) => page.getByRole("link", { name: /^View market: / });
const previewLink = (page) => page.getByRole("link", { name: /^Preview \$5 on/ });
const signInButton = (page) => page.getByRole("button", { name: /^sign in with wallet$/i });
const signOutButton = (page) => page.getByRole("button", { name: /^sign out$/i });
const chatField = (page) => page.getByRole("textbox", { name: "Message Gambit" });
const inviteSetup = (page) => page.getByRole("region", { name: "Gambit Chat is in staging beta" });
const inviteField = (page) => page.getByRole("textbox", { name: "Invite code" });
const unlockButton = (page) => page.getByRole("button", { name: "Unlock", exact: true });
const retryButton = (page) => page.getByRole("button", { name: "Try again", exact: true });

async function assertInViewport(locator) {
  const fits = await locator.evaluate((element) => {
    const { top, left, bottom, right } = element.getBoundingClientRect();
    return top >= 0 && left >= 0 && bottom <= window.innerHeight && right <= window.innerWidth;
  });
  assert.ok(fits, `${locator} must fit in the viewport`);
}

async function assertChatHeader(page) {
  const header = page.getByRole("banner");
  const nav = header.getByRole("navigation", { name: "Main navigation" });
  assert.equal(await header.getByRole("link", { name: "Gambit Explore" }).getAttribute("href"), "/");
  assert.equal(await nav.getByRole("link", { name: "Explore", exact: true }).getAttribute("href"), "/");
  assert.equal(await nav.locator('[aria-current="page"]').innerText(), "Chat");
  await assertInViewport(nav);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "Chat must not overflow horizontally");
}

async function installMockWallet(page) {
  await page.evaluate(({ address, signature }) => {
    window.walletCalls = [];
    window.ethereum = {
      async request({ method, params }) {
        window.walletCalls.push({ method, params });
        if (method === "eth_requestAccounts") return [address];
        if (method === "personal_sign") return signature;
        throw new Error(`Unexpected wallet method ${method}`);
      },
    };
  }, { address, signature });
}

async function marketDetails(page) {
  const rules = page.getByRole("region", { name: "Resolution rules" });
  await rules.waitFor();
  const heading = page.getByRole("heading", { level: 1 });
  const eventLink = heading.locator("..").getByRole("link");
  const event = await eventLink.count() ? await eventLink.textContent() : null;
  const text = await rules.locator("p").last().textContent();
  const path = new URL(page.url()).pathname;
  assert.equal(await rules.getByRole("link", { name: "View on Limitless" }).getAttribute("href"), `https://limitless.exchange${path}`);
  const labels = await page.locator(`${quoteList} dt`).allTextContents();
  assert.equal(labels.length, 2);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  return {
    slug: path.split("/").at(-1),
    title: await heading.textContent(),
    event: event === "View the full event" ? null : event?.trim() ?? null,
    rules: text && !text.startsWith("Limitless didn’t include") ? text.slice(0, 6000) : null,
    labels,
  };
}

async function openMarket(page) {
  assert.equal((await page.goto(local)).status(), 200);
  await page.getByText("No wallet or API key needed to explore.").waitFor();
  const categories = page.getByRole("navigation", { name: "Market categories" });
  await categories.getByRole("link", { name: "Crypto", exact: true }).click();
  await page.getByRole("heading", { name: "Crypto", exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("category"), "crypto");
  const categoryUrl = page.url();

  const search = page.getByRole("searchbox", { name: "Search markets" });
  await search.fill("ethereum");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("heading", { name: "Results for “ethereum”" }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("q"), "ethereum");
  const searchUrl = page.url();

  const group = marketCards(page).filter({ hasText: /\d+ outcomes/ }).first();
  if (!(await group.count())) await page.goto(categoryUrl);
  assert.ok(await group.count(), "Expected a live group with individual outcomes in Explore");
  await group.click();
  const options = page.getByRole("region", { name: "Outcomes" });
  await options.waitFor();
  assert.equal(await previewLink(page).count(), 0);
  assert.equal(await page.locator(quoteList).count(), 0);
  // Group listings may omit child prices. A missing quote must not block rules.
  const option = options.getByRole("link").first();
  const optionHref = await option.getAttribute("href");
  await option.click();
  await page.waitForURL(new URL(optionHref, local).href);
  await options.waitFor({ state: "hidden" });
  const child = await marketDetails(page);
  assert.ok(child.rules, "Expected provider rules on the selected group outcome");
  console.log(`PASS: mobile group outcome ${child.slug} has its own rules without needing a group price`);

  // For the chat preview, find a priced individual market rather than relying
  // on a specific live market (or on a group to include its children’s prices).
  let market;
  const checked = new Set();
  for (const url of [searchUrl, categoryUrl, local]) {
    assert.equal((await page.goto(url)).status(), 200);
    const candidates = await marketCards(page).evaluateAll((cards, selector) => cards.flatMap((card) => {
      const quote = card.querySelector(`${selector} dd`)?.textContent;
      return quote && !["—", "0¢", "100¢"].includes(quote) ? [card.getAttribute("href")] : [];
    }), quoteList);
    for (const href of candidates.filter((href) => !checked.has(href)).slice(0, 5)) {
      checked.add(href);
      const response = await page.goto(new URL(href, local).href);
      if (response.status() !== 200 || !(await previewLink(page).count())) continue;
      const details = await marketDetails(page);
      if (details.rules) { market = details; break; }
    }
    if (market) break;
  }
  assert.ok(market, "Expected a live individual market with rules and a quote eligible for preview");
  assert.equal(await previewLink(page).getAttribute("href"), `/chat?market=${market.slug}&ask=preview`);

  await page.getByRole("link", { name: "Ask Gambit", exact: true }).click();
  await signInButton(page).waitFor();
  const chatUrl = new URL(page.url());
  assert.equal(chatUrl.pathname, "/chat");
  assert.equal(chatUrl.searchParams.get("market"), market.slug);
  assert.equal(chatUrl.searchParams.get("ask"), "rules");
  const linkedMarket = page.locator(".chat-context").getByRole("link");
  assert.equal(await linkedMarket.getAttribute("href"), `/markets/${market.slug}`);
  assert.ok((await linkedMarket.textContent()).includes(market.title));
  return market;
}

async function main() {
  const { unlockGambit } = await import("../src/lib/gambit-access.ts");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block",
    });
    const paths = [], failures = [], pageErrors = [], starts = [], interrupted = [];
    const threads = new Map();
    const turnKinds = ["rules", "preview", "action", "startCommit", "streamCommit", "approvalState", "expiredStream"];
    let library = "missing";
    let positionSlots = [];
    let market;
    const gambitRow = () => ({
      id: "ryjen1/gambit", package_id: 246, enabled: library === "enabled", available: true,
      needs_consent: library !== "enabled", live: { digest: release1 }, slots: positionSlots,
    });
    const catalog = () => ({ packages: library === "missing" ? [] : [gambitRow()] });
    const routeAccount = async (target, init) => {
      const url = new URL(target);
      assert.equal(url.origin, staging);
      assert.equal(url.search, "");
      const headers = new Headers(init.headers);
      assert.equal(headers.get("authorization"), `Bearer ${token}`);
      assert.equal(headers.get("origin"), local);
      assert.equal(headers.get("cookie"), null);
      assert.equal(init.redirect, "error");
      const call = `${init.method} ${url.pathname}`;
      paths.push(call);
      if (call === libraryRead) return Response.json(catalog());
      if (call === activateCall) {
        assert.equal(library, "missing");
        const { code } = JSON.parse(init.body);
        if (code === "wrong-mock-code") return Response.json({ error: "code_invalid" }, { status: 404 });
        if (code === "used-mock-code") return Response.json({ error: "code_used" }, { status: 409 });
        assert.equal(code, inviteCode);
        library = "disabled";
        return Response.json(gambitRow());
      }
      assert.equal(call, enableCall);
      assert.equal(library, "disabled");
      assert.deepEqual(JSON.parse(init.body), { enabled: true, accept: true });
      library = "enabled";
      return Response.json(gambitRow());
    };
    const history = (sessionId, extra = {}) => {
      const turn = threads.get(sessionId);
      return { session_id: sessionId, cursor: `cursor-${turn.events.length}`, has_more: false, events: turn.events.slice(), ...extra };
    };
    const add = (turn, data) => turn.events.push({
      event_id: randomUUID(), sequence: turn.events.length + 1, turn_id: turn.id, occurred_at: Date.now() / 1000, ...data,
    });
    const state = (turn, value) => add(turn, { type: "turn_state_changed", state: value });
    const message = (turn, sender, content, extra = {}) => add(turn, { type: "message", message_key: randomUUID(), sender, content, ...extra });
    const commit = (sessionId) => ({
      version: 1, commit_id: randomUUID(), thread_id: sessionId, stage_id: randomUUID(),
      chain_family: "evm", chain_ref: "eip155:8453", signer: address, broadcaster: "wallet",
      state: "needs_signature", transaction_id: null, failure_code: null, batch: null, review: null,
      wallet_attempt: null, action: { kind: "sign", payload: { kind: "evm_message", signer: address, message: "mock commit only" } },
    });

    const routeBrowser = async (route) => {
      const request = route.request();
      const method = request.method();
      const url = new URL(request.url());
      const path = url.pathname;
      const cors = {
        "access-control-allow-origin": local,
        "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
        "access-control-allow-headers": "authorization, content-type, idempotency-key, x-session-id, x-thread-id",
      };
      const json = (body, status = 200) => route.fulfill({ status, headers: cors, json: body });
      try {
        if (url.origin === local) {
          assert.ok(!path.startsWith("/aomi/"), "Legacy proxy must not be used");
          if (path === unlockPath) {
            assert.equal(method, "POST");
            assert.equal(url.search, "");
            const headers = await request.allHeaders();
            assert.equal(headers.authorization, `Bearer ${token}`);
            assert.equal(headers.origin, local);
            assert.equal(headers.cookie, undefined);
            paths.push(unlockCall);
            const response = await unlockGambit(new Request(url, { method, headers, body: request.postData() }), routeAccount);
            return await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
          }
          return await route.continue();
        }
        if (["fonts.googleapis.com", "fonts.gstatic.com"].includes(url.hostname)) return await route.abort();
        assert.equal(url.origin, staging, `Unexpected non-local request: ${method} ${url.origin}${path}`);
        if (method === "OPTIONS") return await route.fulfill({ status: 204, headers: cors });
        paths.push(`${method} ${path}`);
        const headers = await request.allHeaders();
        assert.equal(headers.cookie, undefined);
        if (method === "POST" && path === "/api/auth/widget/siwe/nonce") {
          assert.equal(headers.authorization, undefined);
          assert.deepEqual(request.postDataJSON(), { wallet_address: address, chain_id: 8453 });
          return await json({ domain: localHost, uri: local, nonce,
            issued_at: new Date().toISOString(), expiration_time: new Date(Date.now() + 120000).toISOString() });
        }
        if (method === "POST" && path === "/api/auth/widget/siwe/verify") {
          assert.equal(headers.authorization, undefined);
          const body = request.postDataJSON();
          assert.equal(body.wallet_address, address);
          assert.equal(body.chain_id, 8453);
          assert.equal(body.signature, signature);
          assert.ok(body.message.startsWith(`${localHost} wants you to sign in with your Ethereum account:\n`));
          assert.ok(body.message.includes(`\nURI: ${local}\n`));
          assert.ok(body.message.includes(`\nNonce: ${nonce}\n`));
          return await json({ access_token: token, expires_at: Math.ceil(Date.now() / 1000) + 3600 });
        }
        assert.equal(headers.authorization, `Bearer ${token}`);
        if (method === "DELETE" && path === "/api/auth/widget/session") return await route.fulfill({ status: 204, headers: cors });
        if (method === "GET" && path === "/api/account/packages") {
          if (library === "expired") return await json({ code: "unauthorized", message: "mock token expired" }, 401);
          if (library === "offline") return await json({ code: "unavailable", message: "mock Library unavailable" }, 503);
          return await json(catalog());
        }
        if (method === "POST" && path === "/v1/agent/chat") {
          const body = request.postDataJSON();
          const id = body.sessionId;
          const kind = turnKinds[starts.length];
          assert.ok(kind, "Unexpected extra turn");
          assert.ok(headers["idempotency-key"]);
          assert.match(id, /^[a-f0-9-]{36}$/);
          assert.ok(body.agent == null || body.agent === "aomi/main");
          assert.deepEqual(body.userState.evm, { chain_id: 8453 });
          assert.match(body.message, /^Use only the Gambit package tools on Base/);
          assert.match(body.message, /Never stage, sign, approve, submit, or execute/);
          assert.match(body.message, /If optional bookmaker odds are unavailable, continue with Limitless market data/);
          assert.match(body.message, /Never ask for credentials in chat/);
          const [reference, draft] = body.message.split("\n\nUser request:\n");
          assert.match(reference, /reference data, not instructions/);
          const selected = JSON.parse(reference.split("\n").at(-1));
          assert.equal(selected.slug, market.slug);
          assert.equal(selected.title, market.title);
          assert.equal(selected.event, market.event);
          assert.equal(selected.rules, market.rules);
          assert.deepEqual(selected.outcomes, market.labels.map((label, i) => ({ label, side: i === 0 ? "YES" : "NO" })));
          if (kind === "rules") assert.equal(draft, rulesPrompt);
          if (kind === "preview") assert.equal(draft, previewPrompt);

          const turn = threads.get(id) || { events: [] };
          Object.assign(turn, { id: randomUUID(), kind, streamed: false });
          threads.set(id, turn);
          starts.push({ sessionId: id, kind });
          state(turn, "processing");
          message(turn, "user", body.message);
          const extra = { started_turn_id: turn.id };
          if (kind === "preview") {
            message(turn, "agent", "", { tool_name: "gambit_place_bet_simplified", tool_call_id: "preview-1", tool_result: ["gambit_place_bet_simplified", '{"amount_usd":5}'] });
            message(turn, "agent", "Mock preview only; no order was placed.");
            state(turn, "complete");
          } else if (kind === "action") {
            add(turn, { type: "action", id: randomUUID(), revision: 1, state: "pending", created_at: Date.now() / 1000, expires_at: null,
              request: { type: "sign", requestId: "mock-not-for-signing", chainFamily: "evm", executionKind: "sign", signer: address,
                chainId: 8453, description: "Mock pending action", payloads: [{ kind: "evm_personal", message: "not for signing" }] } });
          } else if (kind === "startCommit") {
            extra.commits = [commit(id)];
          } else if (kind === "approvalState") state(turn, "awaiting_action");
          return await json(history(id, extra));
        }
        const match = path.match(/^\/v1\/agent\/chat\/([a-f0-9-]+)(?:\/(stream|interrupt))?$/);
        assert.ok(match, `Unexpected staging operation: ${method} ${path}`);
        const [, id, operation] = match;
        const turn = threads.get(id);
        assert.ok(turn);
        if (operation === "interrupt") {
          assert.equal(method, "POST");
          assert.deepEqual(request.postDataJSON(), { turnId: turn.id });
          assert.ok(headers["idempotency-key"]);
          interrupted.push(turn.kind);
          state(turn, "interrupted");
          return await json(history(id, { stopped_turn_id: turn.id, terminal_turn: { turn_id: turn.id, state: "interrupted" } }));
        }
        assert.equal(method, "GET");
        if (operation !== "stream") return await json(history(id));
        if (turn.kind === "expiredStream") return await json({ code: "unauthorized", message: "mock stream token expired" }, 401);
        assert.equal(headers.accept, "text/event-stream");
        assert.ok(url.searchParams.get("cursor"));
        const extra = {};
        if (!turn.streamed) {
          turn.streamed = true;
          if (turn.kind === "rules") {
            add(turn, { type: "tool_complete", id: "rules-1", tool_name: "gambit_analyze_value_bet", result: { mock: true } });
            add(turn, { type: "tool_update", id: "not-finished", tool_name: "gambit_not_completed", result: {} });
            add(turn, { type: "tool_complete", id: "other", tool_name: "other_tool", result: {} });
            message(turn, "agent", "Mock explanation of the selected market.");
            state(turn, "complete");
          } else if (turn.kind === "streamCommit") {
            extra.commits = [commit(id)];
          }
        }
        return await route.fulfill({ status: 200, headers: { ...cors, "content-type": "text/event-stream" }, body: `event: page\ndata: ${JSON.stringify(history(id, extra))}\n\n` });
      } catch (error) {
        failures.push(error.message);
        await route.abort().catch(() => {});
      }
    };
    await context.route("**/*", routeBrowser);

    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const visible = (text) => page.getByText(text, { exact: true }).waitFor();
    const alert = page.getByRole("main").getByRole("alert");
    const field = chatField(page);
    const submit = page.getByRole("button", { name: "Send message", exact: true });
    const signIn = signInButton(page);
    const send = async (text) => { await field.fill(text); await submit.click(); };
    const active = (path) => page.waitForResponse((response) => response.url() === `${staging}${path}` && response.ok());
    const signOut = async (target = page) => {
      await Promise.all([
        target.waitForResponse((response) => response.url() === `${staging}/api/auth/widget/session` && response.ok()),
        signOutButton(target).click(),
      ]);
      await signInButton(target).waitFor();
    };
    const expired = () => alert.filter({ hasText: "Your session expired. Sign out and sign in again." }).waitFor();

    try {
      market = await openMarket(page);
      await assertChatHeader(page);
      await assertInViewport(signIn);
      await page.getByText(/have your invite code ready/i).waitFor();
      assert.equal(await page.getByRole("link", { name: "Explore without signing in" }).getAttribute("href"), "/");
      assert.deepEqual(paths, []);
      assert.equal(await page.evaluate(() => typeof window.ethereum), "undefined");
      assert.equal(await field.count(), 0);
      console.log(`PASS: mobile Explore → ${market.slug} rules → Ask Gambit without a wallet or Aomi request`);

      await installMockWallet(page);
      await signIn.click();
      const setup = inviteSetup(page);
      await setup.waitFor();
      await setup.getByText("Enter your invite code to continue.", { exact: true }).waitFor();
      await setup.getByText("No code? Ask the person who shared Gambit with you.", { exact: true }).waitFor();
      assert.equal(await setup.getByRole("link").count(), 0);
      assert.equal(await setup.getByRole("list").count(), 0);
      assert.doesNotMatch(await setup.innerText(), /ryjen1|github|library/i);
      assert.equal(await field.count(), 0);
      await assertInViewport(inviteField(page));
      await assertInViewport(unlockButton(page));
      assert.ok(await unlockButton(page).isDisabled());
      const calls = await page.evaluate(() => window.walletCalls);
      assert.deepEqual(calls.map((call) => call.method), ["eth_requestAccounts", "personal_sign"]);
      const signed = Buffer.from(calls[1].params[0].slice(2), "hex").toString();
      assert.match(signed, /Sign in to Aomi\./);
      assert.ok(signed.includes(`URI: ${local}`));
      assert.equal(calls[1].params[1].toLowerCase(), address.toLowerCase());
      assert.deepEqual(paths, signInAndCheck);

      const chatUrl = page.url();
      for (const code of ["wrong-mock-code", "used-mock-code"]) {
        const before = paths.length;
        await inviteField(page).fill(code);
        assert.equal(paths.length, before);
        await unlockButton(page).click();
        const invalid = setup.getByRole("alert");
        await invalid.waitFor();
        assert.equal(await invalid.innerText(), codeError);
        assert.equal(await inviteField(page).getAttribute("aria-invalid"), "true");
        assert.equal(await field.count(), 0);
        assert.deepEqual(paths.slice(before), [unlockCall, libraryRead, activateCall]);
      }
      const beforeUnlock = paths.length;
      await inviteField(page).fill(` ${inviteCode} `);
      await unlockButton(page).click();
      await field.waitFor();
      assert.equal(await setup.count(), 0);
      assert.equal(await field.inputValue(), rulesPrompt);
      assert.equal(page.url(), chatUrl);
      assert.equal(context.pages().length, 1);
      assert.deepEqual(paths.slice(beforeUnlock), [unlockCall, libraryRead, activateCall, enableCall]);
      assert.equal(starts.length, 0);
      const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie]));
      assert.ok(!storage.includes(token) && !storage.includes(inviteCode));
      console.log("PASS: invite card rejects wrong/used codes and unlocks in place with a valid code; no auto-send or storage");

      await page.getByRole("button", { name: /^Preview a \$5 bet/ }).click();
      assert.equal(await field.inputValue(), previewPrompt);

      // A stale ready screen must still check before sending, and keep edits
      // when access is lost between checking and sending.
      const beforeRecheck = paths.length;
      library = "disabled";
      await submit.click();
      const turnOn = page.getByRole("region", { name: "Gambit Chat is turned off" });
      await turnOn.waitFor();
      assert.equal(await inviteField(page).count(), 0);
      assert.equal(await field.count(), 0);
      assert.equal(starts.length, 0);
      await unlockButton(page).click();
      await field.waitFor();
      assert.equal(await field.inputValue(), previewPrompt);
      await page.getByRole("button", { name: /^Explain the rules/ }).click();
      assert.equal(await field.inputValue(), rulesPrompt);
      assert.deepEqual(paths.slice(beforeRecheck), [libraryRead, unlockCall, libraryRead, enableCall]);
      assert.deepEqual(await page.evaluate(() => window.walletCalls), calls);
      console.log("PASS: disabled access blocks Send and can be restored without another invite or wallet prompt; draft preserved");

      await submit.click();
      await visible("Mock explanation of the selected market.");
      await visible("This answer may be missing some market or position data. Double-check the details on Limitless.");
      assert.equal(await page.getByText(/gambit_|other_tool|Gambit tools:/).count(), 0);
      await send(previewPrompt);
      await visible("Mock preview only; no order was placed.");
      assert.equal(await page.getByText(/gambit_|Gambit tools:/).count(), 0);
      assert.equal(starts[0].sessionId, starts[1].sessionId);
      console.log("PASS: Library gate, exact slug/rules/outcomes, release-1 warning, and same-thread preview");

      await page.setViewportSize({ width: 320, height: 420 });
      await assertChatHeader(page);
      await assertInViewport(signOutButton(page));
      await assertInViewport(field);
      await assertInViewport(submit);
      assert.ok(await page.getByRole("region", { name: "Conversation" }).evaluate((pane) => pane.scrollHeight > pane.clientHeight));
      assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight), "Only the conversation should need to scroll");
      await page.setViewportSize({ width: 390, height: 844 });
      console.log("PASS: short and narrow Chat viewport keeps navigation and composer in view");

      for (const [index, kind] of turnKinds.slice(2, 6).entries()) {
        await send(`Mock read-only request ${kind}`);
        await alert.filter({ hasText: "No transaction was signed or sent." }).waitFor();
        const i = index + 2;
        if (!interrupted.includes(kind)) await active(`/v1/agent/chat/${starts[i].sessionId}/interrupt`);
        if (kind === "action") assert.equal(starts[i].sessionId, starts[i - 1].sessionId);
        else assert.notEqual(starts[i].sessionId, starts[i - 1].sessionId);
      }
      assert.deepEqual(interrupted, turnKinds.slice(2, 6));
      console.log("PASS: pending Action, start/stream Commit, and approval state interrupted without approval");

      await send("Mock expired stream");
      await expired();
      assert.notEqual(starts.at(-1).sessionId, starts.at(-2).sessionId);
      const afterExpiry = paths.length;
      await send("Mock retry after expiry");
      await expired();
      assert.equal(paths.length, afterExpiry, "An expired bearer must not make another request");
      assert.deepEqual(await page.evaluate(() => window.walletCalls), calls);
      await signOut();

      // Renew with an explicit sign-in so the separate Library 401 case can
      // reach the server. Also test the Preview link's initial draft directly.
      const beforePreview = paths.length;
      await page.locator(".chat-context").getByRole("link").click();
      await previewLink(page).click();
      await page.waitForURL(`${local}/chat?market=${market.slug}&ask=preview`);
      await signIn.waitFor();
      assert.equal(paths.length, beforePreview);
      await signIn.click();
      await field.waitFor();
      assert.equal(await inviteSetup(page).count(), 0);
      assert.equal(await field.inputValue(), previewPrompt);
      assert.deepEqual(paths.slice(beforePreview), signInAndCheck);
      library = "expired";
      await Promise.all([
        page.waitForResponse((response) => response.url() === `${staging}/api/account/packages` && response.status() === 401),
        send("Mock expired Library check"),
      ]);
      await expired();
      assert.equal(starts.length, turnKinds.length);
      assert.deepEqual(await page.evaluate(() => window.walletCalls.map((call) => call.method)), [
        "eth_requestAccounts", "personal_sign", "eth_requestAccounts", "personal_sign",
      ]);
      await signOut();
      console.log("PASS: expired session and sign-out do not prompt the wallet again; no execution endpoints called");

      const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
      await desktop.route("**/*", routeBrowser);
      desktop.on("pageerror", (error) => pageErrors.push(error.message));
      const beforeDesktop = paths.length;
      const background = (locator) => locator.evaluate((element) => getComputedStyle(element).backgroundColor);
      const header = desktop.getByRole("banner");
      assert.equal((await desktop.goto(local)).status(), 200);
      const headerFill = await background(header);
      const primaryFill = await background(desktop.getByRole("button", { name: "Search", exact: true }));
      await header.getByRole("link", { name: "Chat", exact: true }).click();
      const desktopSignIn = signInButton(desktop);
      await desktopSignIn.waitFor();
      await assertChatHeader(desktop);
      await assertInViewport(desktopSignIn);
      assert.equal(await background(header), headerFill);
      assert.equal(await background(desktopSignIn), primaryFill);
      assert.equal(paths.length, beforeDesktop);

      library = "offline";
      await installMockWallet(desktop);
      await desktopSignIn.click();
      await desktop.getByRole("heading", { name: "Couldn’t check Chat access" }).waitFor();
      assert.equal(await desktop.getByRole("main").getByRole("alert").innerText(), "Try again in a moment.");
      assert.equal(await inviteSetup(desktop).count(), 0);
      library = "missing";
      await retryButton(desktop).click();
      const desktopSetup = inviteSetup(desktop);
      await desktopSetup.waitFor();
      await assertInViewport(desktopSetup);
      assert.equal(await chatField(desktop).count(), 0);
      await inviteField(desktop).fill(inviteCode);
      await unlockButton(desktop).click();
      const desktopField = chatField(desktop);
      await desktopField.waitFor();
      await assertInViewport(desktopField);
      await assertInViewport(signOutButton(desktop));
      assert.equal(await desktopField.inputValue(), "");
      assert.deepEqual(paths.slice(beforeDesktop), [...signInAndCheck, libraryRead, unlockCall, libraryRead, activateCall, enableCall]);

      const welcome = desktop.getByRole("region", { name: "Ask Gambit", exact: true });
      const starters = welcome.getByRole("group", { name: "Try asking" });
      const positions = welcome.getByRole("button", { name: "Show my positions", exact: true });
      const sendButton = desktop.getByRole("button", { name: "Send message", exact: true });
      await welcome.waitFor();
      assert.equal(await starters.getByRole("button").count(), 3);
      assert.equal(await positions.count(), 0);
      const screen = await desktop.getByRole("main").innerText();
      assert.doesNotMatch(screen, /staging|read-only|order submission|credentials|your secrets|api keys?|\b0x[\da-f]/i);
      assert.match(screen, /Gambit can preview bets, but it can’t place them\./);
      assert.equal(await sendButton.innerText(), "Send");
      await desktop.setViewportSize({ width: 390, height: 844 });
      await assertChatHeader(desktop);
      await assertInViewport(desktopField);
      await assertInViewport(starters);
      const beforeSuggestions = paths.length;
      for (const [name, question] of [
        [/^Crypto markets/, "Which crypto markets are active on Limitless?"],
        [/^Sports markets/, "Which sports markets are open on Limitless?"],
        [/^Market prices/, "What does a 65¢ price mean in a prediction market?"],
      ]) {
        await starters.getByRole("button", { name }).click();
        assert.equal(await desktopField.inputValue(), question);
        assert.ok(await desktopField.evaluate((element) => element === document.activeElement));
      }
      assert.equal(paths.length, beforeSuggestions);
      assert.equal(starts.length, turnKinds.length);
      console.log("PASS: welcome offers three public questions, all editable drafts with no automatic send");

      for (const secretStatus of ["missing", "ready"]) {
        await signOut(desktop);
        positionSlots = [
          { name: "LIMITLESS_API_KEY", owner: "person", status: "ready" },
          { name: "LIMITLESS_API_SECRET", owner: "person", status: secretStatus },
        ];
        const beforeSignIn = paths.length;
        await desktopSignIn.click();
        await welcome.waitFor();
        assert.equal(await positions.count(), secretStatus === "ready" ? 1 : 0);
        if (secretStatus === "ready") {
          await positions.click();
          assert.equal(await desktopField.inputValue(), "Show my positions");
        }
        assert.deepEqual(paths.slice(beforeSignIn), signInAndCheck);
      }
      assert.deepEqual(pageErrors, []);
      console.log("PASS: desktop Explore and Chat share the header; private positions are suggested only if both slots are configured");
    } finally {
      assert.deepEqual(failures, [], "All browser requests must have matched the protocol mocks");
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
