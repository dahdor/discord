#!/usr/bin/env bun
import {
  applyPlan,
  createRestClient,
  elkinEmbed,
  fetchLiveSnapshot,
  formatChannelPath,
  formatPlan,
  planServerChanges,
  requireDiscordToken,
  resolveChannel,
  resolveConfiguredGuildId,
  resolveGuildId,
} from "@dahdor/discord-core";
import {
  ChannelType,
  Routes,
  type APIGuildOnboarding,
  type APIMessage,
  type APIUser,
} from "discord-api-types/v10";
import { runBot } from "./bot.ts";
import { syncGuildSlashCommands } from "./commands.ts";
import { loadServerConfig } from "./config-loader.ts";

interface ParsedArgs {
  positional: string[];
  flags: Map<string, string | true>;
}

const VALUE_FLAGS = new Set(["--guild", "--config", "--out"]);

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;
    if (VALUE_FLAGS.has(arg)) {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(`Flag ${arg} requires a value`);
      }
      flags.set(arg, next);
      i += 1;
      continue;
    }
    if (arg.startsWith("--") || arg === "-h") {
      flags.set(arg, true);
      continue;
    }
    positional.push(arg);
  }

  return { positional, flags };
}

function getStringFlag(
  flags: Map<string, string | true>,
  name: string,
): string | undefined {
  const val = flags.get(name);
  return typeof val === "string" ? val : undefined;
}

