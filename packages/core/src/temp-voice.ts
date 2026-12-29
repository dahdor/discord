import {
  ChannelType,
  type APIOverwrite,
  type OverwriteType,
  type Snowflake,
} from "discord-api-types/v10";
import { normalizeDiscordName, resolveChannel } from "./channels.ts";
import type { LiveChannel, VoiceCreatorConfig } from "./types.ts";

/**
 * Discord member overwrite type (numeric value 1).
 * Used strictly at runtime for ephemeral creator permissions on temporary VCs;
 * declarative guild configs remain role-gated.
 */
export const MEMBER_OVERWRITE_TYPE = 1 as OverwriteType;

export const DEFAULT_TEMP_VOICE_TEMPLATE = "{user}";
export const DEFAULT_TEMP_VOICE_FALLBACK_NAME = "vc";
export const MAX_DISCORD_CHANNEL_NAME_LENGTH = 100;

const SNOWFLAKE_RE = /^\d{17,20}$/;

export interface ResolvedVoiceCreatorTarget {
  rule: VoiceCreatorConfig;
  lobbyChannel: LiveChannel;
  lobbyChannelId: Snowflake;
  targetCategoryId: Snowflake | null;
}

export interface TempVoiceChannelLike {
  id: Snowflake;
  type: ChannelType;
  parent_id?: Snowflake | null;
  permission_overwrites?: ReadonlyArray<
    Partial<APIOverwrite> & Pick<APIOverwrite, "type">
  > | null;
}

function getParentId(
  channel: LiveChannel | TempVoiceChannelLike,
): Snowflake | null {
  return "parent_id" in channel ? (channel.parent_id ?? null) : null;
}

function hasMemberOverwrite(
  channel: LiveChannel | TempVoiceChannelLike,
): boolean {
  const overwrites =
    "permission_overwrites" in channel &&
    Array.isArray(channel.permission_overwrites)
      ? channel.permission_overwrites
      : [];
  return overwrites.some((ow) => ow.type === MEMBER_OVERWRITE_TYPE);
}

function resolveCategoryId(
  liveChannels: readonly LiveChannel[],
  rawCategory: string,
): { id: Snowflake | null; error?: string } {
  const query = rawCategory.trim();
  if (!query) return { id: null };

  const categories = liveChannels.filter(
    (c) => c.type === ChannelType.GuildCategory,
  );

  if (SNOWFLAKE_RE.test(query)) {
    const byId = categories.find((c) => c.id === query);
    if (!byId) {
      return {
        id: null,
        error: `Voice creator category ID ${query} not found`,
      };
    }
    return { id: byId.id };
  }

  const lower = query.toLowerCase();
  const exactMatches = categories.filter(
    (c) => c.name?.toLowerCase() === lower,
  );
  if (exactMatches.length === 1 && exactMatches[0]) {
    return { id: exactMatches[0].id };
  }

  const normalized = normalizeDiscordName(query);
  const normalizedMatches = categories.filter(
    (c) => c.name && normalizeDiscordName(c.name) === normalized,
  );
  if (normalizedMatches.length === 1 && normalizedMatches[0]) {
    return { id: normalizedMatches[0].id };
  }

  if (exactMatches.length > 1 || normalizedMatches.length > 1) {
    return {
      id: null,
      error: `Ambiguous voice creator category "${rawCategory}" — specify the category Snowflake ID`,
    };
  }

  return {
    id: null,
    error: `Voice creator category "${rawCategory}" not found`,
  };
}

export function resolveVoiceCreatorTargets(
  liveChannels: LiveChannel[],
  voiceCreators: readonly VoiceCreatorConfig[] | undefined,
  onWarn?: (message: string) => void,
): ResolvedVoiceCreatorTarget[] {
  if (!voiceCreators || voiceCreators.length === 0) return [];

  const nonEphemeralVoiceAndCategories = liveChannels.filter(
    (c) =>
      c.type === ChannelType.GuildCategory ||
      (c.type === ChannelType.GuildVoice && !hasMemberOverwrite(c)),
  );
  const resolved: ResolvedVoiceCreatorTarget[] = [];

  for (const rule of voiceCreators) {
    const trimmedLobby = rule.lobbyChannel.trim();
    const candidates = SNOWFLAKE_RE.test(trimmedLobby)
      ? liveChannels
      : nonEphemeralVoiceAndCategories;
    let lobbyChannel: LiveChannel;
    try {
      lobbyChannel = resolveChannel(candidates, rule.lobbyChannel);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      onWarn?.(
        `failed to resolve voiceCreator lobby "${rule.lobbyChannel}": ${msg}`,
      );
      continue;
    }

    if (lobbyChannel.type !== ChannelType.GuildVoice) {
      onWarn?.(
        `voiceCreator lobby "${rule.lobbyChannel}" (${lobbyChannel.id}) is not a voice channel`,
      );
      continue;
    }

    let targetCategoryId: Snowflake | null;
    if (typeof rule.category === "string" && rule.category.trim().length > 0) {
      const catResult = resolveCategoryId(liveChannels, rule.category);
      if (!catResult.id) {
        onWarn?.(
          catResult.error ??
            `failed to resolve voiceCreator category "${rule.category}"`,
        );
        continue;
      }
      targetCategoryId = catResult.id;
    } else {
      targetCategoryId = getParentId(lobbyChannel);
    }

    resolved.push({
      rule,
      lobbyChannel,
      lobbyChannelId: lobbyChannel.id,
      targetCategoryId,
    });
  }

  return resolved;
}

/**
 * Stateless discriminator for runtime-created temporary voice channels.
 * Relies on the elkin RBAC invariant that declared channels never carry
 * member-scoped permission overwrites, ensuring manually created permanent
 * VCs are never misclassified or deleted.
 */
export function isEphemeralTempVoiceChannel(
  channel: LiveChannel | TempVoiceChannelLike,
  targetCategoryIds: ReadonlySet<Snowflake>,
  managedChannelIds: ReadonlySet<Snowflake>,
): boolean {
  if (channel.type !== ChannelType.GuildVoice) return false;

  const parentId = getParentId(channel);
  if (parentId === null || !targetCategoryIds.has(parentId)) return false;

  if (managedChannelIds.has(channel.id)) return false;

  return hasMemberOverwrite(channel);
}

export function formatTempVoiceName(
  template: string | undefined,
  displayName: string,
): string {
  const effectiveTemplate = template?.trim()
    ? template
    : DEFAULT_TEMP_VOICE_TEMPLATE;
  const rendered = effectiveTemplate
    .replaceAll("{user}", displayName.trim())
    .trim();
  if (!rendered) return DEFAULT_TEMP_VOICE_FALLBACK_NAME;
  return (
    rendered.slice(0, MAX_DISCORD_CHANNEL_NAME_LENGTH).trim() ||
    DEFAULT_TEMP_VOICE_FALLBACK_NAME
  );
}
