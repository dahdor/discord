import {
  createRestClient,
  requireDiscordToken,
  resolveChannel,
  resolveConfiguredGuildId,
  type GuildBotConfig,
  type LiveChannel,
} from "@dahdor/discord-core";
import {
  Client,
  Events,
  GatewayIntentBits,
  type Guild,
  type GuildBasedChannel,
  type Invite,
} from "discord.js";
import {
  formatMessageDeleteEmbed,
  formatMessageEditEmbed,
  shouldLogDelete,
  shouldLogEdit,
} from "./audit.ts";
import {
  handleSlashCommand,
  syncGuildSlashCommands,
  type BotRuntimeState,
} from "./commands.ts";
import { loadRuntimeGuildConfigs } from "./config-loader.ts";
import {
  formatMemberJoinEmbed,
  formatMemberLeaveEmbed,
  InviteTracker,
  type InviteSnapshot,
} from "./invites.ts";
import {
  reconcileMembers,
  resolveAutoRole,
  shouldAssignAutoRole,
  type AutoRoleLookupGuild,
  type ResolvedAutoRole,
} from "./reconcile.ts";
import { createShutdownController } from "./shutdown.ts";
import { TempVoiceManager } from "./temp-voice.ts";

const AUTO_ROLE_REASON = "elkin auto-assign role";

export interface RunBotOptions {
  guild?: string;
  configsDir?: string;
}

type SendableGuildChannel = GuildBasedChannel & {
  send: (payload: unknown) => Promise<unknown>;
};

