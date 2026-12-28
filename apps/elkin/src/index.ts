#!/usr/bin/env bun
import {
  applyPlan,
  createRestClient,
  elkinEmbed,
  fetchBotGuilds,
  fetchLiveSnapshot,
  formatChannelPath,
  formatPlan,
  loadUserConfig,
  parseColor,
  planServerChanges,
  registerGuildProfile,
  requireDiscordToken,
  resolveChannel,
  resolveGuildId,
  resolveGuildTarget,
  saveDiscordToken,
  snapshotToServerConfig,
} from "@dahdor/discord-core";
import {
  ChannelType,
  Routes,
  type APIGuildOnboarding,
  type APIMessage,
  type APIUser,
} from "discord-api-types/v10";
import { resolve } from "node:path";
import { runBot } from "./bot.ts";
import { syncGuildSlashCommands } from "./commands.ts";
import { loadServerConfig } from "./config-loader.ts";

interface ParsedArgs {
  positional: string[];
  flags: Map<string, string | true>;
}

const VALUE_FLAGS = new Set([
  "--guild",
  "-g",
  "--config",
  "--configs",
  "--out",
  "--name",
  "--color",
  "--token",
]);

const DEFAULT_SCHEMA_URL =
  "https://raw.githubusercontent.com/dahdor/elkin/main/schema/server.schema.json";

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
      const key = arg === "-g" ? "--guild" : arg;
      flags.set(key, next);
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

function slugifyAlias(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "server";
}

function printHelp(): void {
  console.log(
    [
      "elkin — Discord bot, operator CLI, and server-as-code engine",
      "",
      "Auth & Guilds:",
      "  elkin auth login [--token <tok> | --stdin]         Save bot token to ~/.config/elkin/token and verify",
      "  elkin guilds                                       List registered guild aliases and joined Discord servers",
      "",
      "Bot:",
      "  elkin run [--check] [--guild <alias|id>] [--configs <dir>]",
      "                                                     Start the always-on Gateway bot",
      "",
      "Operator (run from anywhere):",
      "  elkin status [-g <alias|id>]                       Show bot identity, guild summary, channels, and roles",
      "  elkin say <channel> <message...> [-g <alias|id>]   Send a plain message as elkin",
      "  elkin embed <channel> <title> <body...> [--color <#hex>] [-g <alias|id>]",
      "                                                     Send a branded embed as elkin",
      "  elkin commands sync [-g <alias|id>]                Register /say, /embed, and /status slash commands",
      "",
      "Server-as-Code:",
      "  elkin server init [-g <id>] [--name <alias>] [--out <file>] [--color <#hex>] [--no-register]",
      "                                                     Bootstrap a live guild into a declarative JSON config",
      "  elkin server check [alias] [--config <file>]       Load and validate declarative server config offline",
      "  elkin server plan [alias] [--config <file>] [--exit-code]",
      "                                                     Diff declarative config against live Discord",
      "  elkin server apply [alias] [--config <file>]       Apply safe creates and in-place updates (never deletes)",
      "  elkin server pull [--out <file>] [-g <alias|id>]   Dump raw live guild snapshot JSON",
      "  elkin server onboarding-clear [-g <alias|id>]      Clear stale refs from disabled onboarding",
      "",
      "Auth lookup order:",
      "  DISCORD_TOKEN -> DISCORD_TOKEN_FILE -> $CREDENTIALS_DIRECTORY/discord_token -> ~/.config/elkin/token",
    ].join("\n"),
  );
}

