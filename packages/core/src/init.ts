import {
  ChannelType,
  OverwriteType,
  type APIOverwrite,
  type Snowflake,
} from "discord-api-types/v10";
import { formatHexColor } from "./brand.ts";
import { bitfieldToPermissionNames } from "./permissions.ts";
import {
  isEphemeralTempVoiceChannel,
  resolveVoiceCreatorTargets,
} from "./temp-voice.ts";
import type {
  CategoryConfig,
  ChannelConfig,
  GuildBotConfig,
  LiveChannel,
  LiveGuildSnapshot,
  ManagedChannelType,
  OverwriteConfig,
  RoleConfig,
  ServerConfig,
} from "./types.ts";

const MANAGED_CHANNEL_TYPES = new Set<ChannelType>([
  ChannelType.GuildText,
  ChannelType.GuildVoice,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildStageVoice,
  ChannelType.GuildForum,
  ChannelType.GuildMedia,
]);

export interface SnapshotToConfigOptions {
  schemaUrl?: string;
  bot?: GuildBotConfig;
  /** Skip member-scoped overwrites to keep configs role-gated and safe for git. Default: true. */
  skipMemberOverwrites?: boolean;
}

function getField<T>(ch: LiveChannel, key: string): T | undefined {
  return (ch as unknown as Record<string, T | undefined>)[key];
}

function convertOverwrites(
  raw: APIOverwrite[] | undefined,
  guildId: Snowflake,
  roleNameById: Map<Snowflake, string>,
  skipMemberOverwrites: boolean,
): OverwriteConfig[] {
  if (!raw || raw.length === 0) return [];
  const out: OverwriteConfig[] = [];

  for (const ow of raw) {
    if (skipMemberOverwrites && ow.type !== OverwriteType.Role) {
      continue;
    }
    const target =
      ow.id === guildId ? "@everyone" : (roleNameById.get(ow.id) ?? ow.id);
    const allow = bitfieldToPermissionNames(ow.allow);
    const deny = bitfieldToPermissionNames(ow.deny);
    const entry: OverwriteConfig = { target, type: ow.type };
    if (allow.length > 0) entry.allow = allow;
    if (deny.length > 0) entry.deny = deny;
    out.push(entry);
  }

  return out;
}

export function snapshotToServerConfig(
  snapshot: LiveGuildSnapshot,
  options: SnapshotToConfigOptions = {},
): ServerConfig {
  const guildId = snapshot.guild.id;
  const skipMemberOverwrites = options.skipMemberOverwrites ?? true;

  const roleNameById = new Map<Snowflake, string>();
  for (const r of snapshot.roles) {
    roleNameById.set(r.id, r.name);
  }

  const roles: RoleConfig[] = [...snapshot.roles]
    .filter((r) => !r.managed && r.id !== guildId)
    .sort((a, b) => b.position - a.position)
    .map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color === 0 ? 0 : formatHexColor(r.color),
      hoist: r.hoist,
      mentionable: r.mentionable,
      permissions: bitfieldToPermissionNames(r.permissions),
    }));

  const categoryNameById = new Map<Snowflake, string>();
  const categories: CategoryConfig[] = [...snapshot.channels]
    .filter((c) => c.type === ChannelType.GuildCategory)
    .sort(
      (a, b) =>
        (getField<number>(a, "position") ?? 0) -
        (getField<number>(b, "position") ?? 0),
    )
    .map((c) => {
      const name = c.name ?? c.id;
      categoryNameById.set(c.id, name);
      return {
        id: c.id,
        name,
        position: getField<number>(c, "position") ?? 0,
        overwrites: convertOverwrites(
          getField<APIOverwrite[]>(c, "permission_overwrites"),
          guildId,
          roleNameById,
          skipMemberOverwrites,
        ),
      };
    });

  const tempVoiceTargetCategoryIds = new Set<Snowflake>();
  const tempVoiceProtectedIds = new Set<Snowflake>();
  if (options.bot?.voiceCreators && options.bot.voiceCreators.length > 0) {
    for (const target of resolveVoiceCreatorTargets(
      snapshot.channels,
      options.bot.voiceCreators,
    )) {
      tempVoiceProtectedIds.add(target.lobbyChannelId);
      if (target.targetCategoryId) {
        tempVoiceTargetCategoryIds.add(target.targetCategoryId);
      }
    }
  }

  const channels: ChannelConfig[] = [...snapshot.channels]
    .filter((c) => {
      if (!MANAGED_CHANNEL_TYPES.has(c.type)) return false;
      if (
        tempVoiceTargetCategoryIds.size > 0 &&
        isEphemeralTempVoiceChannel(
          c,
          tempVoiceTargetCategoryIds,
          tempVoiceProtectedIds,
        )
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const catA = getField<Snowflake | null>(a, "parent_id") ?? "";
      const catB = getField<Snowflake | null>(b, "parent_id") ?? "";
      if (catA !== catB) return catA.localeCompare(catB);
      return (
        (getField<number>(a, "position") ?? 0) -
        (getField<number>(b, "position") ?? 0)
      );
    })
    .map((c) => {
      const type = c.type as ManagedChannelType;
      const parentId = getField<Snowflake | null>(c, "parent_id") ?? null;
      const base: ChannelConfig = {
        id: c.id,
        name: c.name ?? c.id,
        type,
        category: parentId ? (categoryNameById.get(parentId) ?? null) : null,
        position: getField<number>(c, "position") ?? 0,
        nsfw: Boolean(getField<boolean>(c, "nsfw")),
        overwrites: convertOverwrites(
          getField<APIOverwrite[]>(c, "permission_overwrites"),
          guildId,
          roleNameById,
          skipMemberOverwrites,
        ),
      };

      if (
        type === ChannelType.GuildVoice ||
        type === ChannelType.GuildStageVoice
      ) {
        const bitrate = getField<number>(c, "bitrate");
        const userLimit = getField<number>(c, "user_limit");
        if (bitrate !== undefined) base.bitrate = bitrate;
        if (userLimit !== undefined) base.userLimit = userLimit;
      } else {
        base.topic = getField<string | null>(c, "topic") ?? null;
        base.rateLimitPerUser = getField<number>(c, "rate_limit_per_user") ?? 0;
      }

      return base;
    });

  const automod = snapshot.automod.map((r) => ({
    id: r.id,
    name: r.name,
    enabled: r.enabled,
    exemptRoles: r.exempt_roles ?? [],
    exemptChannels: r.exempt_channels ?? [],
  }));

  const g = snapshot.guild;
  const config: ServerConfig = {
    ...(options.schemaUrl ? { $schema: options.schemaUrl } : {}),
    guildId,
    ...(options.bot ? { bot: options.bot } : {}),
    settings: {
      name: g.name,
      description: g.description ?? null,
      verificationLevel: g.verification_level,
      explicitContentFilter: g.explicit_content_filter,
      defaultMessageNotifications: g.default_message_notifications,
      preferredLocale: g.preferred_locale,
      afkChannelId: g.afk_channel_id ?? null,
      afkTimeout: g.afk_timeout,
      systemChannelId: g.system_channel_id ?? null,
      systemChannelFlags: g.system_channel_flags,
      safetyAlertsChannelId: g.safety_alerts_channel_id ?? null,
    },
    roles,
    categories,
    channels,
    automod,
  };

  return config;
}
