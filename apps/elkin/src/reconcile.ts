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
  roles: ReadonlyArray<{ id: Snowflake; name: string; hoist?: boolean }>;
}

export interface ResolvedAutoRole {
  id: Snowflake;
  hoist: boolean;
  hoistedRoleIds: ReadonlySet<Snowflake>;
}

export const DEFAULT_AUTO_ROLE_NAME = "member";

const SNOWFLAKE_RE = /^\d{17,20}$/;

function lookupRoleBySpec(
  guild: AutoRoleLookupGuild,
  spec: string,
  warn: (message: string) => void,
): AutoRoleLookupGuild["roles"][number] | undefined {
  const trimmed = spec.trim();
  if (!trimmed) return undefined;

  if (SNOWFLAKE_RE.test(trimmed)) {
    if (trimmed === guild.id) return undefined;
    return guild.roles.find((r) => r.id === trimmed);
  }

  const targetName = trimmed.toLowerCase();
  const matches = guild.roles.filter(
    (r) => r.id !== guild.id && r.name.toLowerCase() === targetName,
  );
  if (matches.length === 1 && matches[0]) {
    return matches[0];
  }
  if (matches.length > 1) {
    warn(
      `guild ${guild.id} has multiple "${targetName}" roles; specify the role Snowflake ID`,
    );
  }
  return undefined;
}

export function resolveAutoRole(
  guild: AutoRoleLookupGuild,
  env: Record<string, string | undefined> = process.env,
  warn: (message: string) => void = console.warn,
  configuredAutoRole?: string | null,
): ResolvedAutoRole | undefined {
  // Explicit null disables auto-role for this guild (e.g. Community servers with native Onboarding)
  if (configuredAutoRole === null) {
    return undefined;
  }

  let matched: AutoRoleLookupGuild["roles"][number] | undefined;
  if (typeof configuredAutoRole === "string") {
    matched = lookupRoleBySpec(guild, configuredAutoRole, warn);
  } else {
    const explicitId = env.ELKIN_AUTO_ROLE_ID?.trim();
    if (explicitId) {
      matched = lookupRoleBySpec(guild, explicitId, warn);
    } else {
      const targetName =
        env.ELKIN_AUTO_ROLE_NAME?.trim() || DEFAULT_AUTO_ROLE_NAME;
      matched = lookupRoleBySpec(guild, targetName, warn);
    }
  }

  if (!matched) {
    return undefined;
  }

  const hoistedRoleIds = new Set<Snowflake>();
  for (const role of guild.roles) {
    if (role.id !== guild.id && Boolean(role.hoist)) {
      hoistedRoleIds.add(role.id);
    }
  }

  return {
    id: matched.id,
    hoist: Boolean(matched.hoist),
    hoistedRoleIds,
  };
}

export function resolveAutoRoleId(
  guild: AutoRoleLookupGuild,
  env: Record<string, string | undefined> = process.env,
  warn: (message: string) => void = console.warn,
  configuredAutoRole?: string | null,
): Snowflake | undefined {
  return resolveAutoRole(guild, env, warn, configuredAutoRole)?.id;
}

/**
 * Assign the auto-role only to eligible non-bot, non-pending members.
 * When the resolved auto-role is hoisted, skip members who already hold it or
 * any hoisted role (allowing unhoisted tag/overlay roles). Otherwise, require
 * the member to have no roles besides @everyone.
 */
export function shouldAssignAutoRole(
  member: MemberRoleSnapshot,
  policy?: ResolvedAutoRole,
): boolean {
  if (member.isBot || member.pending) return false;

  if (policy?.hoist === true) {
    if (member.roleIds.includes(policy.id)) return false;
    if (
      member.roleIds.some(
        (id) => id !== member.guildId && policy.hoistedRoleIds.has(id),
      )
    ) {
      return false;
    }
    return true;
  }

  return member.roleIds.every((id) => id === member.guildId);
}

export async function reconcileMembers(
  members: readonly MemberRoleSnapshot[],
  autoRole: Snowflake | ResolvedAutoRole,
  assignRole: (memberId: Snowflake, roleId: Snowflake) => Promise<void>,
): Promise<ReconcileSummary> {
  const autoRoleId = typeof autoRole === "string" ? autoRole : autoRole.id;
  const policy = typeof autoRole === "string" ? undefined : autoRole;
  const assigned: Snowflake[] = [];
  const failed: Array<{ id: Snowflake; error: string }> = [];

  for (const member of members) {
    if (!shouldAssignAutoRole(member, policy)) continue;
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
