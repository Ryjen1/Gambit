import type { AomiPackage, AomiPackageCatalog } from "@aomi-labs/client";

export const STAGING_CHAT_URL = "https://staging.aomi.chat";
export const GAMBIT_PACKAGE = "ryjen1/gambit";
export const LEGACY_LIMITLESS_RELEASE = "8a8622d0e7aa3570136ba005bb5be30d6957645215e18c0baf8de50d1ad0ef0e";
export const INVITE_CODE_MAX_LENGTH = 256;

const packagesPath = "/api/account/packages";
const activatePath = `${packagesPath}/activate`;
// Only accept new enablement for releases reviewed as read-only.
const reviewedReleases = new Set([
  LEGACY_LIMITLESS_RELEASE,
  "2be56f647fa23004740cc63c2176a5d746d705493de1a1525344b89bb52c4013",
]);

export function isGambitEnabled(pkg: AomiPackage) {
  return pkg.enabled === true && pkg.available !== false && !pkg.needs_consent &&
    pkg.running?.why !== "needs_consent" && pkg.running?.why !== "no_match";
}

function canEnable(pkg: AomiPackage) {
  return pkg.available !== false && pkg.readable !== false &&
    reviewedReleases.has(pkg.live?.digest?.replace(/^sha256:/, "") ?? "") &&
    ![pkg.prepares, pkg.envelope?.transactions, pkg.envelope?.signatures,
      pkg.capabilities?.transactions, pkg.capabilities?.signatures].some((items) => items?.length);
}

const failureStatuses = {
  invalid_code: 400,
  invite_required: 409,
  session_expired: 401,
  unavailable: 503,
} as const;

export class GambitUnlockError extends Error {
  readonly code: keyof typeof failureStatuses;

  constructor(code: keyof typeof failureStatuses) {
    super(code);
    this.code = code;
  }
}

const noStore = { "Cache-Control": "no-store" };
const failure = (error: keyof typeof failureStatuses, status: number = failureStatuses[error]) =>
  Response.json({ error }, { status, headers: noStore });
const unlocked = () => new Response(null, { status: 204, headers: noStore });

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin)) return null;
  const url = new URL(origin);
  const host = request.headers.get("host") ?? new URL(request.url).host;
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return origin === url.origin && url.host === host && (url.protocol === "https:" || local) ? origin : null;
}

export async function unlockGambit(request: Request, fetchAomi: typeof fetch = fetch) {
  const origin = sameOrigin(request);
  if (!origin) return failure("unavailable", 403);
  const authorization = request.headers.get("authorization");
  if (!authorization || !/^Bearer [\w.~-]{1,2048}$/i.test(authorization)) return failure("session_expired");
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return failure("unavailable", 415);

  let code: string | undefined;
  try {
    if (Number(request.headers.get("content-length")) > 2048) return failure("invalid_code");
    const text = await request.text();
    if (text.length > 2048) return failure("invalid_code");
    const body: unknown = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "code")) {
      return failure("unavailable", 400);
    }
    if ("code" in body) {
      if (typeof body.code !== "string") return failure("invalid_code");
      code = body.code.trim();
      if (!code || code.length > INVITE_CODE_MAX_LENGTH) return failure("invalid_code");
    }
  } catch {
    return failure("unavailable", 400);
  }

  // Aomi binds this bearer to the originating site. Forward only that origin
  // and the caller's bearer, on the fixed account routes below.
  const headers = { Authorization: authorization, Origin: origin, "Content-Type": "application/json" };
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]);
  async function account<T>(path: string, method: "GET" | "POST" | "PUT", body?: object): Promise<T> {
    const response = await fetchAomi(`${STAGING_CHAT_URL}${path}`, {
      method, headers,
      ...(body && { body: JSON.stringify(body) }),
      credentials: "omit", redirect: "error", cache: "no-store", signal,
    });
    if (response.ok) return response.json();
    if (response.status === 401) throw new GambitUnlockError("session_expired");
    if (path === activatePath) {
      const problem = await response.json().catch(() => null);
      const reason = problem?.error ?? problem?.code;
      if ([400, 404, 409, 410, 422].includes(response.status) ||
        ["code_invalid", "code_used", "code_expired", "code_revoked"].includes(reason)) {
        throw new GambitUnlockError("invalid_code");
      }
    }
    throw new GambitUnlockError("unavailable");
  }

  try {
    const { packages } = await account<AomiPackageCatalog>(packagesPath, "GET");
    let gambit = packages.find((pkg) => pkg.id === GAMBIT_PACKAGE);
    if (!gambit) {
      if (!code) return failure("invite_required");
      // Aomi's redemption endpoint is generic; only the returned Gambit row
      // can unlock Chat or be passed to the enablement endpoint.
      gambit = await account<AomiPackage>(activatePath, "POST", { code });
      if (gambit?.id !== GAMBIT_PACKAGE) return failure("invalid_code");
    }
    if (isGambitEnabled(gambit)) return unlocked();

    const { package_id: id } = gambit;
    if (!Number.isSafeInteger(id) || id < 1 || !canEnable(gambit)) return failure("unavailable");
    // Unlock is the person's explicit opt-in for this reviewed package.
    const accept = gambit.needs_consent || gambit.running?.why === "needs_consent" || (!gambit.verified && !gambit.consent);
    const enabled = await account<AomiPackage>(`${packagesPath}/${id}/choice`, "PUT", { enabled: true, ...(accept && { accept: true }) });
    return enabled?.id === GAMBIT_PACKAGE && enabled.package_id === id && isGambitEnabled(enabled)
      ? unlocked() : failure("unavailable");
  } catch (error) {
    return failure(error instanceof GambitUnlockError ? error.code : "unavailable");
  }
}
