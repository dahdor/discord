# dahdor/discord

`elkin` is a Discord bot, operator CLI, and declarative server sync tool built with Bun.

## Layout

- `packages/core` (`@dahdor/discord-core`): server-agnostic REST client, diff/plan/apply engine, channel path resolution (`general/chat`, `clips`, or Snowflake ID), config resolution, and embed helpers.
- `apps/elkin` (`@dahdor/elkin`): CLI and Gateway bot binary (`elkin`).
- `server.ts`: declarative state for the `dahdor` guild, checked by `tests/server-config.test.ts`.
- `assets/elkin/`: SVG marks and 1024x1024 avatars.

## Bot behavior

`elkin run` connects to the Discord Gateway with online presence, registers admin slash commands (`/say`, `/embed`, `/status`), and assigns the configured auto-role on startup and on member join.

Auto-role assignment only targets non-bot, non-pending members who have no roles besides `@everyone`. Configure the role with `ELKIN_AUTO_ROLE_ID` or `ELKIN_AUTO_ROLE_NAME` (defaults to `member`; set `ELKIN_AUTO_ROLE_NAME=miembro` for the `dahdor` guild).

## Sync guardrails

- Updates bind by Snowflake ID, so renaming or moving a channel sends `PATCH /channels/{id}` and keeps message history.
- `elkin server apply` never deletes roles, channels, categories, or AutoMod rules. Live resources missing from `server.ts` appear as unmanaged warnings in `plan`.
- Roles at or above the bot's highest role are skipped instead of failing with `403`.

## Setup

Install dependencies and compile the local AOT CLI into `~/.local/bin/elkin`:

```bash
bun install
bun run install:local
```

For live edits without rebuilding, run `cd apps/elkin && bun link`.

Provide the bot token through any of these sources, checked in order:

1. `DISCORD_TOKEN` environment variable (or `.env` in the working directory)
2. `DISCORD_TOKEN_FILE` environment variable
3. `$CREDENTIALS_DIRECTORY/discord_token` (systemd `LoadCredential`)
4. `~/.config/elkin/token`

When the bot belongs to one guild, `elkin` resolves the guild ID from the API. Override it with `--guild <id>`, `DISCORD_GUILD_ID`, or `guildId` in `~/.config/elkin/config.json`.

## Usage

```bash
# Operator commands
elkin status
elkin say general/chat "hello"
elkin embed staff/alerts "Heads up" "Maintenance tonight"
elkin commands sync

# Server-as-code (discovers server.ts upward from cwd)
elkin server check
elkin server plan
elkin server apply
elkin server pull --out snapshot.json

# Gateway bot
elkin run

# Development
bun run verify     # format, lint, typecheck, tests, hygiene scan
bun run build:aot  # standalone AOT binary at dist/elkin
```