function hasNonEmptyString(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function computeGatewayIntents(
  botConfigsByGuild: Map<string, GuildBotConfig>,
): GatewayIntentBits[] {
  const intents: GatewayIntentBits[] = [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
  ];

  let needsAuditLogs = false;
  let needsInviteLogs = false;
  let needsVoiceStates = false;
  for (const cfg of botConfigsByGuild.values()) {
    if (hasNonEmptyString(cfg.logChannel)) {
      needsAuditLogs = true;
    }
    if (hasNonEmptyString(cfg.inviteLogChannel)) {
      needsInviteLogs = true;
    }
    if ((cfg.voiceCreators?.length ?? 0) > 0) {
      needsVoiceStates = true;
    }
  }

  if (needsAuditLogs) {
    intents.push(
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    );
  }
  if (needsInviteLogs) {
    intents.push(GatewayIntentBits.GuildInvites);
  }
  if (needsVoiceStates) {
    intents.push(GatewayIntentBits.GuildVoiceStates);
  }

  return intents;
}

function isSendableChannel(
  channel: GuildBasedChannel | undefined,
): channel is SendableGuildChannel {
  return Boolean(
    channel && "send" in channel && typeof channel.send === "function",
  );
}

export function resolveGuildLogChannel(
  guild: Pick<Guild, "id" | "channels">,
  query: string | null | undefined,
  warn: (message: string) => void = console.warn,
): SendableGuildChannel | null {
  if (!hasNonEmptyString(query)) return null;

  const cached = [...guild.channels.cache.values()];
  const liveChannels = cached.map(
    (ch) =>
      ({
        id: ch.id,
        name: ch.name,
        type: ch.type,
        parent_id: ch.parentId ?? null,
      }) as unknown as LiveChannel,
  );

  try {
    const resolved = resolveChannel(liveChannels, query);
    const channel = guild.channels.cache.get(resolved.id);
    if (!isSendableChannel(channel)) {
      warn(
        `log channel "${query}" (${resolved.id}) is not sendable (${guild.id})`,
      );
      return null;
    }
    return channel;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    warn(`failed to resolve log channel "${query}" (${guild.id}): ${message}`);
    return null;
  }
}

function toInviteSnapshot(invite: Invite): InviteSnapshot {
  return {
    code: invite.code,
    uses: invite.uses ?? 0,
    inviterTag: invite.inviter?.tag,
    inviterId: invite.inviter?.id,
  };
}

export function resolveGuildAutoRole(
  guild: Pick<Guild, "id" | "roles"> | AutoRoleLookupGuild,
  botConfigs: Map<string, GuildBotConfig>,
  env: Record<string, string | undefined> = process.env,
  warn: (message: string) => void = console.warn,
): ResolvedAutoRole | undefined {
  const cfg = botConfigs.get(guild.id);
  // In multi-guild mode with explicit per-guild configs, only fall back to env auto-role
  // if this guild has no config entry.
  const configured = cfg ? (cfg.autoRole ?? null) : undefined;
  const roles: AutoRoleLookupGuild["roles"] =
    "cache" in guild.roles
      ? [...guild.roles.cache.values()].map((r) => ({
          id: r.id,
          name: r.name,
          hoist: r.hoist,
        }))
      : guild.roles;
  return resolveAutoRole(
    {
      id: guild.id,
      roles,
    },
    env,
    warn,
    configured,
  );
}

export async function runBot(
  explicitOrOptions?: string | RunBotOptions,
): Promise<void> {
  const opts: RunBotOptions =
    typeof explicitOrOptions === "string"
      ? { guild: explicitOrOptions }
      : (explicitOrOptions ?? {});

  const token = requireDiscordToken();
  const configuredGuildId = opts.guild
    ? resolveConfiguredGuildId(process.env, opts.guild)
    : process.env.DISCORD_GUILD_ID?.trim() || undefined;
  const { botConfigsByGuild, managedChannelIdsByGuild } =
    await loadRuntimeGuildConfigs(opts.configsDir);

  const rest = createRestClient(token);
  const inviteTracker = new InviteTracker();
  const state: BotRuntimeState = {
    startedAt: Date.now(),
    sweepsByGuild: new Map(),
    botConfigsByGuild,
  };

  const client = new Client({
    intents: computeGatewayIntents(botConfigsByGuild),
    presence: {
      status: "online",
    },
  });

  const tempVoice = new TempVoiceManager({
    botConfigsByGuild,
    managedChannelIdsByGuild,
    isShuttingDown: () => shutdown.isShuttingDown(),
  });

  const shutdown = createShutdownController({
    destroy: async () => {
      tempVoice.dispose();
      await client.destroy();
    },
    exit: (code) => process.exit(code),
  });

  const reconcileGuildTempVoice = async (
    guild: Guild,
    trigger: string,
  ): Promise<void> => {
    if (shutdown.isShuttingDown()) return;
    if (configuredGuildId && guild.id !== configuredGuildId) return;
    const cfg = botConfigsByGuild.get(guild.id);
    if ((cfg?.voiceCreators?.length ?? 0) === 0) return;

    try {
      const summary = await tempVoice.reconcileGuild(guild);
      console.log(
        `reconciled temp voice channels (${trigger}) in ${guild.name} (${guild.id}): active=${summary.tracked} swept=${summary.deleted}`,
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `temp voice reconcile error (${trigger}, ${guild.id}): ${message}`,
      );
    }
  };

  client.once(Events.ClientReady, async (readyClient) => {
    if (shutdown.isShuttingDown()) return;
    console.log(
      `elkin online as ${readyClient.user.tag} (${readyClient.user.id}) — ${botConfigsByGuild.size} guild config(s) loaded`,
    );

    const guilds = configuredGuildId
      ? [await readyClient.guilds.fetch(configuredGuildId)]
      : [...readyClient.guilds.cache.values()];

    for (const guild of guilds) {
      if (shutdown.isShuttingDown()) return;

      const cfg = botConfigsByGuild.get(guild.id);

      try {
        const count = await syncGuildSlashCommands(
          rest,
          readyClient.user.id,
          guild.id,
        );
        console.log(
          `synced ${count} slash commands in ${guild.name} (${guild.id})`,
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`slash command sync error (${guild.id}): ${message}`);
      }

      if (hasNonEmptyString(cfg?.inviteLogChannel)) {
        try {
          const invites = await guild.invites.fetch();
          inviteTracker.seed(
            guild.id,
            [...invites.values()].map(toInviteSnapshot),
          );
          console.log(
            `seeded ${invites.size} invite(s) in ${guild.name} (${guild.id})`,
          );
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          console.warn(
            `failed to seed invites in ${guild.name} (${guild.id}): ${message}`,
          );
        }
      }

      await reconcileGuildTempVoice(guild, "startup");

      try {
        await guild.roles.fetch();
        const autoRole = resolveGuildAutoRole(guild, botConfigsByGuild);
        if (!autoRole) {
          if (hasNonEmptyString(cfg?.autoRole)) {
            console.warn(
              `skipping startup auto-role sweep in ${guild.name} (${guild.id}): role "${cfg.autoRole}" not found`,
            );
          } else if (cfg === undefined) {
            console.log(
              `auto-role inactive in ${guild.name} (${guild.id}) (no matching role)`,
            );
          }
        } else {
          const fetched = await guild.members.fetch();
          const snapshots = [...fetched.values()].map((m) => ({
            id: m.id,
            username: m.user.username,
            isBot: m.user.bot,
            pending: m.pending,
            guildId: guild.id,
            roleIds: [...m.roles.cache.keys()],
          }));

          const summary = await reconcileMembers(
            snapshots,
            autoRole,
            async (memberId, roleId) => {
              const member = fetched.get(memberId);
              if (!member) return;
              await member.roles.add(
                roleId,
                `${AUTO_ROLE_REASON} (startup sweep)`,
              );
            },
          );

          const stats = {
            checked: summary.checked,
            assigned: summary.assigned.length,
            failed: summary.failed.length,
            at: Date.now(),
          };
          state.sweepsByGuild?.set(guild.id, stats);
          state.lastSweep = stats;

          console.log(
            `startup auto-role sweep (${guild.name}): checked=${summary.checked} assigned=${summary.assigned.length} failed=${summary.failed.length}`,
          );
          for (const fail of summary.failed) {
            console.error(
              `startup auto-role sweep failed for ${fail.id}: ${fail.error}`,
            );
          }
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(
          `startup auto-role sweep error (${guild.id}): ${message}`,
        );
      }
    }
  });

  client.on(Events.MessageDelete, async (message) => {
    if (!message.guild) return;
    if (configuredGuildId && message.guild.id !== configuredGuildId) return;

    const cfg = botConfigsByGuild.get(message.guild.id);
    if (!hasNonEmptyString(cfg?.logChannel)) return;

    const logChannel = resolveGuildLogChannel(message.guild, cfg.logChannel);
    if (!logChannel) return;

    const content = message.content ?? "";
    const attachments = [...message.attachments.values()].map((a) => a.url);
    const shouldLog = shouldLogDelete({
      isBot: message.author?.bot ?? false,
      inGuild: true,
      content,
      attachmentCount: attachments.length,
      channelId: message.channelId,
      logChannelId: logChannel.id,
    });
    if (!shouldLog) return;

    try {
      await logChannel.send({
        embeds: [
          formatMessageDeleteEmbed({
            authorTag: message.author?.tag ?? "unknown",
            authorId: message.author?.id ?? "0",
            channelId: message.channelId,
            content,
            attachments,
            messageId: message.id,
            color: cfg.embedColor,
          }),
        ],
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(
        `failed to log message delete (${message.guild.id}): ${msg}`,
      );
    }
  });

  client.on(Events.MessageUpdate, async (oldMessage, newMessage) => {
    if (!newMessage.guild) return;
    if (configuredGuildId && newMessage.guild.id !== configuredGuildId) return;

    const cfg = botConfigsByGuild.get(newMessage.guild.id);
    if (!hasNonEmptyString(cfg?.logChannel)) return;

    if (
      oldMessage.content === null ||
      newMessage.content === null ||
      !newMessage.author
    ) {
      return;
    }

    const logChannel = resolveGuildLogChannel(newMessage.guild, cfg.logChannel);
    if (!logChannel) return;

    const shouldLog = shouldLogEdit({
      isBot: newMessage.author.bot,
      inGuild: true,
      before: oldMessage.content,
      after: newMessage.content,
      channelId: newMessage.channelId,
      logChannelId: logChannel.id,
    });
    if (!shouldLog) return;

    try {
      await logChannel.send({
        embeds: [
          formatMessageEditEmbed({
            authorTag: newMessage.author.tag,
            authorId: newMessage.author.id,
            channelId: newMessage.channelId,
            before: oldMessage.content,
            after: newMessage.content,
            messageId: newMessage.id,
            jumpUrl: newMessage.url,
            color: cfg.embedColor,
          }),
        ],
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(
        `failed to log message edit (${newMessage.guild.id}): ${msg}`,
      );
    }
  });

  client.on(Events.InviteCreate, (invite) => {
    const guildId = invite.guild?.id;
    if (!guildId) return;
    if (configuredGuildId && guildId !== configuredGuildId) return;
    const cfg = botConfigsByGuild.get(guildId);
    if (!hasNonEmptyString(cfg?.inviteLogChannel)) return;
    inviteTracker.upsert(guildId, toInviteSnapshot(invite));
  });

  client.on(Events.InviteDelete, (invite) => {
    const guildId = invite.guild?.id;
    if (!guildId) return;
    if (configuredGuildId && guildId !== configuredGuildId) return;
    const cfg = botConfigsByGuild.get(guildId);
    if (!hasNonEmptyString(cfg?.inviteLogChannel)) return;
    inviteTracker.remove(guildId, invite.code);
  });

  client.on(Events.GuildMemberAdd, async (member) => {
    if (configuredGuildId && member.guild.id !== configuredGuildId) return;

    const autoRole = resolveGuildAutoRole(member.guild, botConfigsByGuild);
    if (autoRole) {
      const eligible = shouldAssignAutoRole(
        {
          id: member.id,
          username: member.user.username,
          isBot: member.user.bot,
          pending: member.pending,
          guildId: member.guild.id,
          roleIds: [...member.roles.cache.keys()],
        },
        autoRole,
      );

      if (eligible) {
        try {
          await member.roles.add(autoRole.id, `${AUTO_ROLE_REASON} on join`);
          console.log(
            `assigned auto-role to ${member.user.username} (${member.id}) in ${member.guild.name}`,
          );
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          console.error(
            `failed to assign auto-role to ${member.id} (${member.guild.id}): ${message}`,
          );
        }
      }
    }

    const cfg = botConfigsByGuild.get(member.guild.id);
    if (!hasNonEmptyString(cfg?.inviteLogChannel)) return;

    const inviteLogChannel = resolveGuildLogChannel(
      member.guild,
      cfg.inviteLogChannel,
    );
    if (!inviteLogChannel) return;

    let matchedInvite: InviteSnapshot | null = null;
    try {
      const latest = await member.guild.invites.fetch();
      matchedInvite = inviteTracker.reconcileJoin(
        member.guild.id,
        [...latest.values()].map(toInviteSnapshot),
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `failed to fetch invites on join (${member.guild.id}): ${message}`,
      );
    }

    try {
      await inviteLogChannel.send({
        embeds: [
          formatMemberJoinEmbed({
            memberTag: member.user.tag,
            memberId: member.id,
            invite: matchedInvite,
            color: cfg.embedColor,
          }),
        ],
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `failed to log member join (${member.guild.id}): ${message}`,
      );
    }
  });

  client.on(Events.GuildMemberRemove, async (member) => {
    if (configuredGuildId && member.guild.id !== configuredGuildId) return;

    const cfg = botConfigsByGuild.get(member.guild.id);
    if (!hasNonEmptyString(cfg?.inviteLogChannel)) return;

    const inviteLogChannel = resolveGuildLogChannel(
      member.guild,
      cfg.inviteLogChannel,
    );
    if (!inviteLogChannel) return;

    try {
      await inviteLogChannel.send({
        embeds: [
          formatMemberLeaveEmbed({
            memberTag: member.user.tag,
            memberId: member.id,
            color: cfg.embedColor,
          }),
        ],
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `failed to log member leave (${member.guild.id}): ${message}`,
      );
    }
  });

  client.on(Events.ChannelDelete, (channel) => {
    if (!("guildId" in channel) || !channel.guildId) return;
    if (configuredGuildId && channel.guildId !== configuredGuildId) return;
    tempVoice.handleChannelDelete(channel.guildId, channel.id);
  });

  client.on(Events.GuildAvailable, async (guild) => {
    await reconcileGuildTempVoice(guild, "guild_available");
  });

  client.on(Events.ShardResume, async (shardId) => {
    if (shutdown.isShuttingDown()) return;
    for (const guild of client.guilds.cache.values()) {
      if (shutdown.isShuttingDown()) return;
      await reconcileGuildTempVoice(guild, `shard_resume:${shardId}`);
    }
  });

  client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
    const guildId = newState.guild?.id ?? oldState.guild?.id;
    if (!guildId) return;
    if (configuredGuildId && guildId !== configuredGuildId) return;

    try {
      await tempVoice.handleVoiceStateUpdate(oldState, newState);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`voiceStateUpdate error (${guildId}): ${message}`);
    }
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (configuredGuildId && interaction.guildId !== configuredGuildId) return;
    try {
      await handleSlashCommand(interaction, state);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `slash command /${interaction.commandName} error: ${message}`,
      );
    }
  });

  client.on(Events.Error, (err) => {
    console.error(`discord client error: ${err.message}`);
  });

  client.on(Events.ShardError, (err, shardId) => {
    console.error(`discord shard ${shardId} error: ${err.message}`);
  });

  client.on(Events.ShardDisconnect, (closeEvent, shardId) => {
    console.error(
      `discord shard ${shardId} disconnected (code=${closeEvent.code}, reason=${closeEvent.reason || "none"})`,
    );
    shutdown.trigger(`shard_disconnect:${closeEvent.code}`, 1);
  });

  process.once("SIGINT", () => shutdown.trigger("SIGINT", 0));
  process.once("SIGTERM", () => shutdown.trigger("SIGTERM", 0));

  await client.login(token);
  if (shutdown.isShuttingDown()) {
    await client.destroy().catch(() => {});
  }
}
