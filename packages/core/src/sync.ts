import { DiscordAPIError, REST } from "@discordjs/rest";
import {
  Routes,
  type APIAutoModerationRule,
  type APIGuild,
  type APIGuildOnboarding,
  type APIPartialGuild,
  type APIRole,
  type APIUser,
  type Snowflake,
} from "discord-api-types/v10";
import type { LiveChannel, LiveGuildSnapshot, PlanResult } from "./types.ts";

const AUDIT_REASON = "elkin server-as-code sync";

export function createRestClient(token: string): REST {
  return new REST({ version: "10" }).setToken(token);
}

export async function fetchBotGuilds(rest: REST): Promise<APIPartialGuild[]> {
  return (await rest.get(Routes.userGuilds())) as APIPartialGuild[];
}

export async function resolveGuildId(
  rest: REST,
  configuredGuildId?: string,
): Promise<Snowflake> {
  if (configuredGuildId) return configuredGuildId;

  const guilds = await fetchBotGuilds(rest);
  if (guilds.length === 1 && guilds[0]) {
    return guilds[0].id;
  }
  if (guilds.length === 0) {
    throw new Error(
      "Bot is not a member of any guild. Invite it to a server or pass --guild <id>.",
    );
  }
  const summary = guilds.map((g) => `${g.name} (${g.id})`).join(", ");
  throw new Error(
    `Bot is in multiple guilds (${summary}). Specify --guild <id> or set DISCORD_GUILD_ID.`,
  );
}

export async function fetchLiveSnapshot(
  rest: REST,
  guildId: Snowflake,
): Promise<LiveGuildSnapshot> {
  const onboardingPromise = (
    rest.get(Routes.guildOnboarding(guildId)) as Promise<APIGuildOnboarding>
  ).catch((err: unknown) => {
    if (
      err instanceof DiscordAPIError &&
      (err.status === 404 || err.status === 403)
    ) {
      return null;
    }
    throw err;
  });

  const [bot, guild, roles, channels, automod, onboarding] = await Promise.all([
    rest.get(Routes.user()) as Promise<APIUser>,
    rest.get(Routes.guild(guildId), {
      query: new URLSearchParams({ with_counts: "true" }),
    }) as Promise<APIGuild>,
    rest.get(Routes.guildRoles(guildId)) as Promise<APIRole[]>,
    rest.get(Routes.guildChannels(guildId)) as Promise<LiveChannel[]>,
    rest.get(Routes.guildAutoModerationRules(guildId)) as Promise<
      APIAutoModerationRule[]
    >,
    onboardingPromise,
  ]);

  return { bot, guild, roles, channels, automod, onboarding };
}

export function formatPlan(plan: PlanResult): string {
  const lines: string[] = [];

  if (plan.actions.length === 0) {
    lines.push("No changes. Live Discord matches SERVER_CONFIG.");
  } else {
    lines.push(`Planned changes (${plan.actions.length}):`);
    for (const action of plan.actions) {
      const symbol = action.op === "create" ? "+" : "~";
      const idNote = action.id ? ` (${action.id})` : "";
      lines.push(`  ${symbol} [${action.kind}] ${action.label}${idNote}`);
      for (const ch of action.changes) {
        lines.push(
          `      ${ch.field}: ${JSON.stringify(ch.from)} -> ${JSON.stringify(ch.to)}`,
        );
      }
    }
  }

  if (plan.skipped.length > 0) {
    lines.push("");
    lines.push(`Skipped (${plan.skipped.length}):`);
    for (const item of plan.skipped) {
      lines.push(`  - [${item.kind}] ${item.label}: ${item.reason}`);
    }
  }

  if (plan.unmanaged.length > 0) {
    lines.push("");
    lines.push(
      `Unmanaged on Discord (kept — no-delete guardrail) (${plan.unmanaged.length}):`,
    );
    for (const item of plan.unmanaged) {
      lines.push(`  ! [${item.kind}] ${item.name} (${item.id})`);
    }
  }

  return lines.join("\n");
}

export async function applyPlan(
  rest: REST,
  guildId: Snowflake,
  plan: PlanResult,
): Promise<Array<{ label: string; id: Snowflake; op: "create" | "update" }>> {
  const applied: Array<{
    label: string;
    id: Snowflake;
    op: "create" | "update";
  }> = [];

  for (const action of plan.actions) {
    if (action.kind === "role") {
      if (action.op === "create") {
        const created = (await rest.post(Routes.guildRoles(guildId), {
          body: action.payload,
          reason: AUDIT_REASON,
        })) as APIRole;
        applied.push({ label: action.label, id: created.id, op: "create" });
      } else if (action.id) {
        await rest.patch(Routes.guildRole(guildId, action.id), {
          body: action.payload,
          reason: AUDIT_REASON,
        });
        applied.push({ label: action.label, id: action.id, op: "update" });
      }
    } else if (action.kind === "category" || action.kind === "channel") {
      if (action.op === "create") {
        const created = (await rest.post(Routes.guildChannels(guildId), {
          body: action.payload,
          reason: AUDIT_REASON,
        })) as LiveChannel;
        applied.push({ label: action.label, id: created.id, op: "create" });
      } else if (action.id) {
        await rest.patch(Routes.channel(action.id), {
          body: action.payload,
          reason: AUDIT_REASON,
        });
        applied.push({ label: action.label, id: action.id, op: "update" });
      }
    } else if (action.kind === "guild") {
      await rest.patch(Routes.guild(guildId), {
        body: action.payload,
        reason: AUDIT_REASON,
      });
      applied.push({ label: action.label, id: guildId, op: "update" });
    } else if (action.kind === "automod" && action.id) {
      await rest.patch(Routes.guildAutoModerationRule(guildId, action.id), {
        body: action.payload,
        reason: AUDIT_REASON,
      });
      applied.push({ label: action.label, id: action.id, op: "update" });
    }
  }

  return applied;
}
