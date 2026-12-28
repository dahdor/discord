---
name: elkin
description: "Discord (elkin CLI / dahdor/discord): inspect guild state, post messages or embeds, sync slash commands, edit declarative channels/roles/permissions/AutoMod, or moderate members, assign roles, and read logs."
---

# elkin

Run `elkin --help` for commands, flags, and token lookup order. If `elkin` is not on `PATH` on the current device, run from a `dahdor/discord` checkout via `bun run elkin -- <args>` (or install locally with `bun run install:local`).

Read `AGENTS.md` before editing anything in `dahdor/discord` — it owns public-repo hygiene, Snowflake ID binding, and embed `brand.ts` rules.

## Pick the path

- **Live inspection & bot ops** (guild status, snapshot dumps, slash command sync, posting): run `elkin` directly from any directory.
- **Permanent server structure** (guild settings, roles, categories, channels, permission overwrites, AutoMod):
  1. Edit `server.ts` on a branch in `dahdor/discord`.
  2. Run `elkin server check` and `elkin server plan`, and inspect every planned diff (unmanaged live resources surface as warnings rather than deletes).
  3. Run `elkin server apply`.
  4. Run `bun run verify` until every check passes, then open a PR.
- **Beyond `elkin` CLI** (member role assignment, moderation, reading chat/audit logs, invites, emojis): run a one-off Bun script importing `createRestClient` + `requireDiscordToken` from `@dahdor/discord-core` in a `dahdor/discord` checkout (or `fetch` Discord's v10 REST API with the token from `elkin --help`), or add a subcommand to `apps/elkin`. Hand back any action targeting roles at or above `elkin`'s highest role, or requiring owner permissions, for manual action in Discord.

## Guardrails

- **Confirm before one-way actions:** get explicit user confirmation before posting messages or embeds (`say`/`embed`), deleting channels or roles (especially anything with message history), or moderating members (timeout/kick/ban).
- **Voice:** `elkin` is strictly lowercase with a sober, dry voice.
