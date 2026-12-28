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

/**
 * Only auto-assign `miembro` to non-bot, non-pending humans who have no roles yet (excluding @everyone).
 * Avoids backfilling staff/owner accounts that intentionally omit `miembro`.
 */
export function shouldAssignMiembro(
  member: MemberRoleSnapshot,
  miembroRoleId: Snowflake,
): boolean {
  if (member.isBot || member.pending) return false;
  if (member.roleIds.includes(miembroRoleId)) return false;
  const nonEveryoneRoles = member.roleIds.filter((id) => id !== member.guildId);
  return nonEveryoneRoles.length === 0;
}

export async function reconcileMembers(
  members: readonly MemberRoleSnapshot[],
  miembroRoleId: Snowflake,
  assignRole: (memberId: Snowflake, roleId: Snowflake) => Promise<void>,
): Promise<ReconcileSummary> {
  const assigned: Snowflake[] = [];
  const failed: Array<{ id: Snowflake; error: string }> = [];

  for (const member of members) {
    if (!shouldAssignMiembro(member, miembroRoleId)) continue;
    try {
      await assignRole(member.id, miembroRoleId);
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
