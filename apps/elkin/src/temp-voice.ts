import {
  formatTempVoiceName,
  isEphemeralTempVoiceChannel,
  MEMBER_OVERWRITE_TYPE,
  resolveVoiceCreatorTargets,
  type GuildBotConfig,
  type LiveChannel,
  type ResolvedVoiceCreatorTarget,
} from "@dahdor/discord-core";
import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
  type APIOverwrite,
  type Snowflake,
} from "discord-api-types/v10";

export const DEFAULT_TEMP_VOICE_GRACE_MS = 2_000;
export const DEFAULT_TEMP_VOICE_COOLDOWN_MS = 3_000;

export const TEMP_VOICE_CREATE_REASON = "elkin: temp voice channel";
export const TEMP_VOICE_MOVE_REASON =
  "elkin: move creator to temp voice channel";
export const TEMP_VOICE_DELETE_EMPTY_REASON = "elkin: empty temp voice channel";
export const TEMP_VOICE_DELETE_ORPHAN_REASON =
  "elkin: orphan temp voice channel";

/**
 * Creator permissions granted on ephemeral temporary VCs.
 * Strictly scoped to channel management and voice moderation — never Administrator or ManageRoles.
 */
export const CREATOR_TEMP_VOICE_PERMS =
  PermissionFlagsBits.ManageChannels |
  PermissionFlagsBits.MoveMembers |
  PermissionFlagsBits.MuteMembers;

const DISCORD_UNKNOWN_CHANNEL_CODE = 10003;

export interface TempVoiceOverwriteLike {
  id: Snowflake;
  type: OverwriteType;
  allow: { readonly bitfield: bigint };
  deny: { readonly bitfield: bigint };
}

export interface TempVoiceRuntimeChannel {
  id: Snowflake;
  name: string;
  type: ChannelType;
  parentId: Snowflake | null;
  permissionOverwrites?: {
    cache: { values(): IterableIterator<TempVoiceOverwriteLike> };
  };
  members?: unknown;
  delete?: (reason?: string) => Promise<unknown>;
}

export interface TempVoiceCreateOverwrite {
  id: Snowflake;
  type: OverwriteType;
  allow?: bigint;
  deny?: bigint;
}

export interface TempVoiceCreateChannelOptions {
  name: string;
  type: ChannelType.GuildVoice;
  parent?: Snowflake;
  userLimit?: number;
  bitrate?: number;
  permissionOverwrites: TempVoiceCreateOverwrite[];
  reason: string;
}

export interface TempVoiceMemberLike {
  id: Snowflake;
  displayName: string;
  user: {
    bot: boolean;
    username: string;
    globalName?: string | null;
  };
  voice: {
    channelId: Snowflake | null;
    setChannel: (channel: Snowflake, reason?: string) => Promise<unknown>;
  };
}

export interface TempVoiceStateLike {
  id: Snowflake;
  guild: TempVoiceGuildLike;
  channelId: Snowflake | null;
  member: TempVoiceMemberLike | null;
}

export interface TempVoiceGuildLike {
  id: Snowflake;
  channels: {
    cache: {
      get: (id: Snowflake) => TempVoiceRuntimeChannel | undefined;
      values: () => IterableIterator<TempVoiceRuntimeChannel>;
    };
    create: (
      options: TempVoiceCreateChannelOptions,
    ) => Promise<TempVoiceRuntimeChannel>;
  };
  voiceStates?: {
    cache: {
      values: () => IterableIterator<{
        id: Snowflake;
        channelId: Snowflake | null;
      }>;
    };
  };
}

export interface TempVoiceManagerOptions {
  botConfigsByGuild: ReadonlyMap<string, GuildBotConfig>;
  managedChannelIdsByGuild?: ReadonlyMap<string, ReadonlySet<string>>;
  graceMs?: number;
  cooldownMs?: number;
  now?: () => number;
  isShuttingDown?: () => boolean;
  warn?: (message: string) => void;
  error?: (message: string) => void;
}

export interface TempVoiceReconcileSummary {
  tracked: number;
  deleted: number;
}

function isUnknownChannelError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  return code === DISCORD_UNKNOWN_CHANNEL_CODE || code === "10003";
}

