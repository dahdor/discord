import type { Snowflake } from "discord-api-types/v10";

export interface MemberRoleSnapshot {
  id: Snowflake;
  username: string;
  isBot: boolean;
  pending?: boolean;
  guildId: Snowflake;
  roleIds: readonly Snowflake[];
}

export interface ReconcileSummary {
  checked: number;
  assigned: Snowflake[];
  failed: Array<{ id: Snowflake; error: string }>;
}

export interface AutoRoleLookupGuild {
  id: Snowflake;
  roles: ReadonlyArray<{ id: Snowflake; name: string }>;
}

export const DEFAULT_AUTO_ROLE_NAME = "member";

const SNOWFLAKE_RE = /^\d{17,20}$/;

function lookupRoleBySpec(
  guild: AutoRoleLookupGuild,
  spec: string,
  warn: (message: string) => void,
): Snowflake | undefined {
  const trimmed = spec.trim();
  if (!trimmed) return undefined;

  if (SNOWFLAKE_RE.test(trimmed)) {
    if (trimmed === guild.id) return undefined;
    return guild.roles.some((r) => r.id === trimmed) ? trimmed : undefined;
  }

  const targetName = trimmed.toLowerCase();
  const matches = guild.roles.filter(
    (r) => r.id !== guild.id && r.name.toLowerCase() === targetName,
  );
  if (matches.length === 1 && matches[0]) {
    return matches[0].id;
  }
  if (matches.length > 1) {
    warn(
      `guild ${guild.id} has multiple "${targetName}" roles; specify the role Snowflake ID`,
    );
  }
  return undefined;
}

export function resolveAutoRoleId(
  guild: AutoRoleLookupGuild,
  env: Record<string, string | undefined> = process.env,
  warn: (message: string) => void = console.warn,
  configuredAutoRole?: string | null,
): Snowflake | undefined {
  // Explicit null disables auto-role for this guild (e.g. Community servers with native Onboarding)
  if (configuredAutoRole === null) {
    return undefined;
  }

  if (typeof configuredAutoRole === "string") {
    return lookupRoleBySpec(guild, configuredAutoRole, warn);
  }

  const explicitId = env.ELKIN_AUTO_ROLE_ID?.trim();
  if (explicitId) {
    return lookupRoleBySpec(guild, explicitId, warn);
  }

  const targetName = env.ELKIN_AUTO_ROLE_NAME?.trim() || DEFAULT_AUTO_ROLE_NAME;
  return lookupRoleBySpec(guild, targetName, warn);
}

/**
 * Assign the auto-role only to non-bot, non-pending members who have no roles
 * (other than the implicit @everyone role).
 */
export function shouldAssignAutoRole(member: MemberRoleSnapshot): boolean {
  if (member.isBot || member.pending) return false;
  return member.roleIds.every((id) => id === member.guildId);
}

export async function reconcileMembers(
  members: readonly MemberRoleSnapshot[],
  autoRoleId: Snowflake,
  assignRole: (memberId: Snowflake, roleId: Snowflake) => Promise<void>,
): Promise<ReconcileSummary> {
  const assigned: Snowflake[] = [];
  const failed: Array<{ id: Snowflake; error: string }> = [];

  for (const member of members) {
    if (!shouldAssignAutoRole(member)) continue;
    try {
      await assignRole(member.id, autoRoleId);
      assigned.push(member.id);
    } catch (err: unknown) {
      failed.push({
        id: member.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    checked: members.length,
    assigned,
    failed,
  };
}
