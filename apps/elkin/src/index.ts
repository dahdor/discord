import { loadEnv, ROLE_IDS, SERVER_CONFIG } from "@dahdor/discord-core";
import { Client, Events, GatewayIntentBits } from "discord.js";
import { reconcileMembers, shouldAssignMiembro } from "./reconcile.ts";

const MIEMBRO_REASON = "elkin auto-assign miembro";

async function main(): Promise<void> {
  if (process.argv.includes("--check")) {
    console.log(
      `elkin check ok (guild=${SERVER_CONFIG.guildId}, miembro=${ROLE_IDS.miembro})`,
    );
    return;
  }

  const env = loadEnv();
  const targetGuildId = env.guildId;

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
    presence: {
      status: "online",
    },
  });

  let shuttingDown = false;
  const shutdown = (reason: string, exitCode: number): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`shutting down elkin (${reason})...`);
    client
      .destroy()
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`client destroy error: ${message}`);
      })
      .finally(() => {
        process.exit(exitCode);
      });
  };

  client.once(Events.ClientReady, async (readyClient) => {
    console.log(
      `elkin online as ${readyClient.user.tag} (${readyClient.user.id})`,
    );

    try {
      const guild = await readyClient.guilds.fetch(targetGuildId);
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
        ROLE_IDS.miembro,
        async (memberId, roleId) => {
          const member = fetched.get(memberId);
          if (!member) return;
          await member.roles.add(roleId, `${MIEMBRO_REASON} (startup sweep)`);
        },
      );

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
  });

  client.on(Events.GuildMemberAdd, async (member) => {
    if (member.guild.id !== targetGuildId) return;
    const eligible = shouldAssignMiembro(
      {
        id: member.id,
        username: member.user.username,
        isBot: member.user.bot,
        pending: member.pending,
        guildId: member.guild.id,
        roleIds: [...member.roles.cache.keys()],
      },
      ROLE_IDS.miembro,
    );
    if (!eligible) return;

    try {
      await member.roles.add(ROLE_IDS.miembro, `${MIEMBRO_REASON} on join`);
      console.log(`assigned miembro to ${member.user.username} (${member.id})`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`failed to assign miembro to ${member.id}: ${message}`);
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
    shutdown(`shard_disconnect:${closeEvent.code}`, 1);
  });

  process.once("SIGINT", () => shutdown("SIGINT", 0));
  process.once("SIGTERM", () => shutdown("SIGTERM", 0));

  await client.login(env.token);
}

await main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Error: ${message}`);
  process.exitCode = 1;
});