function extractApiOverwrites(ch: TempVoiceRuntimeChannel): APIOverwrite[] {
  const cache = ch.permissionOverwrites?.cache;
  if (!cache) return [];
  const out: APIOverwrite[] = [];
  for (const ow of cache.values()) {
    out.push({
      id: ow.id,
      type: ow.type,
      allow: ow.allow.bitfield.toString(),
      deny: ow.deny.bitfield.toString(),
    });
  }
  return out;
}

function toLiveChannel(ch: TempVoiceRuntimeChannel): LiveChannel {
  return {
    id: ch.id,
    name: ch.name,
    type: ch.type,
    parent_id: ch.parentId ?? null,
    permission_overwrites: extractApiOverwrites(ch),
  } as unknown as LiveChannel;
}

function guildToLiveChannels(guild: TempVoiceGuildLike): LiveChannel[] {
  const live: LiveChannel[] = [];
  for (const ch of guild.channels.cache.values()) {
    live.push(toLiveChannel(ch));
  }
  return live;
}

function getCachedMemberCount(
  channel: TempVoiceRuntimeChannel | undefined,
): number {
  if (!channel || !channel.members || typeof channel.members !== "object") {
    return 0;
  }
  const maybeSize = (channel.members as { size?: unknown }).size;
  return typeof maybeSize === "number" ? maybeSize : 0;
}

function getLiveVoiceStateCount(
  guild: TempVoiceGuildLike,
  channelId: Snowflake,
  channel?: TempVoiceRuntimeChannel,
): number {
  const voiceStatesCache = guild.voiceStates?.cache;
  if (voiceStatesCache) {
    let count = 0;
    for (const vs of voiceStatesCache.values()) {
      if (vs.channelId === channelId) {
        count += 1;
      }
    }
    return count;
  }
  return getCachedMemberCount(channel);
}

function collectRoleOverwrites(
  channel: TempVoiceRuntimeChannel | undefined,
  into: Map<Snowflake, TempVoiceCreateOverwrite>,
): void {
  const cache = channel?.permissionOverwrites?.cache;
  if (!cache) return;
  for (const ow of cache.values()) {
    if (ow.type !== OverwriteType.Role) continue;
    into.set(ow.id, {
      id: ow.id,
      type: OverwriteType.Role,
      allow: ow.allow.bitfield,
      deny: ow.deny.bitfield,
    });
  }
}

function buildTempVoiceOverwrites(
  guild: TempVoiceGuildLike,
  target: ResolvedVoiceCreatorTarget,
  creatorId: Snowflake,
): TempVoiceCreateOverwrite[] {
  const lobbyChannel = guild.channels.cache.get(target.lobbyChannelId);
  const targetCategory = target.targetCategoryId
    ? guild.channels.cache.get(target.targetCategoryId)
    : undefined;

  const byRoleId = new Map<Snowflake, TempVoiceCreateOverwrite>();
  if (
    target.targetCategoryId !== null &&
    lobbyChannel?.parentId === target.targetCategoryId
  ) {
    // Lobby lives in the target category: inherit category role overwrites, then lobby overrides.
    collectRoleOverwrites(targetCategory, byRoleId);
    collectRoleOverwrites(lobbyChannel, byRoleId);
  } else {
    // Separate target category: carry lobby role overwrites unless overridden by the target category.
    collectRoleOverwrites(lobbyChannel, byRoleId);
    collectRoleOverwrites(targetCategory, byRoleId);
  }

  return [
    ...byRoleId.values(),
    {
      id: creatorId,
      type: MEMBER_OVERWRITE_TYPE,
      allow: CREATOR_TEMP_VOICE_PERMS,
    },
  ];
}

export class TempVoiceManager {
  private readonly botConfigsByGuild: ReadonlyMap<string, GuildBotConfig>;
  private readonly managedChannelIdsByGuild: ReadonlyMap<
    string,
    ReadonlySet<string>
  >;
  private readonly graceMs: number;
  private readonly cooldownMs: number;
  private readonly now: () => number;
  private readonly isShuttingDown: () => boolean;
  private readonly warn: (message: string) => void;
  private readonly error: (message: string) => void;

