# Gambit project context

Gambit is a year-round, read-only explorer for Limitless on Base. The public frontend and the Aomi plugin are separate: a user can browse and read rules without wallet sign-in, Aomi, or API keys.

- `src/app/page.tsx`: Explore. Categories and markets come from live Limitless data, not a seasonal list.
- `src/app/markets/[slug]/page.tsx`: Individual and grouped market details, resolution rules, and chat drafts.
- `src/lib/limitless.ts`: Server-side public GETs. `src/lib/limitless-market.ts` normalizes replies and distinguishes unavailable values from zeroes.
- `src/app/chat/`: Staging-only Aomi v2 chat using `@aomi-labs/client@2.0.4`. Use the same linked wallet and enabled Library package. Drafts require **Send**; no signer or order approval routes. `aomi/main` is the default agent, not `ryjen1/gambit`.
- `plugin/`: The Rust SDK 8 package and six `gambit_` tools. Preserve the contracts and read-only manifest. Use [`plugin/skills/gambit.md`](plugin/skills/gambit.md) for the active safety and workflow instructions.

No frontend secrets are needed. Private API credentials belong in the owner’s Aomi Library, never in app code or chat. See [`README.md`](README.md) for local setup and [`plugin/README.md`](plugin/README.md) for pinned build commands, exact fixtures, release constraints, and staging limitations. Don’t publish or deploy without explicit authorization.
