import {
  ChannelType,
  type APIOverwrite,
  type Snowflake,
} from "discord-api-types/v10";
import { parseColor } from "./brand.ts";
import { normalizePermissions, type PermissionSpec } from "./permissions.ts";
import {
  isEphemeralTempVoiceChannel,
  resolveVoiceCreatorTargets,
} from "./temp-voice.ts";
import type {
  FieldChange,
  LiveChannel,
  LiveGuildSnapshot,
  OverwriteConfig,
  PlanAction,
  PlanResult,
  ServerConfig,
  SkippedResource,
  UnmanagedResource,
} from "./types.ts";

function normalizeBitfield(value: PermissionSpec | undefined): string {
  return normalizePermissions(value);
}

function normalizeRoleColor(value: number | string): number {
  return parseColor(value, 0);
}

function normalizeOverwrites(overwrites: APIOverwrite[]): APIOverwrite[] {
  return [...overwrites]
    .map((ow) => ({
      id: ow.id,
      type: ow.type,
      allow: normalizeBitfield(ow.allow),
      deny: normalizeBitfield(ow.deny),
    }))
    .sort((a, b) => a.id.localeCompare(b.id) || a.type - b.type);
}

function resolveTargetId(
  target: string,
  guildId: Snowflake,
  roleIdsByName: Map<string, Snowflake>,
): Snowflake {
  if (target === "@everyone") return guildId;
  const roleId = roleIdsByName.get(target);
  if (roleId) return roleId;
  if (/^\d{17,20}$/.test(target)) return target;
  throw new Error(
    `Unknown overwrite target "${target}" (not a role name in config.roles or Snowflake ID)`,
  );
}