function printHelp(): void {
  console.log(
    [
      "elkin — Discord bot & operator CLI",
      "",
      "Bot:",
      "  elkin run [--check] [--guild <id>]        Start the always-on Gateway bot (auto-role + slash commands)",
      "",
      "Operator (run from anywhere):",
      "  elkin status [--guild <id>]               Show bot identity, guild summary, channels, and roles",
      "  elkin say <channel> <message...>          Send a plain message as elkin (e.g. general/chat or clips)",
      "  elkin embed <channel> <title> <body...>   Send a Lacquer Crimson embed as elkin",
      "  elkin commands sync [--guild <id>]        Register or refresh /say, /embed, and /status slash commands",
      "",
      "Server-as-Code:",
      "  elkin server check [--config <file>]                Load and validate declarative server config offline",
      "  elkin server plan [--config <file>] [--exit-code]   Diff declarative config against live Discord",
      "  elkin server apply [--config <file>]                Apply safe creates and in-place updates (never deletes)",
      "  elkin server pull [--out <file>] [--guild <id>]     Dump live guild snapshot JSON",
      "  elkin server onboarding-clear [--guild <id>]        Clear stale refs from disabled onboarding",
      "",
      "Auth lookup order:",
      "  DISCORD_TOKEN -> DISCORD_TOKEN_FILE -> $CREDENTIALS_DIRECTORY/discord_token -> ~/.config/elkin/token",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0];

  if (flags.has("--check") && (!cmd || cmd === "run")) {
    console.log("elkin check ok");
    return;
  }

  if (!cmd || flags.has("--help") || flags.has("-h")) {
    printHelp();
    return;
  }

  const guildFlag = getStringFlag(flags, "--guild");

  if (cmd === "run") {
    await runBot(guildFlag);
    return;
  }

  if (cmd === "server" && positional[1] === "check") {
    const configFlag = getStringFlag(flags, "--config");
    const { path, config } = await loadServerConfig(configFlag);
    console.log(
      `server config ok: ${path} (guild ${config.guildId}, ${config.roles.length} roles, ${config.categories.length} categories, ${config.channels.length} channels)`,
    );
    return;
  }

  const token = requireDiscordToken();
  const rest = createRestClient(token);

  const getGuildId = async (): Promise<string> =>
    resolveGuildId(rest, resolveConfiguredGuildId(process.env, guildFlag));

  if (cmd === "status") {
    const guildId = await getGuildId();
    const live = await fetchLiveSnapshot(rest, guildId);
    const sortedRoles = [...live.roles].sort((a, b) => b.position - a.position);
    const botRole = sortedRoles.find((r) => r.tags?.bot_id === live.bot.id);
    const channels = live.channels
      .filter((c) => c.type !== ChannelType.GuildCategory)
      .map((c) => formatChannelPath(live.channels, c));

    console.log(`Bot: ${live.bot.username} (${live.bot.id})`);
    console.log(
      `Guild: ${live.guild.name} (${live.guild.id}) — ~${live.guild.approximate_member_count ?? "?"} members`,
    );
    console.log(`Channels: ${live.channels.length} (${channels.join(", ")})`);
    console.log(
      `Roles: ${live.roles.length} | AutoMod: ${live.automod.length}`,
    );
    console.log(
      `Bot role position: ${botRole ? `${botRole.position} (${botRole.name})` : "not found"}`,
    );
    console.log("Role hierarchy (top -> bottom):");
    for (const r of sortedRoles) {
      console.log(
        `  [${r.position}] ${r.name} (${r.id})${r.managed ? " [managed]" : ""}`,
      );
    }
    return;
  }

  if (cmd === "say") {
    const channelQuery = positional[1];
    const content = positional.slice(2).join(" ").trim();
    if (!channelQuery || !content) {
      throw new Error("Usage: elkin say <channel> <message...>");
    }
    const guildId = await getGuildId();
    const live = await fetchLiveSnapshot(rest, guildId);
    const channel = resolveChannel(live.channels, channelQuery);
    const msg = (await rest.post(Routes.channelMessages(channel.id), {
      body: { content },
    })) as APIMessage;
    console.log(
      `Sent message ${msg.id} to ${formatChannelPath(live.channels, channel)} (${channel.id})`,
    );
    return;
  }

  if (cmd === "embed") {
    const channelQuery = positional[1];
    const title = positional[2];
    const description = positional.slice(3).join(" ").trim();
    if (!channelQuery || !title || !description) {
      throw new Error("Usage: elkin embed <channel> <title> <description...>");
    }
    const guildId = await getGuildId();
    const live = await fetchLiveSnapshot(rest, guildId);
    const channel = resolveChannel(live.channels, channelQuery);
    const msg = (await rest.post(Routes.channelMessages(channel.id), {
      body: { embeds: [elkinEmbed({ title, description })] },
    })) as APIMessage;
    console.log(
      `Sent embed ${msg.id} to ${formatChannelPath(live.channels, channel)} (${channel.id})`,
    );
    return;
  }

  if (cmd === "commands") {
    const sub = positional[1];
    if (sub !== "sync") {
      throw new Error("Usage: elkin commands sync [--guild <id>]");
    }
    const [bot, guildId] = await Promise.all([
      rest.get(Routes.user()) as Promise<APIUser>,
      getGuildId(),
    ]);
    const count = await syncGuildSlashCommands(rest, bot.id, guildId);
    console.log(`Synced ${count} slash commands to guild ${guildId}`);
    return;
  }

  if (cmd === "server") {
    const sub = positional[1];
    const configFlag = getStringFlag(flags, "--config");

    if (sub === "pull") {
      const outPath = getStringFlag(flags, "--out");
      const guildId = await getGuildId();
      const live = await fetchLiveSnapshot(rest, guildId);
      const json = `${JSON.stringify(live, null, 2)}\n`;
      if (outPath) {
        await Bun.write(outPath, json);
        console.log(`Snapshot written to ${outPath}`);
      } else {
        process.stdout.write(json);
      }
      return;
    }

    if (sub === "plan") {
      const { config } = await loadServerConfig(configFlag);
      const live = await fetchLiveSnapshot(rest, config.guildId);
      const plan = planServerChanges(config, live);
      console.log(formatPlan(plan));
      if (flags.has("--exit-code") && plan.actions.length > 0) {
        process.exitCode = 2;
      }
      return;
    }

    if (sub === "apply") {
      const { config } = await loadServerConfig(configFlag);
      const live = await fetchLiveSnapshot(rest, config.guildId);
      const plan = planServerChanges(config, live);
      console.log(formatPlan(plan));
      if (plan.actions.length === 0) return;

      console.log("\nApplying safe changes...");
      const applied = await applyPlan(rest, config.guildId, plan);
      for (const item of applied) {
        console.log(`  done [${item.op}] ${item.label} (${item.id})`);
      }
      return;
    }

    if (sub === "onboarding-clear" || sub === "onboarding:clear") {
      const guildId = await getGuildId();
      const live = await fetchLiveSnapshot(rest, guildId);
      if (!live.onboarding) {
        console.log("No onboarding object found on this guild.");
        return;
      }
      if (live.onboarding.enabled) {
        throw new Error(
          "Refusing to clear onboarding while enabled=true. Disable it first.",
        );
      }
      const updated = (await rest.put(Routes.guildOnboarding(guildId), {
        body: {
          enabled: false,
          prompts: [],
          default_channel_ids: [],
          mode: live.onboarding.mode,
        },
        reason: "elkin clear stale onboarding references",
      })) as APIGuildOnboarding;
      console.log(
        `Onboarding cleared: enabled=${updated.enabled}, prompts=${updated.prompts.length}, default_channel_ids=${updated.default_channel_ids.length}`,
      );
      return;
    }

    throw new Error(
      `Unknown server subcommand: ${sub ?? "(none)"}. Expected check, pull, plan, apply, or onboarding-clear.`,
    );
  }

  throw new Error(`Unknown command: ${cmd}. Run "elkin --help" for usage.`);
}

await main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Error: ${message}`);
  process.exitCode = 1;
});