  private readonly occupancyByGuild = new Map<
    Snowflake,
    Map<Snowflake, Set<Snowflake>>
  >();
  private readonly activeTempChannelsByGuild = new Map<
    Snowflake,
    Set<Snowflake>
  >();
  private readonly inFlightUsers = new Set<string>();
  private readonly inFlightCreatedChannels = new Set<Snowflake>();
  private readonly lastCreatedAtByUser = new Map<string, number>();
  private readonly pendingDeletes = new Map<
    Snowflake,
    ReturnType<typeof setTimeout>
  >();
  private disposed = false;

  constructor(options: TempVoiceManagerOptions) {
    this.botConfigsByGuild = options.botConfigsByGuild;
    this.managedChannelIdsByGuild =
      options.managedChannelIdsByGuild ?? new Map();
    this.graceMs = options.graceMs ?? DEFAULT_TEMP_VOICE_GRACE_MS;
    this.cooldownMs = options.cooldownMs ?? DEFAULT_TEMP_VOICE_COOLDOWN_MS;
    this.now = options.now ?? (() => Date.now());
    this.isShuttingDown = options.isShuttingDown ?? (() => false);
    this.warn = options.warn ?? console.warn;
    this.error = options.error ?? console.error;
  }

  private isStopped(): boolean {
    return this.disposed || this.isShuttingDown();
  }

  private getGuildOccupancy(
    guildId: Snowflake,
  ): Map<Snowflake, Set<Snowflake>> {
    let map = this.occupancyByGuild.get(guildId);
    if (!map) {
      map = new Map<Snowflake, Set<Snowflake>>();
      this.occupancyByGuild.set(guildId, map);
    }
    return map;
  }

  private getGuildActiveTempChannels(guildId: Snowflake): Set<Snowflake> {
    let set = this.activeTempChannelsByGuild.get(guildId);
    if (!set) {
      set = new Set<Snowflake>();
      this.activeTempChannelsByGuild.set(guildId, set);
    }
    return set;
  }

  private getOccupancyCount(guildId: Snowflake, channelId: Snowflake): number {
    return this.occupancyByGuild.get(guildId)?.get(channelId)?.size ?? 0;
  }

  private isUserInChannel(
    guildId: Snowflake,
    channelId: Snowflake,
    userId: Snowflake,
  ): boolean {
    return (
      this.occupancyByGuild.get(guildId)?.get(channelId)?.has(userId) ?? false
    );
  }

