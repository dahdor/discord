# dahdor/discord

Bun workspace containing declarative server-as-code, the operator CLI, and the `elkin` Discord bot for the `dahdor` server.

## Workspace Layout

- **`packages/core` (`@dahdor/discord-core`)** — Single source of truth for `SERVER_CONFIG` (Snowflake IDs, roles, channels, permissions, AutoMod), `BRAND` tokens, secret resolution (`DISCORD_TOKEN`, `DISCORD_TOKEN_FILE`, or systemd `CREDENTIALS_DIRECTORY/discord_token`), and the non-destructive diff/sync engine on `@discordjs/rest` + `discord-api-types`.
- **`apps/cli` (`@dahdor/discord-cli`)** — Stateless server-as-code and ops CLI (`status`, `pull`, `plan`, `apply`, `onboarding:clear`, `say`, `embed`).
- **`apps/elkin` (`@dahdor/elkin`)** — Always-on `discord.js` Gateway bot compiled via `bun build --compile` into a standalone Linux x64 binary (`elkin`) for a hardened Debian 13 LXC. Handles live online presence, real-time `miembro` auto-assignment on join, and startup member reconciliation to catch joins missed during outages.
- **`assets/elkin/`** — Optically centered vector marks and `1024x1024` avatars.

## Safety Guardrails

- **In-place edits by Snowflake ID:** Renaming or moving a channel sends `PATCH /channels/{id}`, preserving message history.
- **No automatic deletes:** `apply` never calls `DELETE` on channels or roles. Resources present on Discord but absent from `SERVER_CONFIG` are surfaced as unmanaged warnings in `plan`.
- **Role hierarchy check:** Roles at or above `elkin`'s highest role are skipped rather than triggering `403` errors.

## Usage

Copy `.env.example` to `.env` and populate `DISCORD_TOKEN`.

```bash
bun install
bun run verify            # format, lint, typecheck, unit tests
bun run cli status        # verify bot identity, guild summary, and role position
bun run server:plan       # dry-run diff against live Discord
bun run server:apply      # apply safe creates and in-place updates
bun run elkin             # run Gateway bot locally
bun run build:elkin:linux # compile standalone Linux x64 AOT binary
```
