# Gambit agent guidance

The active package preamble is [`plugin/skills/gambit.md`](plugin/skills/gambit.md), referenced by [`plugin/aomi.toml`](plugin/aomi.toml). It contains the six Gambit tool names, current-market discovery guidance, and all preview, liquidity, and confirmation rules. The original demo prompt used a different tool set and is not used by this package.

The local frontend adds read-only instructions and the selected market’s public context in [`src/app/chat/aomi-staging.ts`](src/app/chat/aomi-staging.ts). It has no transaction signer or approval routes. An execution-capable Aomi host must require a new confirmation if the preview changes and use `commit_eip712` for wallet signing. Report a placed order only after Limitless confirms it.