  private cancelPendingDelete(channelId: Snowflake): void {
    const timer = this.pendingDeletes.get(channelId);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.pendingDeletes.delete(channelId);
    }
  }

  private resolveGuildContext(guild: TempVoiceGuildLike): {
    targets: ResolvedVoiceCreatorTarget[];
    targetCategoryIds: Set<Snowflake>;
    protectedIds: Set<Snowflake>;
  } {
    const rules = this.botConfigsByGuild.get(guild.id)?.voiceCreators;
    const protectedIds = new Set<Snowflake>(
      this.managedChannelIdsByGuild.get(guild.id) ?? [],
    );
    const targetCategoryIds = new Set<Snowflake>();
    if (!rules || rules.length === 0) {
      return { targets: [], targetCategoryIds, protectedIds };
    }

    const liveChannels = guildToLiveChannels(guild);
    const targets = resolveVoiceCreatorTargets(liveChannels, rules, (msg) =>
      this.warn(`[temp-voice:${guild.id}] ${msg}`),
    );
    for (const target of targets) {
      protectedIds.add(target.lobbyChannelId);
      if (target.targetCategoryId) {
        targetCategoryIds.add(target.targetCategoryId);
      }
    }
    return { targets, targetCategoryIds, protectedIds };
  }

  private async safeDeleteChannel(
    channel: TempVoiceRuntimeChannel,
    reason: string,
  ): Promise<boolean> {
    if (typeof channel.delete !== "function") return false;
    try {
      await channel.delete(reason);
      return true;
    } catch (err: unknown) {
      if (isUnknownChannelError(err)) {
        return true;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.error(`[temp-voice] failed to delete channel ${channel.id}: ${msg}`);
      return false;
    }
  }

  private async deleteTempChannelIfEmpty(
    guild: TempVoiceGuildLike,
    channelId: Snowflake,
    fallbackChannel?: TempVoiceRuntimeChannel,
  ): Promise<boolean> {
    this.pendingDeletes.delete(channelId);
    if (this.isStopped()) return false;

    if (this.getOccupancyCount(guild.id, channelId) > 0) {
      return false;
    }

    const { protectedIds } = this.resolveGuildContext(guild);
    if (protectedIds.has(channelId)) {
      this.getGuildActiveTempChannels(guild.id).delete(channelId);
      return false;
    }

    const channel = guild.channels.cache.get(channelId) ?? fallbackChannel;
    if (!channel) {
      this.getGuildActiveTempChannels(guild.id).delete(channelId);
      this.occupancyByGuild.get(guild.id)?.delete(channelId);
      return false;
    }

    if (getLiveVoiceStateCount(guild, channelId, channel) > 0) {
      return false;
    }

    const deleted = await this.safeDeleteChannel(
      channel,
      TEMP_VOICE_DELETE_EMPTY_REASON,
    );
    if (deleted) {
      this.getGuildActiveTempChannels(guild.id).delete(channelId);
      this.occupancyByGuild.get(guild.id)?.delete(channelId);
    }
    return deleted;
  }

  private async scheduleOrDeleteEmpty(
    guild: TempVoiceGuildLike,
    channelId: Snowflake,
    fallbackChannel?: TempVoiceRuntimeChannel,
  ): Promise<void> {
    if (this.isStopped()) return;

    this.cancelPendingDelete(channelId);

    if (this.graceMs <= 0) {
      await this.deleteTempChannelIfEmpty(guild, channelId, fallbackChannel);
      return;
    }

    const timer = setTimeout(() => {
      void this.deleteTempChannelIfEmpty(guild, channelId, fallbackChannel);
    }, this.graceMs);
    this.pendingDeletes.set(channelId, timer);
  }

  async reconcileGuild(
    guild: TempVoiceGuildLike,
  ): Promise<TempVoiceReconcileSummary> {
    if (this.isStopped()) return { tracked: 0, deleted: 0 };

    const rules = this.botConfigsByGuild.get(guild.id)?.voiceCreators;
    if (!rules || rules.length === 0) return { tracked: 0, deleted: 0 };

    // Rebuild live occupancy from Discord voice state cache
    const guildOccupancy = new Map<Snowflake, Set<Snowflake>>();
    for (const vs of guild.voiceStates?.cache.values() ?? []) {
      if (!vs.channelId || !vs.id) continue;
      let members = guildOccupancy.get(vs.channelId);
      if (!members) {
        members = new Set<Snowflake>();
        guildOccupancy.set(vs.channelId, members);
      }
      members.add(vs.id);
    }
    this.occupancyByGuild.set(guild.id, guildOccupancy);

    const { targetCategoryIds, protectedIds } = this.resolveGuildContext(guild);
    const prevActive = this.activeTempChannelsByGuild.get(guild.id);
    const activeTempChannels = new Set<Snowflake>();
    this.activeTempChannelsByGuild.set(guild.id, activeTempChannels);
    if (prevActive) {
      for (const id of prevActive) {
        if (this.inFlightCreatedChannels.has(id)) {
          activeTempChannels.add(id);
        }
      }
    }

    if (targetCategoryIds.size === 0) {
      return { tracked: activeTempChannels.size, deleted: 0 };
    }

    let tracked = 0;
    let deleted = 0;

    for (const channel of guild.channels.cache.values()) {
      if (this.isStopped()) break;
      if (this.inFlightCreatedChannels.has(channel.id)) {
        activeTempChannels.add(channel.id);
        tracked += 1;
        continue;
      }

      const liveChannel = toLiveChannel(channel);
      if (
        !isEphemeralTempVoiceChannel(
          liveChannel,
          targetCategoryIds,
          protectedIds,
        )
      ) {
        continue;
      }

      const occupantCount = Math.max(
        guildOccupancy.get(channel.id)?.size ?? 0,
        getLiveVoiceStateCount(guild, channel.id, channel),
      );

      if (occupantCount === 0) {
        this.cancelPendingDelete(channel.id);
        const ok = await this.safeDeleteChannel(
          channel,
          TEMP_VOICE_DELETE_EMPTY_REASON,
        );
        if (ok) deleted += 1;
      } else {
        this.cancelPendingDelete(channel.id);
        activeTempChannels.add(channel.id);
        tracked += 1;
      }
    }

    return { tracked, deleted };
  }

  private async handleLobbyJoin(
    guild: TempVoiceGuildLike,
    target: ResolvedVoiceCreatorTarget,
    member: TempVoiceMemberLike,
  ): Promise<void> {
    if (this.isStopped()) return;
    if (member.user.bot) return;

    if (!target.targetCategoryId) {
      this.warn(
        `[temp-voice:${guild.id}] skipping lobby "${target.rule.lobbyChannel}" (${target.lobbyChannelId}): no target category resolved`,
      );
      return;
    }

    const userKey = `${guild.id}:${member.id}`;
    if (this.inFlightUsers.has(userKey)) return;

    const currentTime = this.now();
    const lastCreatedAt = this.lastCreatedAtByUser.get(userKey);
    if (
      lastCreatedAt !== undefined &&
      currentTime - lastCreatedAt < this.cooldownMs
    ) {
      return;
    }

    this.inFlightUsers.add(userKey);
    this.lastCreatedAtByUser.set(userKey, currentTime);

    let created: TempVoiceRuntimeChannel | undefined;
    try {
      const displayName =
        member.displayName ||
        member.user.globalName ||
        member.user.username ||
        "";
      const channelName = formatTempVoiceName(
        target.rule.nameTemplate,
        displayName,
      );
      const permissionOverwrites = buildTempVoiceOverwrites(
        guild,
        target,
        member.id,
      );

      const createOptions: TempVoiceCreateChannelOptions = {
        name: channelName,
        type: ChannelType.GuildVoice,
        parent: target.targetCategoryId,
        userLimit: target.rule.userLimit ?? 0,
        ...(target.rule.bitrate !== undefined
          ? { bitrate: target.rule.bitrate }
          : {}),
        permissionOverwrites,
        reason: TEMP_VOICE_CREATE_REASON,
      };

      created = await guild.channels.create(createOptions);
      this.inFlightCreatedChannels.add(created.id);
      this.getGuildActiveTempChannels(guild.id).add(created.id);

      // If the creator already left the lobby while channel creation was in flight, clean up immediately.
      const stillInLobby =
        this.isUserInChannel(guild.id, target.lobbyChannelId, member.id) &&
        member.voice.channelId === target.lobbyChannelId;
      if (!stillInLobby) {
        if (
          this.getOccupancyCount(guild.id, created.id) === 0 &&
          getLiveVoiceStateCount(guild, created.id, created) === 0
        ) {
          this.cancelPendingDelete(created.id);
          await this.safeDeleteChannel(
            created,
            TEMP_VOICE_DELETE_ORPHAN_REASON,
          );
          this.activeTempChannelsByGuild.get(guild.id)?.delete(created.id);
        }
        return;
      }

      try {
        await member.voice.setChannel(created.id, TEMP_VOICE_MOVE_REASON);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        this.warn(
          `[temp-voice:${guild.id}] failed to move ${member.id} into ${created.id}: ${msg}`,
        );
        if (
          this.getOccupancyCount(guild.id, created.id) === 0 &&
          getLiveVoiceStateCount(guild, created.id, created) === 0
        ) {
          this.cancelPendingDelete(created.id);
          await this.safeDeleteChannel(
            created,
            TEMP_VOICE_DELETE_ORPHAN_REASON,
          );
          this.activeTempChannelsByGuild.get(guild.id)?.delete(created.id);
        }
        return;
      }

      // Check post-move state: if member already disconnected (neither in created nor awaiting gateway update from lobby), clean up immediately.
      const inCreated =
        member.voice.channelId === created.id ||
        this.getOccupancyCount(guild.id, created.id) > 0;
      if (!inCreated) {
        if (member.voice.channelId !== target.lobbyChannelId) {
          if (getLiveVoiceStateCount(guild, created.id, created) === 0) {
            this.cancelPendingDelete(created.id);
            await this.safeDeleteChannel(
              created,
              TEMP_VOICE_DELETE_ORPHAN_REASON,
            );
            this.activeTempChannelsByGuild.get(guild.id)?.delete(created.id);
          }
        } else if (this.graceMs > 0) {
          // Gateway VOICE_STATE_UPDATE(lobby -> created) has not arrived yet; schedule a safety grace check
          // that will be canceled as soon as the move event arrives.
          await this.scheduleOrDeleteEmpty(guild, created.id, created);
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.error(
        `[temp-voice:${guild.id}] failed to create temp voice channel for ${member.id}: ${msg}`,
      );
      if (
        created &&
        this.getOccupancyCount(guild.id, created.id) === 0 &&
        getLiveVoiceStateCount(guild, created.id, created) === 0
      ) {
        this.cancelPendingDelete(created.id);
        await this.safeDeleteChannel(created, TEMP_VOICE_DELETE_ORPHAN_REASON);
        this.activeTempChannelsByGuild.get(guild.id)?.delete(created.id);
      }
    } finally {
      if (created) {
        this.inFlightCreatedChannels.delete(created.id);
      }
      this.inFlightUsers.delete(userKey);
    }
  }

  async handleVoiceStateUpdate(
    oldState: TempVoiceStateLike,
    newState: TempVoiceStateLike,
  ): Promise<void> {
    const guild = newState.guild ?? oldState.guild;
    const userId = newState.id || oldState.id;
    const oldChannelId = oldState.channelId ?? null;
    const newChannelId = newState.channelId ?? null;

    // Ignore mute/deafen/stream updates within the same channel
    if (oldChannelId === newChannelId) return;

    const rules = this.botConfigsByGuild.get(guild.id)?.voiceCreators;
    if (!rules || rules.length === 0) return;

    const guildOccupancy = this.getGuildOccupancy(guild.id);

    if (oldChannelId) {
      const prevMembers = guildOccupancy.get(oldChannelId);
      if (prevMembers) {
        prevMembers.delete(userId);
        if (prevMembers.size === 0) {
          guildOccupancy.delete(oldChannelId);
        }
      }
    }

    if (newChannelId) {
      let nextMembers = guildOccupancy.get(newChannelId);
      if (!nextMembers) {
        nextMembers = new Set<Snowflake>();
        guildOccupancy.set(newChannelId, nextMembers);
      }
      nextMembers.add(userId);
      this.cancelPendingDelete(newChannelId);
    }

    if (this.isStopped()) return;

    const { targets, targetCategoryIds, protectedIds } =
      this.resolveGuildContext(guild);

    // 1. Check if oldChannelId is now an empty temp VC
    if (oldChannelId && !protectedIds.has(oldChannelId)) {
      const activeSet = this.getGuildActiveTempChannels(guild.id);
      let isTempVc = activeSet.has(oldChannelId);
      if (!isTempVc && targetCategoryIds.size > 0) {
        const oldChannel = guild.channels.cache.get(oldChannelId);
        if (
          oldChannel &&
          isEphemeralTempVoiceChannel(
            toLiveChannel(oldChannel),
            targetCategoryIds,
            protectedIds,
          )
        ) {
          activeSet.add(oldChannelId);
          isTempVc = true;
        }
      }

      if (isTempVc && this.getOccupancyCount(guild.id, oldChannelId) === 0) {
        await this.scheduleOrDeleteEmpty(guild, oldChannelId);
      }
    }

    // 2. Check if user joined a configured lobby channel
    if (newChannelId) {
      const matchedTarget = targets.find(
        (t) => t.lobbyChannelId === newChannelId,
      );
      const member = newState.member ?? oldState.member;
      if (matchedTarget && member) {
        await this.handleLobbyJoin(guild, matchedTarget, member);
      }
    }
  }

  handleChannelDelete(guildId: Snowflake, channelId: Snowflake): void {
    this.cancelPendingDelete(channelId);
    this.activeTempChannelsByGuild.get(guildId)?.delete(channelId);
    this.occupancyByGuild.get(guildId)?.delete(channelId);
    this.inFlightCreatedChannels.delete(channelId);
  }

  getActiveTempChannelIds(guildId: Snowflake): ReadonlySet<Snowflake> {
    return this.activeTempChannelsByGuild.get(guildId) ?? new Set();
  }

  getPendingDeleteCount(): number {
    return this.pendingDeletes.size;
  }

  dispose(): void {
    this.disposed = true;
    for (const timer of this.pendingDeletes.values()) {
      clearTimeout(timer);
    }
    this.pendingDeletes.clear();
  }
}
