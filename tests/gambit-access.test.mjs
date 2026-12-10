import assert from "node:assert/strict";
import test from "node:test";
import { GAMBIT_PACKAGE, STAGING_CHAT_URL, unlockGambit } from "../src/lib/gambit-access.ts";

const origin = "https://gambit-tan.vercel.app";
const bearer = "Bearer mock-staging-session";
const code = "mock-invite-code";
const packagePath = "/api/account/packages";
const activatePath = `${packagePath}/activate`;
const choicePath = `${packagePath}/42/choice`;
const gambit = {
  id: GAMBIT_PACKAGE, package_id: 42, available: true, enabled: false, verified: false, needs_consent: true,
  live: { digest: "sha256:2be56f647fa23004740cc63c2176a5d746d705493de1a1525344b89bb52c4013" },
  envelope: { transactions: [], signatures: [] }, prepares: [],
};
const enabled = { ...gambit, enabled: true, needs_consent: false };
const catalog = (...packages) => Response.json({ packages });

async function unlock(body, upstream, headers = {}) {
  const requests = [];
  const request = new Request(`${origin}/api/chat/unlock`, {
    method: "POST", body: JSON.stringify(body),
    headers: { Origin: origin, Authorization: bearer, "Content-Type": "application/json", ...headers },
  });
  const response = await unlockGambit(request, async (url, options) => {
    const next = new URL(url);
    const forwarded = new Headers(options.headers);
    requests.push({ method: options.method, path: next.pathname, ...(options.body && { body: JSON.parse(options.body) }) });
    assert.equal(next.origin, STAGING_CHAT_URL);
    assert.equal(next.search, "");
    assert.equal(forwarded.get("authorization"), bearer);
    assert.equal(forwarded.get("origin"), origin);
    assert.equal(forwarded.get("cookie"), null);
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    return upstream.shift();
  });
  assert.equal(upstream.length, 0);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return { response, requests };
}

const read = { method: "GET", path: packagePath };
const redeem = { method: "POST", path: activatePath, body: { code } };
const enable = { method: "PUT", path: choicePath, body: { enabled: true, accept: true } };

test("redeems for the wallet session and confirms Gambit is on before unlocking", async () => {
  const { response, requests } = await unlock({ code: ` ${code} ` }, [
    catalog(), Response.json(gambit), Response.json(enabled),
  ], { Cookie: "mock-unrelated-cookie" });
  assert.equal(response.status, 204);
  assert.equal(await response.text(), "");
  assert.deepEqual(requests, [read, redeem, enable]);
});

test("already enabled skips activation; retry after redemption only enables", async () => {
  const active = await unlock({ code }, [catalog(enabled)]);
  assert.equal(active.response.status, 204);
  assert.deepEqual(active.requests, [read]);

  const pending = await unlock({}, [catalog(gambit), Response.json(enabled)]);
  assert.equal(pending.response.status, 204);
  assert.deepEqual(pending.requests, [read, enable]);

  const verified = await unlock({ code }, [catalog(), Response.json({ ...enabled, verified: true })]);
  assert.equal(verified.response.status, 204);
  assert.deepEqual(verified.requests, [read, redeem]);
});

test("invalid, expired, or used invite codes return a generic error without enabling anything", async () => {
  for (const [status, error] of [[404, "code_invalid"], [409, "code_used"], [410, "code_expired"]]) {
    const { response, requests } = await unlock({ code }, [catalog(), Response.json({ error, message: code }, { status })]);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_code" });
    assert.deepEqual(requests, [read, redeem]);
  }
});

test("never enables another package or accepts unreviewed or write-capable Gambit releases", async () => {
  const other = await unlock({ code }, [catalog(), Response.json({ ...gambit, id: "example/other" })]);
  assert.equal(other.response.status, 400);
  assert.deepEqual(other.requests, [read, redeem]);

  for (const refused of [{ ...gambit, live: { digest: "unknown" } }, { ...gambit, prepares: ["evm"] }]) {
    const { response, requests } = await unlock({ code }, [catalog(), Response.json(refused)]);
    assert.equal(response.status, 503);
    assert.deepEqual(requests, [read, redeem]);
  }
});

test("fails closed when enablement wasn't confirmed or the account session expired", async () => {
  const pending = await unlock({ code }, [catalog(gambit), Response.json(gambit)]);
  assert.equal(pending.response.status, 503);
  assert.deepEqual(pending.requests, [read, enable]);

  const expired = await unlock({ code }, [Response.json({ error: "invalid_widget_session" }, { status: 401 })]);
  assert.equal(expired.response.status, 401);
  assert.deepEqual(await expired.response.json(), { error: "session_expired" });

  const missing = await unlock({}, [catalog()]);
  assert.equal(missing.response.status, 409);
  assert.deepEqual(await missing.response.json(), { error: "invite_required" });
});

test("rejects unsigned, cross-origin or caller-directed requests before reaching Aomi", async () => {
  for (const [body, headers, status] of [
    [{ code }, { Authorization: "" }, 401],
    [{ code }, { Origin: "https://other.example" }, 403],
    [{ code, package_id: 15 }, {}, 400],
    [{ code, account: "different-person" }, {}, 400],
    [{ code: " " }, {}, 400],
  ]) {
    const result = await unlock(body, [], headers);
    assert.equal(result.response.status, status);
    assert.deepEqual(result.requests, []);
  }
});
