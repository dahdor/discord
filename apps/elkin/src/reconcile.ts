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

export function resolveAutoRoleId(
  guild: AutoRoleLookupGuild,
  env: Record<string, string | undefined> = process.env,
  warn: (message: string) => void = console.warn,
): Snowflake | undefined {
  const explicitId = env.ELKIN_AUTO_ROLE_ID?.trim();
  if (explicitId) {
    if (explicitId === guild.id) return undefined;
    return guild.roles.some((r) => r.id === explicitId)
      ? explicitId
      : undefined;
  }

  const targetName = (
    env.ELKIN_AUTO_ROLE_NAME?.trim() || DEFAULT_AUTO_ROLE_NAME
  ).toLowerCase();
  const matches = guild.roles.filter(
    (r) => r.id !== guild.id && r.name.toLowerCase() === targetName,
  );
  if (matches.length === 1 && matches[0]) {
    return matches[0].id;
  }
  if (matches.length > 1) {
    warn(
      `guild ${guild.id} has multiple "${targetName}" roles; set ELKIN_AUTO_ROLE_ID`,
    );
  }
  return undefined;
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
