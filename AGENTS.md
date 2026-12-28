# Agent Rules — `dahdor/discord`

## Public Repository

This repository is **public**. Never commit anything private or identifying — secrets, personal/member data, or private infrastructure details (e.g. tokens, individual Discord user IDs, internal hostnames/IPs, or secret-store references). Gate private channels with Discord roles (`OverwriteType.Role`), never individual member IDs.

## Server-as-Code

1. Declare permanent server state in root `server.ts`, bound to each existing resource's Discord Snowflake `id` so renames and moves issue in-place `PATCH` updates. Keep `packages/core` server-agnostic.
2. Run `elkin server plan` (or `bun run server:plan`) before `apply` and inspect every planned diff.
3. Keep `apply` strictly non-destructive (no automatic channel or role deletion); confirm explicitly with Diego before deleting any channel with message history.
4. Run `bun run verify` before opening any PR.

## Identity

- Bot name is strictly lowercase **`elkin`** with a sober, dry voice; build embeds via `packages/core/src/brand.ts`.
