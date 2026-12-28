import {
  createRestClient,
  requireDiscordToken,
  resolveConfiguredGuildId,
} from "@dahdor/discord-core";
import { Client, Events, GatewayIntentBits, type Guild } from "discord.js";
import {
  handleSlashCommand,
  syncGuildSlashCommands,
  type BotRuntimeState,
} from "./commands.ts";
import { reconcileMembers, shouldAssignMiembro } from "./reconcile.ts";
import { createShutdownController } from "./shutdown.ts";

const MIEMBRO_REASON = "elkin auto-assign miembro";

function resolveAutoRoleId(guild: Guild): string | undefined {
  const explicitId = process.env.DISCORD_MIEMBRO_ROLE_ID?.trim();
  if (explicitId) {
    return guild.roles.cache.has(explicitId) ? explicitId : undefined;
  }

  const targetName = (
    process.env.ELKIN_AUTO_ROLE_NAME?.trim() || "miembro"
  ).toLowerCase();
  const matches = [...guild.roles.cache.values()].filter(
    (r) => r.name.toLowerCase() === targetName,
  );
  if (matches.length === 1 && matches[0]) {
    return matches[0].id;
  }
  if (matches.length > 1) {
    console.warn(
      `guild ${guild.id} has multiple "${targetName}" roles; set DISCORD_MIEMBRO_ROLE_ID`,
    );
  }
  return undefined;
}

export async function runBot(explicitGuildId?: string): Promise<void> {
  const token = requireDiscordToken();
  const configuredGuildId = resolveConfiguredGuildId(
    process.env,
    explicitGuildId,
  );
  const rest = createRestClient(token);
  const state: BotRuntimeState = { startedAt: Date.now() };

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
      `elkin online as ${readyClient.user.tag} (${readyClient.user.id})`,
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
        const miembroRoleId = resolveAutoRoleId(guild);
        if (!miembroRoleId) {
          console.warn(
            `skipping startup miembro sweep in ${guild.name} (${guild.id}): role not found`,
          );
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
          miembroRoleId,
          async (memberId, roleId) => {
            const member = fetched.get(memberId);
            if (!member) return;
            await member.roles.add(roleId, `${MIEMBRO_REASON} (startup sweep)`);
          },
        );

        state.lastSweep = {
          checked: summary.checked,
          assigned: summary.assigned.length,
          failed: summary.failed.length,
          at: Date.now(),
        };

        console.log(
          `startup miembro sweep: checked=${summary.checked} assigned=${summary.assigned.length} failed=${summary.failed.length}`,
        );
        for (const fail of summary.failed) {
          console.error(
            `startup miembro sweep failed for ${fail.id}: ${fail.error}`,
          );
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`startup miembro sweep error: ${message}`);
      }
    }
  });

  client.on(Events.GuildMemberAdd, async (member) => {
    if (configuredGuildId && member.guild.id !== configuredGuildId) return;
    const miembroRoleId = resolveAutoRoleId(member.guild);
    if (!miembroRoleId) return;

    const eligible = shouldAssignMiembro(
      {
        id: member.id,
        username: member.user.username,
        isBot: member.user.bot,
        pending: member.pending,
        guildId: member.guild.id,
        roleIds: [...member.roles.cache.keys()],
      },
      miembroRoleId,
    );
    if (!eligible) return;

    try {
      await member.roles.add(miembroRoleId, `${MIEMBRO_REASON} on join`);
      console.log(`assigned miembro to ${member.user.username} (${member.id})`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`failed to assign miembro to ${member.id}: ${message}`);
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