function resolveOverwrites(
  overwrites: OverwriteConfig[] | undefined,
  guildId: Snowflake,
  roleIdsByName: Map<string, Snowflake>,
): APIOverwrite[] {
  if (!overwrites || overwrites.length === 0) return [];
  return normalizeOverwrites(
    overwrites.map((ow) => ({
      id: resolveTargetId(ow.target, guildId, roleIdsByName),
      type: ow.type,
      allow: normalizeBitfield(ow.allow),
      deny: normalizeBitfield(ow.deny),
    })),
  );
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function sortedStrings(values: string[] | undefined): string[] {
  return [...(values ?? [])].sort();
}

function getChannelOverwrites(ch: LiveChannel): APIOverwrite[] {
  return "permission_overwrites" in ch &&
    Array.isArray(ch.permission_overwrites)
    ? ch.permission_overwrites
    : [];
}

function getChannelField<T>(ch: LiveChannel, key: string): T | undefined {
  return (ch as unknown as Record<string, T | undefined>)[key];
}

export function planServerChanges(
  config: ServerConfig,
  live: LiveGuildSnapshot,
): PlanResult {
  const actions: PlanAction[] = [];
  const unmanaged: UnmanagedResource[] = [];
  const skipped: SkippedResource[] = [];

  const botRole = live.roles.find((r) => r.tags?.bot_id === live.bot.id);
  const botPosition = botRole?.position ?? 0;

  const liveRolesById = new Map(live.roles.map((r) => [r.id, r]));
  const roleIdsByName = new Map<string, Snowflake>();
  for (const r of live.roles) {
    roleIdsByName.set(r.name, r.id);
  }
  for (const r of config.roles) {
    if (r.id) roleIdsByName.set(r.name, r.id);
  }

  // 1. Roles
  const managedRoleIds = new Set<Snowflake>([config.guildId]);
  for (const desired of config.roles) {
    if (!desired.id) {
      const payload = {
        name: desired.name,
        color: normalizeRoleColor(desired.color),
        hoist: desired.hoist,
        mentionable: desired.mentionable,
        permissions: normalizeBitfield(desired.permissions),
      };
      actions.push({
        op: "create",
        kind: "role",
        label: `@${desired.name}`,
        changes: [{ field: "role", from: null, to: desired.name }],
        payload,
      });
      continue;
    }

    managedRoleIds.add(desired.id);
    const current = liveRolesById.get(desired.id);
    if (!current) {
      skipped.push({
        kind: "role",
        id: desired.id,
        label: `@${desired.name}`,
        reason:
          "Configured role ID not found in live guild (remove id to create new)",
      });
      continue;
    }

    const changes: FieldChange[] = [];
    const payload: Record<string, unknown> = {};

    if (current.name !== desired.name) {
      changes.push({ field: "name", from: current.name, to: desired.name });
      payload.name = desired.name;
    }
    const desiredColor = normalizeRoleColor(desired.color);
    if (current.color !== desiredColor) {
      changes.push({ field: "color", from: current.color, to: desiredColor });
      payload.color = desiredColor;
    }
    if (current.hoist !== desired.hoist) {
      changes.push({ field: "hoist", from: current.hoist, to: desired.hoist });
      payload.hoist = desired.hoist;
    }
    if (current.mentionable !== desired.mentionable) {
      changes.push({
        field: "mentionable",
        from: current.mentionable,
        to: desired.mentionable,
      });
      payload.mentionable = desired.mentionable;
    }
    const curPerms = normalizeBitfield(current.permissions);
    const desPerms = normalizeBitfield(desired.permissions);
    if (curPerms !== desPerms) {
      changes.push({ field: "permissions", from: curPerms, to: desPerms });
      payload.permissions = desPerms;
    }

    if (changes.length > 0) {
      if (current.position >= botPosition && current.id !== config.guildId) {
        skipped.push({
          kind: "role",
          id: current.id,
          label: `@${desired.name}`,
          reason: `Role position (${current.position}) is at or above bot role (${botPosition})`,
        });
      } else {
        actions.push({
          op: "update",
          kind: "role",
          id: current.id,
          label: `@${desired.name}`,
          changes,
          payload,
        });
      }
    }
  }

  for (const role of live.roles) {
    if (role.managed || role.id === config.guildId) continue;
    if (!managedRoleIds.has(role.id)) {
      unmanaged.push({ kind: "role", id: role.id, name: role.name });
    }
  }

  // 2. Categories
  const liveChannelsById = new Map(live.channels.map((c) => [c.id, c]));
  const categoryIdsByName = new Map<string, Snowflake>();
  for (const c of live.channels) {
    if (c.type === ChannelType.GuildCategory) {
      categoryIdsByName.set(c.name, c.id);
    }
  }
  for (const cat of config.categories) {
    if (cat.id) categoryIdsByName.set(cat.name, cat.id);
  }

  const managedChannelIds = new Set<Snowflake>();
  for (const desired of config.categories) {
    const desiredOverwrites = resolveOverwrites(
      desired.overwrites,
      config.guildId,
      roleIdsByName,
    );
    if (!desired.id) {
      actions.push({
        op: "create",
        kind: "category",
        label: desired.name,
        changes: [{ field: "category", from: null, to: desired.name }],
        payload: {
          name: desired.name,
          type: ChannelType.GuildCategory,
          position: desired.position,
          permission_overwrites: desiredOverwrites,
        },
      });
      continue;
    }

    managedChannelIds.add(desired.id);
    const current = liveChannelsById.get(desired.id);
    if (!current) {
      skipped.push({
        kind: "category",
        id: desired.id,
        label: desired.name,
        reason: "Configured category ID not found in live guild",
      });
      continue;
    }

    const changes: FieldChange[] = [];
    const payload: Record<string, unknown> = {};
    if (current.name !== desired.name) {
      changes.push({ field: "name", from: current.name, to: desired.name });
      payload.name = desired.name;
    }
    const curPosition = getChannelField<number>(current, "position");
    if (curPosition !== desired.position) {
      changes.push({
        field: "position",
        from: curPosition,
        to: desired.position,
      });
      payload.position = desired.position;
    }
    const curOverwrites = normalizeOverwrites(getChannelOverwrites(current));
    if (!sameJson(curOverwrites, desiredOverwrites)) {
      changes.push({
        field: "permission_overwrites",
        from: curOverwrites,
        to: desiredOverwrites,
      });
      payload.permission_overwrites = desiredOverwrites;
    }

    if (changes.length > 0) {
      actions.push({
        op: "update",
        kind: "category",
        id: current.id,
        label: desired.name,
        changes,
        payload,
      });
    }
  }

  // 3. Channels
  for (const desired of config.channels) {
    const desiredOverwrites = resolveOverwrites(
      desired.overwrites,
      config.guildId,
      roleIdsByName,
    );
    let parentId: Snowflake | null = null;
    if (desired.category) {
      const resolvedParent = categoryIdsByName.get(desired.category);
      if (!resolvedParent) {
        throw new Error(
          `Channel "${desired.name}" references unknown or uncreated category "${desired.category}" (apply new categories first and record their id)`,
        );
      }
      parentId = resolvedParent;
    }
    const prefix = desired.type === ChannelType.GuildVoice ? "🔊" : "#";
    const label = desired.category
      ? `${desired.category} / ${prefix}${desired.name}`
      : `${prefix}${desired.name}`;

    if (!desired.id) {
      const payload: Record<string, unknown> = {
        name: desired.name,
        type: desired.type,
        parent_id: parentId,
        position: desired.position,
        nsfw: desired.nsfw ?? false,
        permission_overwrites: desiredOverwrites,
      };
      if (
        desired.type === ChannelType.GuildVoice ||
        desired.type === ChannelType.GuildStageVoice
      ) {
        if (desired.bitrate !== undefined) payload.bitrate = desired.bitrate;
        if (desired.userLimit !== undefined)
          payload.user_limit = desired.userLimit;
      } else {
        if (desired.topic !== undefined) payload.topic = desired.topic;
        if (desired.rateLimitPerUser !== undefined)
          payload.rate_limit_per_user = desired.rateLimitPerUser;
      }
      actions.push({
        op: "create",
        kind: "channel",
        label,
        changes: [{ field: "channel", from: null, to: desired.name }],
        payload,
      });
      continue;
    }

    managedChannelIds.add(desired.id);
    const current = liveChannelsById.get(desired.id);
    if (!current) {
      skipped.push({
        kind: "channel",
        id: desired.id,
        label,
        reason: "Configured channel ID not found in live guild",
      });
      continue;
    }

    const changes: FieldChange[] = [];
    const payload: Record<string, unknown> = {};

    if (current.name !== desired.name) {
      changes.push({ field: "name", from: current.name, to: desired.name });
      payload.name = desired.name;
    }
    const curParentId =
      getChannelField<Snowflake | null>(current, "parent_id") ?? null;
    if (curParentId !== parentId) {
      changes.push({ field: "parent_id", from: curParentId, to: parentId });
      payload.parent_id = parentId;
    }
    const curPosition = getChannelField<number>(current, "position");
    if (curPosition !== desired.position) {
      changes.push({
        field: "position",
        from: curPosition,
        to: desired.position,
      });
      payload.position = desired.position;
    }
    const curNsfw = Boolean(getChannelField<boolean>(current, "nsfw"));
    if (curNsfw !== Boolean(desired.nsfw)) {
      changes.push({
        field: "nsfw",
        from: curNsfw,
        to: Boolean(desired.nsfw),
      });
      payload.nsfw = Boolean(desired.nsfw);
    }

    if (
      desired.type === ChannelType.GuildVoice ||
      desired.type === ChannelType.GuildStageVoice
    ) {
      const curBitrate = getChannelField<number>(current, "bitrate");
      if (desired.bitrate !== undefined && curBitrate !== desired.bitrate) {
        changes.push({
          field: "bitrate",
          from: curBitrate,
          to: desired.bitrate,
        });
        payload.bitrate = desired.bitrate;
      }
      const curUserLimit = getChannelField<number>(current, "user_limit");
      if (
        desired.userLimit !== undefined &&
        curUserLimit !== desired.userLimit
      ) {
        changes.push({
          field: "user_limit",
          from: curUserLimit,
          to: desired.userLimit,
        });
        payload.user_limit = desired.userLimit;
      }
    } else {
      const curTopic = getChannelField<string | null>(current, "topic") ?? null;
      const desTopic = desired.topic ?? null;
      if (curTopic !== desTopic) {
        changes.push({ field: "topic", from: curTopic, to: desTopic });
        payload.topic = desTopic;
      }
      const curSlow =
        getChannelField<number>(current, "rate_limit_per_user") ?? 0;
      const desSlow = desired.rateLimitPerUser ?? 0;
      if (curSlow !== desSlow) {
        changes.push({
          field: "rate_limit_per_user",
          from: curSlow,
          to: desSlow,
        });
        payload.rate_limit_per_user = desSlow;
      }
    }

    const curOverwrites = normalizeOverwrites(getChannelOverwrites(current));
    if (!sameJson(curOverwrites, desiredOverwrites)) {
      changes.push({
        field: "permission_overwrites",
        from: curOverwrites,
        to: desiredOverwrites,
      });
      payload.permission_overwrites = desiredOverwrites;
    }

    if (changes.length > 0) {
      actions.push({
        op: "update",
        kind: "channel",
        id: current.id,
        label,
        changes,
        payload,
      });
    }
  }

  const tempVoiceTargetCategoryIds = new Set<Snowflake>();
  const tempVoiceProtectedIds = new Set<Snowflake>(managedChannelIds);
  if (config.bot?.voiceCreators && config.bot.voiceCreators.length > 0) {
    const resolvedCreators = resolveVoiceCreatorTargets(
      live.channels,
      config.bot.voiceCreators,
    );
    for (const target of resolvedCreators) {
      tempVoiceProtectedIds.add(target.lobbyChannelId);
      if (target.targetCategoryId) {
        tempVoiceTargetCategoryIds.add(target.targetCategoryId);
      }
    }
  }

  for (const ch of live.channels) {
    if (!managedChannelIds.has(ch.id)) {
      if (
        tempVoiceTargetCategoryIds.size > 0 &&
        isEphemeralTempVoiceChannel(
          ch,
          tempVoiceTargetCategoryIds,
          tempVoiceProtectedIds,
        )
      ) {
        continue;
      }
      unmanaged.push({
        kind: ch.type === ChannelType.GuildCategory ? "category" : "channel",
        id: ch.id,
        name: ch.name,
      });
    }
  }

  // 4. Guild settings
  const guildChanges: FieldChange[] = [];
  const guildPayload: Record<string, unknown> = {};
  const g = live.guild;
  const s = config.settings;

  const guildChecks: Array<[string, string, unknown, unknown]> = [
    ["name", "name", g.name, s.name],
    [
      "description",
      "description",
      g.description ?? null,
      s.description ?? null,
    ],
    [
      "verificationLevel",
      "verification_level",
      g.verification_level,
      s.verificationLevel,
    ],
    [
      "explicitContentFilter",
      "explicit_content_filter",
      g.explicit_content_filter,
      s.explicitContentFilter,
    ],
    [
      "defaultMessageNotifications",
      "default_message_notifications",
      g.default_message_notifications,
      s.defaultMessageNotifications,
    ],
    [
      "preferredLocale",
      "preferred_locale",
      g.preferred_locale,
      s.preferredLocale,
    ],
    [
      "afkChannelId",
      "afk_channel_id",
      g.afk_channel_id ?? null,
      s.afkChannelId ?? null,
    ],
    ["afkTimeout", "afk_timeout", g.afk_timeout, s.afkTimeout],
    [
      "systemChannelId",
      "system_channel_id",
      g.system_channel_id ?? null,
      s.systemChannelId ?? null,
    ],
    [
      "systemChannelFlags",
      "system_channel_flags",
      g.system_channel_flags,
      s.systemChannelFlags,
    ],
    [
      "safetyAlertsChannelId",
      "safety_alerts_channel_id",
      g.safety_alerts_channel_id ?? null,
      s.safetyAlertsChannelId ?? null,
    ],
  ];

  for (const [labelField, apiField, cur, des] of guildChecks) {
    if (cur !== des) {
      guildChanges.push({ field: labelField, from: cur, to: des });
      guildPayload[apiField] = des;
    }
  }

  if (guildChanges.length > 0) {
    actions.push({
      op: "update",
      kind: "guild",
      id: config.guildId,
      label: `guild:${s.name}`,
      changes: guildChanges,
      payload: guildPayload,
    });
  }

  // 5. AutoMod rules
  const liveAutoModById = new Map(live.automod.map((r) => [r.id, r]));
  const managedAutoModIds = new Set<Snowflake>();
  for (const desired of config.automod) {
    managedAutoModIds.add(desired.id);
    const current = liveAutoModById.get(desired.id);
    if (!current) {
      skipped.push({
        kind: "automod",
        id: desired.id,
        label: desired.name,
        reason: "Configured AutoMod rule ID not found in live guild",
      });
      continue;
    }
    const changes: FieldChange[] = [];
    const payload: Record<string, unknown> = {};
    if (current.name !== desired.name) {
      changes.push({ field: "name", from: current.name, to: desired.name });
      payload.name = desired.name;
    }
    if (current.enabled !== desired.enabled) {
      changes.push({
        field: "enabled",
        from: current.enabled,
        to: desired.enabled,
      });
      payload.enabled = desired.enabled;
    }
    const curExRoles = sortedStrings(current.exempt_roles);
    const desExRoles = sortedStrings(desired.exemptRoles);
    if (!sameJson(curExRoles, desExRoles)) {
      changes.push({
        field: "exempt_roles",
        from: curExRoles,
        to: desExRoles,
      });
      payload.exempt_roles = desExRoles;
    }
    const curExChans = sortedStrings(current.exempt_channels);
    const desExChans = sortedStrings(desired.exemptChannels);
    if (!sameJson(curExChans, desExChans)) {
      changes.push({
        field: "exempt_channels",
        from: curExChans,
        to: desExChans,
      });
      payload.exempt_channels = desExChans;
    }
    if (changes.length > 0) {
      actions.push({
        op: "update",
        kind: "automod",
        id: current.id,
        label: desired.name,
        changes,
        payload,
      });
    }
  }

  for (const rule of live.automod) {
    if (!managedAutoModIds.has(rule.id)) {
      unmanaged.push({ kind: "automod", id: rule.id, name: rule.name });
    }
  }

  return { actions, unmanaged, skipped };
}