async function readStdinToken(): Promise<string> {
  const text = await new Response(Bun.stdin.stream()).text();
  return text.trim();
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

  if (cmd === "auth") {
    const sub = positional[1];
    if (sub !== "login") {
      throw new Error("Usage: elkin auth login [--token <tok> | --stdin]");
    }
    let token = getStringFlag(flags, "--token");
    if (!token && flags.has("--stdin")) {
      token = await readStdinToken();
    }
    if (!token) {
      if (process.stdin.isTTY) {
        process.stdout.write("Discord bot token: ");
      }
      token = await readStdinToken();
    }
    if (!token) {
      throw new Error("No token provided.");
    }
    const rest = createRestClient(token);
    const bot = (await rest.get(Routes.user())) as APIUser;
    const savedPath = saveDiscordToken(token);
    console.log(
      `Authenticated as ${bot.username} (${bot.id}). Token saved to ${savedPath}`,
    );
    return;
  }

  if (cmd === "run") {
    await runBot({
      guild: guildFlag,
      configsDir: getStringFlag(flags, "--configs"),
    });
    return;
  }

  if (cmd === "server" && positional[1] === "check") {
    const configFlag = getStringFlag(flags, "--config") ?? positional[2];
    const { path, config } = await loadServerConfig(configFlag);
    console.log(
      `server config ok: ${path} (guild ${config.guildId}, ${config.roles.length} roles, ${config.categories.length} categories, ${config.channels.length} channels)`,
    );
    return;
  }

  const token = requireDiscordToken();
  const rest = createRestClient(token);

  const resolveTarget = async () => {
    const target = resolveGuildTarget(process.env, guildFlag);
    const guildId = await resolveGuildId(rest, target.guildId);
    return { ...target, guildId };
  };

  if (cmd === "guilds") {
    const userConfig = loadUserConfig(process.env);
    const liveGuilds = await fetchBotGuilds(rest);
    const registered = userConfig.guilds ?? {};

    console.log("Registered aliases (~/.config/elkin/config.json):");
    if (Object.keys(registered).length === 0) {
      console.log("  (none — run `elkin server init` to register a guild)");
    } else {
      for (const [alias, profile] of Object.entries(registered)) {
        const defMark = userConfig.default === alias ? " [default]" : "";
        const cfgNote = profile.config ? ` -> ${profile.config}` : "";
        console.log(`  ${alias}${defMark}: ${profile.guildId}${cfgNote}`);
      }
    }

    console.log("\nJoined Discord servers:");
    if (liveGuilds.length === 0) {
      console.log("  (bot is not in any server yet)");
    } else {
      for (const g of liveGuilds) {
        const aliasEntry = Object.entries(registered).find(
          ([, p]) => p.guildId === g.id,
        );
        const aliasNote = aliasEntry ? ` [alias: ${aliasEntry[0]}]` : "";
        console.log(`  ${g.name} (${g.id})${aliasNote}`);
      }
    }
    return;
  }

  if (cmd === "status") {
    const { guildId, alias } = await resolveTarget();
    const live = await fetchLiveSnapshot(rest, guildId);
    const sortedRoles = [...live.roles].sort((a, b) => b.position - a.position);
    const botRole = sortedRoles.find((r) => r.tags?.bot_id === live.bot.id);
    const channels = live.channels
      .filter((c) => c.type !== ChannelType.GuildCategory)
      .map((c) => formatChannelPath(live.channels, c));

    console.log(`Bot: ${live.bot.username} (${live.bot.id})`);
    console.log(
      `Guild: ${live.guild.name} (${live.guild.id})${alias ? ` [${alias}]` : ""} — ~${live.guild.approximate_member_count ?? "?"} members`,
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
      throw new Error(
        "Usage: elkin say <channel> <message...> [-g <alias|id>]",
      );
    }
    const { guildId } = await resolveTarget();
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
      throw new Error(
        "Usage: elkin embed <channel> <title> <description...> [--color <#hex>] [-g <alias|id>]",
      );
    }
    const { guildId, profile } = await resolveTarget();
    let defaultColor = profile?.embedColor;
    if (!defaultColor && profile?.config) {
      try {
        const loaded = await loadServerConfig(profile.config);
        defaultColor = loaded.config.bot?.embedColor;
      } catch {
        // Ignore unreadable config file when sending a quick embed
      }
    }
    const colorFlag = getStringFlag(flags, "--color");
    const color = parseColor(colorFlag ?? defaultColor);

    const live = await fetchLiveSnapshot(rest, guildId);
    const channel = resolveChannel(live.channels, channelQuery);
    const msg = (await rest.post(Routes.channelMessages(channel.id), {
      body: { embeds: [elkinEmbed({ title, description, color })] },
    })) as APIMessage;
    console.log(
      `Sent embed ${msg.id} to ${formatChannelPath(live.channels, channel)} (${channel.id})`,
    );
    return;
  }

  if (cmd === "commands") {
    const sub = positional[1];
    if (sub !== "sync") {
      throw new Error("Usage: elkin commands sync [-g <alias|id>]");
    }
    const [bot, target] = await Promise.all([
      rest.get(Routes.user()) as Promise<APIUser>,
      resolveTarget(),
    ]);
    const count = await syncGuildSlashCommands(rest, bot.id, target.guildId);
    console.log(`Synced ${count} slash commands to guild ${target.guildId}`);
    return;
  }

  if (cmd === "server") {
    const sub = positional[1];
    const configFlag = getStringFlag(flags, "--config") ?? positional[2];

    if (sub === "init") {
      const { guildId } = await resolveTarget();
      const live = await fetchLiveSnapshot(rest, guildId);
      const alias =
        getStringFlag(flags, "--name")?.trim() || slugifyAlias(live.guild.name);
      const outFile = resolve(getStringFlag(flags, "--out") ?? `${alias}.json`);
      const colorFlag = getStringFlag(flags, "--color");
      if (colorFlag) parseColor(colorFlag);

      const generated = snapshotToServerConfig(live, {
        schemaUrl: DEFAULT_SCHEMA_URL,
        bot: {
          embedColor: colorFlag ?? "#C8102E",
          autoRole: null,
          logChannel: null,
          inviteLogChannel: null,
        },
      });
      await Bun.write(outFile, `${JSON.stringify(generated, null, 2)}\n`);
      console.log(
        `Wrote declarative server config to ${outFile} (${generated.roles.length} roles, ${generated.categories.length} categories, ${generated.channels.length} channels, ${generated.automod.length} automod rules)`,
      );

      if (!flags.has("--no-register")) {
        const cfgPath = registerGuildProfile(alias, {
          guildId,
          config: outFile,
          ...(colorFlag ? { embedColor: colorFlag } : {}),
        });
        console.log(`Registered alias "${alias}" -> ${guildId} in ${cfgPath}`);
      }
      return;
    }

    if (sub === "pull") {
      const outPath = getStringFlag(flags, "--out");
      const { guildId } = await resolveTarget();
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
      const { guildId } = await resolveTarget();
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
      `Unknown server subcommand: ${sub ?? "(none)"}. Expected init, check, pull, plan, apply, or onboarding-clear.`,
    );
  }

  throw new Error(`Unknown command: ${cmd}. Run "elkin --help" for usage.`);
}

await main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Error: ${message}`);
  process.exitCode = 1;
});
