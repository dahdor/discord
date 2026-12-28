import {
  createRestClient,
  requireDiscordToken,
  resolveConfiguredGuildId,
  type GuildBotConfig,
} from "@dahdor/discord-core";
import { Client, Events, GatewayIntentBits, type Guild } from "discord.js";
import {
  handleSlashCommand,
  syncGuildSlashCommands,
  type BotRuntimeState,
} from "./commands.ts";
import { loadRuntimeGuildBotConfigs } from "./config-loader.ts";
import {
  reconcileMembers,
  resolveAutoRoleId,
  shouldAssignAutoRole,
} from "./reconcile.ts";
import { createShutdownController } from "./shutdown.ts";

const AUTO_ROLE_REASON = "elkin auto-assign role";

export interface RunBotOptions {
  guild?: string;
  configsDir?: string;
}

function resolveGuildAutoRoleId(
  guild: Guild,
  botConfigs: Map<string, GuildBotConfig>,
): string | undefined {
  const cfg = botConfigs.get(guild.id);
  // In multi-guild mode with explicit per-guild configs, only fall back to env auto-role
  // if this guild has no config entry or left autoRole undefined.
  const configured = cfg ? (cfg.autoRole ?? null) : undefined;
  return resolveAutoRoleId(
    {
      id: guild.id,
      roles: [...guild.roles.cache.values()],
    },
    process.env,
    console.warn,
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
  const botConfigsByGuild = await loadRuntimeGuildBotConfigs(opts.configsDir);

  const rest = createRestClient(token);
  const state: BotRuntimeState = {
    startedAt: Date.now(),
    sweepsByGuild: new Map(),
    botConfigsByGuild,
  };

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
    presence: {
      status: "online",
    },
  });

  const shutdown = createShutdownController({
    destroy: () => client.destroy(),
    exit: (code) => process.exit(code),
  });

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

      try {
        await guild.roles.fetch();
        const cfg = botConfigsByGuild.get(guild.id);
        const autoRoleId = resolveGuildAutoRoleId(guild, botConfigsByGuild);
        if (!autoRoleId) {
          if (cfg?.autoRole !== null && cfg !== undefined) {
            console.warn(
              `skipping startup auto-role sweep in ${guild.name} (${guild.id}): role "${cfg.autoRole}" not found`,
            );
          } else if (cfg === undefined) {
            console.log(
              `auto-role inactive in ${guild.name} (${guild.id}) (no matching role)`,
            );
          }
          continue;
        }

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
          autoRoleId,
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
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(
          `startup auto-role sweep error (${guild.id}): ${message}`,
        );
      }
    }
  });

  client.on(Events.GuildMemberAdd, async (member) => {
    if (configuredGuildId && member.guild.id !== configuredGuildId) return;
    const autoRoleId = resolveGuildAutoRoleId(member.guild, botConfigsByGuild);
    if (!autoRoleId) return;

    const eligible = shouldAssignAutoRole({
      id: member.id,
      username: member.user.username,
      isBot: member.user.bot,
      pending: member.pending,
      guildId: member.guild.id,
      roleIds: [...member.roles.cache.keys()],
    });
    if (!eligible) return;

    try {
      await member.roles.add(autoRoleId, `${AUTO_ROLE_REASON} on join`);
      console.log(
        `assigned auto-role to ${member.user.username} (${member.id}) in ${member.guild.name}`,
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`failed to assign auto-role to ${member.id}: ${message}`);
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
