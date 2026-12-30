# dahdor/elkin

`elkin` is a multi-guild Discord bot, operator CLI, and declarative server-as-code engine built with Bun.

## Layout

- `packages/core` (`@dahdor/discord-core`): server-agnostic REST client, diff/plan/apply engine, snapshot initializer, human-readable permission helpers, channel path resolution (`community/general`, `lounge`, or Snowflake ID), multi-guild profile resolution, and embed helpers.
- `apps/elkin` (`@dahdor/elkin`): CLI and Gateway bot binary (`elkin`).
- `schema/server.schema.json`: JSON Schema (Draft 2020-12) for declarative server configs.
- `examples/community.json`: reference multi-category community server config.
- `assets/elkin/`: SVG marks and 1024x1024 avatars.

## Bot behavior

`elkin run` connects to the Discord Gateway with online presence, syncs admin slash commands (`/say`, `/embed`, `/status`) per guild, and runs per-guild runtime behavior configured via each server's `bot` block (or `~/.config/elkin/config.json` profiles):

- `embedColor`: default accent color (`#RRGGBB` or integer) for `/embed`, `/status`, `elkin embed`, and audit/invite log embeds (overridable via `--color` or the `/embed` `color` option).
- `autoRole`: role name or Snowflake ID assigned on startup sweep and on member join to non-bot, non-pending members. When the resolved `autoRole` is hoisted, members who already hold `autoRole` or any hoisted role are skipped (allowing unhoisted tag/overlay roles); when unhoisted, members must have no roles besides `@everyone`. Set to `null` (or omit in a guild's `bot` block) to disable auto-role for that guild. When a guild has no config entry, `ELKIN_AUTO_ROLE_ID` or `ELKIN_AUTO_ROLE_NAME` (default: `member`) is used.
- `logChannel`: opt-in channel path (e.g. `staff/logs`) or Snowflake ID for message delete and message edit audit logs. Skips bots, DMs, no-op edits, empty deletes, and messages inside `logChannel` itself. When any configured guild enables `logChannel`, `elkin run` requests `GuildMessages` and `MessageContent` — enable the **Message Content** privileged intent in the Discord Developer Portal for that bot application.
- `inviteLogChannel`: opt-in channel path or Snowflake ID for member join/leave logs with invite attribution. Seeds guild invites on startup, tracks live `InviteCreate`/`InviteDelete` events, and attributes joins when a single invite count increments (falls back to `invite unknown` for vanity/ambiguous joins). Requires the **Manage Server** permission in guilds where invite attribution is enabled.

Gateway intents are requested dynamically from the loaded guild configs (`Guilds` + `GuildMembers` always; `GuildMessages` + `MessageContent` only when at least one guild configures `logChannel`; `GuildInvites` only when at least one guild configures `inviteLogChannel`).

Pass `--configs <dir>` (or set `ELKIN_CONFIGS_DIR`) to load per-guild config files for every server the bot manages.

## Watching live events (`elkin watch`)

`elkin watch` streams live Discord guild events as pure NDJSON on `stdout` (all diagnostics and errors go to `stderr`), making it easy to pipe into `jq` or agent/automation workflows:

- **Events (`--events`):** comma-separated subset of `messages,members` (default: `messages`). Emits `message`, `member_join`, and `member_roles_added` (when 1+ roles are added to a member).
- **Channel filters (`--channel`):** repeatable and/or comma-separated (`--channel community/general --channel staff/logs` or `--channel general,logs`), resolved upfront via REST before connecting to the Gateway.
- **Lossless catch-up (`--after <message-id>`):** buffers live Gateway messages while fetching missed messages via REST (`?after=<id>&limit=100`), deduplicates, sorts oldest-to-newest, flushes buffered live messages, and streams seamlessly. Requires `--channel` and `messages` in `--events`.
- **Automation flags:** `--once` exits `0` after the first matching event; combine with `--debounce <seconds>` to keep emitting bursts until `<seconds>` of quiet before exiting `0`, and `--max-wait <seconds>` to enforce a hard ceiling from the first matching event so continuous chatter still exits `0`. `--timeout <seconds>` destroys the client and exits `124` on expiry; `--include-bots` includes bot and self events (ignored by default).
- **Minimal Gateway footprint:** requests only the intents required for `--events` (`Guilds`, plus `GuildMessages` + `MessageContent` for `messages`, and `GuildMembers` for `members`) and does not set bot presence.

## Sync guardrails

- Updates bind by Snowflake ID, so renaming or moving a channel sends `PATCH /channels/{id}` and preserves message history.
- `elkin server apply` never deletes roles, channels, categories, or AutoMod rules. Live resources missing from the declarative config appear as unmanaged warnings in `plan`.
- Roles at or above the bot's highest role are skipped instead of failing with `403`.

## Setup

Install dependencies and compile the local AOT CLI into `~/.local/bin/elkin`:

```bash
bun install
bun run install:local
```

For live edits without rebuilding, run `cd apps/elkin && bun link`.

Authenticate once to verify and store your bot token in `~/.config/elkin/token`:

```bash
elkin auth login
```

Token lookup order:

1. `DISCORD_TOKEN` environment variable (or `.env` in the working directory)
2. `DISCORD_TOKEN_FILE` environment variable
3. `$CREDENTIALS_DIRECTORY/discord_token` (systemd `LoadCredential`)
4. `~/.config/elkin/token`

## Multi-guild workflow

Bootstrap a live Discord server into a declarative JSON file and register a named alias in `~/.config/elkin/config.json`:

```bash
elkin guilds
elkin server init -g <guild-id> --name myserver --out servers/myserver.json --color "#7E162B"
```

Once registered, target guilds by alias (`-g myserver` or positional alias on `server` commands) instead of raw Snowflake IDs. When the bot belongs to a single guild or a default alias is set, `-g` can be omitted.

## Usage

```bash
# Auth & discovery
elkin auth login [--token <tok> | --stdin]
elkin guilds

# Operator commands
elkin status [-g <alias|id>]
elkin say community/general "hello" [--reply-to <message-id>] [--no-ping] [-g <alias|id>]
elkin embed staff/logs "Heads up" "Maintenance tonight" [--color "#7E162B"] [-g <alias|id>]
elkin watch [-g <alias|id>] [--channel <ch>...] [--events <list>] [--after <message-id>] [--once] [--debounce <seconds>] [--max-wait <seconds>] [--include-bots] [--timeout <seconds>]
elkin commands sync [-g <alias|id>]

# Server-as-code (resolves alias, --config, server.json/server.ts upward, or default profile)
elkin server init [-g <id>] [--name <alias>] [--out <file>] [--color <#hex>] [--no-register]
elkin server check [alias] [--config examples/community.json]
elkin server plan [alias] [--config <file>] [--exit-code]
elkin server apply [alias] [--config <file>]
elkin server pull [--out snapshot.json] [-g <alias|id>]

# Gateway bot
elkin run [--guild <alias|id>] [--configs <dir>]

# Development
bun run verify     # format, lint, typecheck, tests, hygiene scan
bun run build:aot  # standalone AOT binary at dist/elkin
```
