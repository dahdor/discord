# dahdor/discord

Bun workspace for `elkin`: a unified Discord Gateway bot, global operator CLI, and non-destructive declarative server-as-code engine.

## Layout

- **`packages/core` (`@dahdor/discord-core`)** — Server-agnostic Discord engine: typed diff/plan/apply sync on `@discordjs/rest` + `discord-api-types`, human-friendly channel resolution (`general/chat`, `clips`, or Snowflake), multi-source secret/guild resolution, and `elkin` brand tokens.
- **`apps/elkin` (`@dahdor/elkin`)** — Single `elkin` binary/CLI handling:
  - Always-on Gateway bot (`elkin run`): online presence, real-time + startup `miembro` reconciliation, bounded graceful shutdown, and admin slash commands (`/say`, `/embed`, `/status`).
  - Operator commands (`elkin status`, `elkin say`, `elkin embed`, `elkin commands sync`) usable from any directory.
  - Declarative server-as-code (`elkin server pull|plan|apply|onboarding-clear`).
- **`server.ts`** — Declarative server state for the `dahdor` guild (validated by `tests/server-config.test.ts`).
- **`assets/elkin/`** — Optically centered vector marks and `1024x1024` avatars.

## Safety Guardrails

- **In-place edits by Snowflake ID:** Renaming or moving a channel sends `PATCH /channels/{id}`, preserving message history.
- **No automatic deletes:** `apply` never calls `DELETE` on channels or roles. Resources present on Discord but absent from `server.ts` are surfaced as unmanaged warnings in `plan`.
- **Role hierarchy check:** Roles at or above `elkin`'s highest role are skipped rather than triggering `403` errors.

## Local CLI Setup

Compile and install the native Bun 1.5 AOT CLI (`--aot --no-compile-runtime`, ~15 MiB, ~35 ms startup) into `~/.local/bin/elkin`:

```bash
bun install
bun run install:local
```

(Alternatively, for live edits without rebuilding, run `cd apps/elkin && bun link`.)

Provide the bot token via any of (checked in order):

1. `DISCORD_TOKEN` env var (or `.env` in cwd)
2. `DISCORD_TOKEN_FILE` env var
3. `$CREDENTIALS_DIRECTORY/discord_token` (systemd `LoadCredential`)
4. `~/.config/elkin/token` (for global CLI usage from any directory)

When `elkin` is in a single guild, `guildId` is auto-detected automatically (override with `--guild <id>`, `DISCORD_GUILD_ID`, or `~/.config/elkin/config.json`).

## Usage

```bash
# Everyday operator commands (from any directory)
elkin status
elkin say general/chat "hola"
elkin embed privado/staff "Heads up" "Maintenance tonight"
elkin commands sync

# Declarative server-as-code (auto-discovers server.ts)
elkin server check
elkin server plan
elkin server apply
elkin server pull --out snapshot.json

# Always-on Gateway bot
elkin run

# Development & native AOT build
bun run verify     # format, lint, typecheck, unit tests
bun run build:aot  # compile native Bun 1.5 AOT binary (--aot --trim)
```
