---
name: elkin
description: "Discord (elkin CLI / dahdor/elkin): inspect guild state, post messages or embeds, sync slash commands, edit declarative channels/roles/permissions/AutoMod, or moderate members, assign roles, and read logs."
---

# elkin

Run `elkin --help` for commands, flags, and token lookup order. If `elkin` is not on `PATH` on the current device, run from a `dahdor/elkin` checkout via `bun run elkin -- <args>` (or install locally with `bun run install:local`).

Read `AGENTS.md` before editing anything in `dahdor/elkin` — it owns public-repo hygiene, Snowflake ID binding, and embed `brand.ts` rules.

## Onboarding & multi-guild aliases

- **Authenticate:** `elkin auth login` (or `--stdin` / `--token`) verifies the bot token and saves it to `~/.config/elkin/token`.
- **Discover servers:** `elkin guilds` lists registered aliases from `~/.config/elkin/config.json` alongside joined Discord guilds.
- **Bootstrap a server:** `elkin server init -g <guild-id> --name <alias> --out <file.json> [--color <#hex>]` exports live state with human-readable permissions, hex colors, a per-guild `bot` block (`embedColor`, `autoRole`, `logChannel`, `inviteLogChannel`), and registers the alias.
- **Opt-in logging:** set `bot.logChannel` (channel path or Snowflake ID) for message edit/delete audit logs and `bot.inviteLogChannel` for member join/leave + invite attribution logs. `elkin run` requests `GuildMessages` + `MessageContent` only when at least one guild sets `logChannel` (requires the **Message Content** privileged intent enabled in the Discord Developer Portal), and requests `GuildInvites` only when at least one guild sets `inviteLogChannel` (requires **Manage Server** to fetch guild invites).
- **Target guilds:** pass `-g <alias|id>` on operator commands (`status`, `say`, `embed`, `commands sync`), pass an alias or `--config <file>` on `server` commands, and pass `--configs <dir>` (or `ELKIN_CONFIGS_DIR`) on `elkin run`.

## Pick the path

- **Live inspection & bot ops** (guild status, snapshot dumps, slash command sync, posting): run `elkin` directly from any directory. Use `--color <#hex>` on `elkin embed` (or the `color` option on `/embed`) to override the guild's default `bot.embedColor`.
- **Permanent server structure** (guild settings, roles, categories, channels, permission overwrites, AutoMod):
  1. Edit the guild's declarative JSON/TS config (keep private configs outside `dahdor/elkin`).
  2. Run `elkin server check <alias>` and `elkin server plan <alias>`, and inspect every planned diff (unmanaged live resources surface as warnings rather than deletes).
  3. Run `elkin server apply <alias>`.
  4. When changing `dahdor/elkin` itself, run `bun run verify` until every check passes, then open a PR.
- **Beyond `elkin` CLI** (member role assignment, moderation, reading chat/audit logs, invites, emojis): run a one-off Bun script importing `createRestClient` + `requireDiscordToken` from `@dahdor/discord-core` in a `dahdor/elkin` checkout (or `fetch` Discord's v10 REST API with the token from `elkin --help`), or add a subcommand to `apps/elkin`. Hand back any action targeting roles at or above `elkin`'s highest role, or requiring owner permissions, for manual action in Discord.

## RBAC conventions

- **Baseline on `@everyone`:** keep baseline member permissions on `@everyone` as the single source of truth; give cosmetic, rank, tag, and bot-separator roles `permissions: []` so they cannot silently bypass baseline restrictions.
- **Additive moderator delta:** scope moderator roles to moderation permissions above `@everyone` only, and reserve `ManageWebhooks` for admin roles.
- **Scoped slash commands:** leave `UseApplicationCommands` off `@everyone` when slash commands belong only in dedicated command channels, and grant `allow: ["UseApplicationCommands"]` on those channels.
- **Read-only channels:** configure read-only info categories and channels with `deny` overwrites only, relying on `@everyone` for `ViewChannel` and `ReadMessageHistory`.
- **Role-gated private channels:** follow Discord's private-channel convention (`@everyone` denies `ViewChannel` and `Connect`; allowed roles grant `ViewChannel` and `Connect`) using role overwrites (`type: 0`), never individual user IDs (`type: 1`).
- **Hoisting `elkin`:** keep `elkin`'s operational permissions on Discord's managed bot role, and hoist it with a dedicated `permissions: []` cosmetic bot role.

## Guardrails

- **Confirm before one-way actions:** get explicit user confirmation before posting messages or embeds (`say`/`embed`), deleting channels or roles (especially anything with message history), or moderating members (timeout/kick/ban).
- **Voice:** `elkin` is strictly lowercase with a sober, dry voice.
