import {
  applyPlan,
  createRestClient,
  elkinEmbed,
  fetchLiveSnapshot,
  formatPlan,
  loadEnv,
  planServerChanges,
  SERVER_CONFIG,
} from "@dahdor/discord-core";
import {
  Routes,
  type APIGuildOnboarding,
  type APIMessage,
} from "discord-api-types/v10";

const SNOWFLAKE_RE = /^\d{17,20}$/;

function assertSnowflake(value: string | undefined, label: string): string {
  if (!value || !SNOWFLAKE_RE.test(value)) {
    throw new Error(`Invalid ${label}: expected a Discord Snowflake ID`);
  }
  return value;
}

function printHelp(): void {
  console.log(
    [
      "elkin CLI — dahdor/discord",
      "",
      "Commands:",
      "  status                        Show bot identity, guild summary, and role hierarchy",
      "  pull [--out <file>]           Dump live guild snapshot JSON",
      "  plan [--exit-code]            Diff SERVER_CONFIG against live Discord (read-only)",
      "  apply                         Apply safe creates and in-place updates (never deletes)",
      "  onboarding:clear              Remove stale deleted role/channel IDs from disabled onboarding",
      "  say <channelId> <message>     Send a plain message as elkin",
      "  embed <channelId> <title> <description>  Send a Lacquer Crimson embed as elkin",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "--help" || cmd === "-h") {
    printHelp();
    return;
  }

  const env = loadEnv();
  const rest = createRestClient(env.token);
  const guildId = env.guildId;

  if (cmd === "status") {
    const live = await fetchLiveSnapshot(rest, guildId);
    const sortedRoles = [...live.roles].sort((a, b) => b.position - a.position);
    const botRole = sortedRoles.find((r) => r.tags?.bot_id === live.bot.id);
    console.log(`Bot: ${live.bot.username} (${live.bot.id})`);
    console.log(
      `Guild: ${live.guild.name} (${live.guild.id}) — ~${live.guild.approximate_member_count ?? "?"} members`,
    );
    console.log(
      `Channels: ${live.channels.length} | Roles: ${live.roles.length} | AutoMod: ${live.automod.length}`,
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

  if (cmd === "pull") {
    const outIdx = args.indexOf("--out");
    const outPath = outIdx !== -1 ? args[outIdx + 1] : undefined;
    if (outIdx !== -1 && (!outPath || outPath.startsWith("-"))) {
      throw new Error("Usage: bun run cli pull [--out <file>]");
    }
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

  if (cmd === "plan") {
    const live = await fetchLiveSnapshot(rest, guildId);
    const plan = planServerChanges(SERVER_CONFIG, live);
    console.log(formatPlan(plan));
    if (args.includes("--exit-code") && plan.actions.length > 0) {
      process.exitCode = 2;
    }
    return;
  }

  if (cmd === "apply") {
    const live = await fetchLiveSnapshot(rest, guildId);
    const plan = planServerChanges(SERVER_CONFIG, live);
    console.log(formatPlan(plan));
    if (plan.actions.length === 0) return;

    console.log("\nApplying safe changes...");
    const applied = await applyPlan(rest, guildId, plan);
    for (const item of applied) {
      console.log(`  done [${item.op}] ${item.label} (${item.id})`);
    }
    return;
  }

  if (cmd === "onboarding:clear") {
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

  if (cmd === "say") {
    const channelId = assertSnowflake(args[1], "channelId");
    const content = args.slice(2).join(" ").trim();
    if (!content) {
      throw new Error("Usage: bun run cli say <channelId> <message>");
    }
    const msg = (await rest.post(Routes.channelMessages(channelId), {
      body: { content },
    })) as APIMessage;
    console.log(`Sent message ${msg.id}`);
    return;
  }

  if (cmd === "embed") {
    const channelId = assertSnowflake(args[1], "channelId");
    const title = args[2];
    const description = args.slice(3).join(" ").trim();
    if (!title || !description) {
      throw new Error(
        "Usage: bun run cli embed <channelId> <title> <description>",
      );
    }
    const msg = (await rest.post(Routes.channelMessages(channelId), {
      body: { embeds: [elkinEmbed({ title, description })] },
    })) as APIMessage;
    console.log(`Sent embed ${msg.id}`);
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

await main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Error: ${message}`);
  process.exitCode = 1;
});
