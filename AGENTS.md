# Agent Rules — `dahdor/elkin`

## Public Repository

This repository is **public**. Never commit anything private or identifying — secrets, personal/member data, real server configs, or private infrastructure details (e.g. tokens, individual Discord user IDs, internal hostnames/IPs, or secret-store references). Gate private channels with Discord roles (`OverwriteType.Role`), never individual member IDs.

## Server-as-Code

1. Keep `dahdor/elkin` completely server-agnostic: personal or organization guild configs live outside this repository, while `schema/server.schema.json` and `examples/community.json` serve as the public contract and reference.
2. Bind permanent server resources to their Discord Snowflake `id` so renames and moves issue in-place `PATCH` updates.
3. Run `elkin server plan` before `apply` and inspect every planned diff.
4. Keep `apply` strictly non-destructive (no automatic channel or role deletion); confirm explicitly before deleting any channel with message history.
5. Run `bun run verify` before opening any PR.

## Identity

- Bot name is strictly lowercase **`elkin`** with a sober, dry voice; build embeds via `packages/core/src/brand.ts`.
